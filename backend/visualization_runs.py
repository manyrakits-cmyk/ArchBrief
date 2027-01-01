"""Durable AB-001 run state machine.

The database insert is the reservation boundary. Provider work is deliberately
synchronous here: a web worker can retry the status endpoint without starting
another request because the idempotency key and provider request id are stored
before/with the result. A deployment wanting an async queue can call
``resume_run`` from its existing worker; this module does not create Flask
threads.
"""
from __future__ import annotations

import io
import math
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone

from image_generator import (generate_image_with_request, generate_test_image,
                             image_seed, submit_image_request, resolve_image_request)
from image_generator import IMAGE_TO_IMAGE_MODEL
from test_mode import is_test_mode
from visualization_brief import brief_prompt


class GenerationBlocked(RuntimeError):
    pass


# Named adapter seam retained for isolated tests and deployments that inject
# the external API boundary. It is not the legacy text-mode generate_image.
generate_image = generate_image_with_request


def _positive_int(name: str) -> int | None:
    value = os.getenv(name, "").strip()
    if not value:
        return None
    try:
        parsed = int(value)
    except ValueError:
        return None
    return parsed if parsed > 0 else None


def _authorized_budget() -> bool:
    enabled = os.getenv("AB001_GENERATION_ENABLED", "false").lower() == "true"
    # A positive environment variable is not approval. Every paid run needs a
    # recorded price cap and an explicitly approved adapter/model.
    try:
        cap = float(os.getenv("AB001_MAX_COST_USD", ""))
        approved_cap = float(os.getenv("AB001_APPROVED_COST_USD", ""))
    except ValueError:
        return False
    provider = os.getenv("AB001_APPROVED_PROVIDER", "").strip()
    model = os.getenv("AB001_APPROVED_MODEL", "").strip()
    if is_test_mode() and (provider != "test" or model != "mock-v1"):
        return False
    adapter_matches_model = (
        provider != "fal" or model == IMAGE_TO_IMAGE_MODEL
    )
    return (enabled and cap > 0 and approved_cap > 0 and cap <= approved_cap
            and os.getenv("AB001_TEST_ADAPTER", "false").lower() == "true"
            and bool(provider) and bool(model) and adapter_matches_model
            and _positive_int("AB001_APPROVED_RUN_LIMIT") is not None
            and _positive_int("AB001_APPROVED_DAILY_LIMIT") is not None)


def _approved_cost() -> float:
    try:
        value = float(os.getenv("AB001_MAX_COST_USD", ""))
    except ValueError as exc:
        raise GenerationBlocked("Chybí ověřená cena testovacího adaptéru.") from exc
    if not math.isfinite(value) or value <= 0 or not _authorized_budget():
        raise GenerationBlocked("Cena nebo schválené parametry generování nejsou ověřené.")
    return value


def _owned_project(sb, project_id: str, user_id: str) -> None:
    if not sb.table("projects").select("id").eq("id", project_id).eq("user_id", user_id).execute().data:
        raise KeyError("Projekt nenalezen")


def _source(sb, project_id: str, brief: dict) -> tuple[dict, str]:
    result = sb.table("project_images").select("*").eq("id", brief["source_image_id"]).eq("project_id", project_id).eq("deletion_state", "active").execute()
    if not result.data:
        raise KeyError("Podklad nenalezen")
    row = result.data[0]
    signed = sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images")).create_signed_url(row["storage_key"], 300)
    url = signed.get("signedURL") or signed.get("signedUrl") or signed.get("url")
    if not url:
        raise RuntimeError("Soukromý podklad nemá dostupnou krátkodobou URL")
    return row, url


def _insert_reservation(sb, row: dict) -> dict:
    """Insert the reservation and mark only the successful insert as owner.

    ``_claimed`` is an in-process response marker and is never part of the DB
    contract. A unique conflict is not permission to call the provider.
    """
    try:
        result = sb.table("visualization_runs").insert(row).execute()
        return {**result.data[0], "_claimed": True}
    except Exception:
        existing = sb.table("visualization_runs").select("*").eq("project_id", row["project_id"]).eq("idempotency_key", row["idempotency_key"]).execute().data
        if existing:
            return {**existing[0], "_claimed": False}
        raise ValueError("Projekt již má jeden běžící návrh nebo byl dosažen schválený limit.")


def _output_bytes(value: object) -> bytes:
    if isinstance(value, bytes):
        return value
    if not isinstance(value, str) or not value.startswith(("https://", "http://")):
        raise RuntimeError("Provider nevrátil obrazový výsledek")
    # This URL is provider output, never a user-supplied URL. Bound the read.
    with urllib.request.urlopen(value, timeout=20) as response:  # noqa: S310
        data = response.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise RuntimeError("Výsledek poskytovatele je příliš velký")
    return data


def _persist_output(sb, run_id: str, content: bytes) -> str:
    key = f"visualizations/{run_id}/result.jpg"
    sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images")).upload(key, content, {"content-type": "image/jpeg", "upsert": "false"})
    return key


def _finish(sb, run_id: str, patch: dict) -> dict:
    result = sb.table("visualization_runs").update(patch).eq("id", run_id).execute()
    return result.data[0] if result.data else {"id": run_id, **patch}


def _validate_adapter_policy() -> None:
    """Reject a provider/model mismatch before crossing the paid boundary."""
    provider = os.getenv("AB001_APPROVED_PROVIDER", "").strip()
    model = os.getenv("AB001_APPROVED_MODEL", "").strip()
    test_adapter = os.getenv("AB001_TEST_ADAPTER", "false").lower() == "true"
    if is_test_mode():
        if not (test_adapter and provider == "test" and model == "mock-v1"):
            raise GenerationBlocked("Testovací režim vyžaduje adaptér test/mock-v1.")
        return
    if provider == "fal":
        if model != IMAGE_TO_IMAGE_MODEL or generate_image is not generate_image_with_request:
            raise GenerationBlocked("Adaptér neodpovídá schválenému provideru/modelu.")
    elif not (test_adapter and provider == "test" and model == "mock-v1"):
        raise GenerationBlocked("Adaptér neodpovídá schválenému provideru/modelu.")


def _provider_submission(prompt: str, source_url: str, seed: int) -> tuple[str, object, bool]:
    # The text-mode URL adapter is intentionally not used here. The dedicated
    # adapter returns the provider's real request id; it never manufactures an
    # id from the output URL.
    if is_test_mode():
        # The policy has already rejected every other test-mode configuration.
        # Keep this branch explicit so a changed adapter seam cannot silently
        # turn a test run into a paid provider call.
        if (os.getenv("AB001_APPROVED_PROVIDER", "").strip() != "test"
                or os.getenv("AB001_APPROVED_MODEL", "").strip() != "mock-v1"):
            raise GenerationBlocked("Testovací režim odmítá neschválený adaptér.")
        result = generate_test_image(prompt, source_url, seed)
        return str(result["request_id"]), result["output"], False
    if generate_image is generate_image_with_request:
        request = submit_image_request(prompt, source_url, seed)
        request_id = getattr(request, "request_id", None)
        if not request_id:
            raise RuntimeError("Provider nevrátil ověřený identifikátor požadavku")
        return str(request_id), request, True
    result = generate_image(prompt, source_url, seed)
    if not isinstance(result, dict) or not result.get("request_id"):
        raise RuntimeError("Provider nevrátil ověřený identifikátor požadavku")
    provider = result.get("provider")
    approved_provider = os.getenv("AB001_APPROVED_PROVIDER", "").strip()
    if provider is not None and provider != approved_provider:
        raise RuntimeError("Provider neodpovídá schválené konfiguraci")
    request_id = str(result["request_id"])
    # Legacy test adapters may namespace their id. Real providers return the
    # provider-native id and identify themselves in the explicit field above.
    if provider is None and not request_id.startswith(f"{approved_provider}:"):
        raise RuntimeError("Identifikátor neodpovídá schválenému adaptéru")
    output = result.get("output") or result.get("url")
    if output is None:
        raise RuntimeError("Provider nevrátil obrazový výsledek")
    return request_id, output, False


def _enforce_approved_limits(sb, project_id: str, next_cost: float) -> None:
    run_limit = _positive_int("AB001_APPROVED_RUN_LIMIT")
    daily_limit = _positive_int("AB001_APPROVED_DAILY_LIMIT")
    if not run_limit or not daily_limit:
        raise GenerationBlocked("Chybí schválené běhové nebo denní limity.")
    if not math.isfinite(next_cost) or next_cost <= 0:
        raise GenerationBlocked("Cena běhu musí být konečné kladné číslo.")
    rows = sb.table("visualization_runs").select("created_at,estimated_cost_usd,status").eq("project_id", project_id).execute().data
    today = datetime.now(timezone.utc).date().isoformat()
    if len(rows) >= min(run_limit, 10):
        raise ValueError("Projekt dosáhl schváleného limitu variant.")
    today_count = sum(1 for row in rows if str(row.get("created_at", "")).startswith(today))
    if today_count >= daily_limit:
        raise ValueError("Byl dosažen schválený denní limit generování.")
    try:
        approved_budget = float(os.getenv("AB001_APPROVED_BUDGET_USD", ""))
    except ValueError as exc:
        raise GenerationBlocked("Chybí schválený celkový rozpočet.") from exc
    # Deleted rows remain in the accounting ledger: deleting a variant never
    # refunds a provider charge.
    if not math.isfinite(approved_budget) or approved_budget <= 0:
        raise GenerationBlocked("Schválený rozpočet musí být konečné kladné číslo.")
    costs = []
    for row in rows:
        value = row.get("estimated_cost_usd")
        if value is None:
            raise GenerationBlocked("Účtovaná rezervace nemá platnou cenu.")
        try:
            parsed = float(value)
        except (TypeError, ValueError) as exc:
            raise GenerationBlocked("Účtovaná rezervace nemá platnou cenu.") from exc
        if not math.isfinite(parsed) or parsed < 0:
            raise GenerationBlocked("Účtovaná rezervace nemá platnou cenu.")
        costs.append(parsed)
    spent = sum(costs)
    if spent + next_cost > approved_budget:
        raise ValueError("Byl dosažen schválený rozpočet generování.")


def start_run(sb, project_id: str, user_id: str, brief_id: str, idempotency_key: str) -> dict:
    if not idempotency_key or len(idempotency_key) > 200:
        raise ValueError("idempotency_key je povinný")
    _owned_project(sb, project_id, user_id)
    # Idempotent retries must be safe even after a configuration change. They
    # return the durable result before any consumed-limit check.
    existing = sb.table("visualization_runs").select("*").eq("project_id", project_id).eq("idempotency_key", idempotency_key).execute().data
    if isinstance(existing, list) and existing:
        return existing[0]
    if not _authorized_budget():
        raise GenerationBlocked("Placené generování je blokováno: chybí ověřená cena a schválené parametry.")
    cost = _approved_cost()
    _enforce_approved_limits(sb, project_id, cost)
    brief_rows = sb.table("visualization_briefs").select("*").eq("id", brief_id).eq("project_id", project_id).execute().data
    if not brief_rows or not brief_rows[0].get("confirmed_at"):
        raise ValueError("Lze spustit jen potvrzený brief.")
    brief = brief_rows[0]
    source, source_url = _source(sb, project_id, brief)
    # Database trigger/index is the concurrency authority. These are only
    # defense-in-depth checks for adapters and make the approved limits explicit.
    active = sb.table("visualization_runs").select("id").eq("project_id", project_id).in_("status", ["running", "unknown"]).execute().data
    if active:
        raise ValueError("Projekt již má jeden běžící návrh.")
    prompt = brief_prompt(brief)
    _validate_adapter_policy()
    run = _insert_reservation(sb, {"project_id": project_id, "brief_id": brief_id, "status": "running",
        "idempotency_key": idempotency_key, "prompt_snapshot": prompt,
        "source_image_id": source["id"], "brief_revision": brief.get("revision"),
        "estimated_cost_usd": cost, "provider_name": os.getenv("AB001_APPROVED_PROVIDER"),
        "model_version": os.getenv("AB001_APPROVED_MODEL"),
        "created_at": datetime.now(timezone.utc).isoformat()})
    if not run.pop("_claimed", False) or run.get("status") != "running" or run.get("provider_request_id"):
        return run
    provider_started = False
    try:
        provider_started = True
        request_id, output, pending = _provider_submission(prompt, source_url, image_seed(str(run["id"])))
        # This write is the recovery boundary. A request can never become a
        # retryable failed run after the provider may have accepted it.
        run = _finish(sb, run["id"], {"provider_request_id": request_id, "status": "running", "seed": image_seed(str(run["id"]))})
        if pending:
            result = resolve_image_request(output)
            output = result["images"][0]["url"]
        key = _persist_output(sb, str(run["id"]), _output_bytes(output))
        return _finish(sb, str(run["id"]), {"status": "completed", "output_storage_key": key,
            "completed_at": datetime.now(timezone.utc).isoformat()})
    except Exception as exc:
        if provider_started:
            try:
                return _finish(sb, str(run["id"]), {"status": "unknown", "error_code": "provider_unknown"})
            except Exception:
                # The durable write itself is unavailable. Do not claim a
                # retry-safe failure or manufacture a provider ID.
                return {**run, "status": "unknown", "error_code": "state_write_failed"}
        return _finish(sb, str(run["id"]), {"status": "failed", "error_code": "provider_not_started"})


def list_runs(sb, project_id: str, user_id: str) -> list[dict]:
    _owned_project(sb, project_id, user_id)
    rows = sb.table("visualization_runs").select("*").eq("project_id", project_id).neq("status", "deleted").order("created_at", desc=True).execute().data
    bucket = sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images"))
    result = []
    for row in rows:
        item = dict(row)
        key = item.get("output_storage_key")
        if item.get("status") == "completed" and isinstance(key, str) and key == f"visualizations/{item['id']}/result.jpg":
            signed = bucket.create_signed_url(key, 300)
            item["result_url"] = signed.get("signedURL") or signed.get("signedUrl") or signed.get("url")
        result.append(item)
    return result


def delete_run(sb, project_id: str, user_id: str, run_id: str) -> None:
    _owned_project(sb, project_id, user_id)
    result = sb.table("visualization_runs").select("id,status").eq("id", run_id).eq("project_id", project_id).execute().data
    if not result:
        raise KeyError("Běh nenalezen")
    if result[0].get("status") in {"running", "unknown"}:
        raise ValueError("Běžící nebo neznámý běh nelze odstranit.")
    sb.table("visualization_runs").update({"status": "deleted", "deleted_at": datetime.now(timezone.utc).isoformat(), "deleted_by": user_id}).eq("id", run_id).eq("project_id", project_id).execute()
