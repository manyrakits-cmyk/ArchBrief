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
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone

from image_generator import generate_image, image_seed
from visualization_brief import brief_prompt


class GenerationBlocked(RuntimeError):
    pass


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
    # A non-empty value is not a budget. Require an approved numeric cap and
    # explicit per-run/daily request limits; no price is inferred here.
    try:
        cap = float(os.getenv("AB001_MAX_COST_USD", ""))
    except ValueError:
        return False
    return enabled and cap > 0 and _positive_int("AB001_APPROVED_RUN_LIMIT") is not None and _positive_int("AB001_APPROVED_DAILY_LIMIT") is not None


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
    """Use a DB-enforced unique active reservation; tolerate idempotent races."""
    try:
        result = sb.table("visualization_runs").insert(row).execute()
        return result.data[0]
    except Exception:
        existing = sb.table("visualization_runs").select("*").eq("project_id", row["project_id"]).eq("idempotency_key", row["idempotency_key"]).execute().data
        if existing:
            return existing[0]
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


def _provider_result(prompt: str, source_url: str, seed: int, run_id: str) -> tuple[str, object]:
    # Existing provider adapter remains the only production call site. Tests
    # replace it and can return {request_id, output} for exact argument checks.
    result = generate_image(prompt, source_url, seed)
    if isinstance(result, dict):
        return str(result.get("request_id") or f"local:{run_id}"), result.get("output") or result.get("url")
    return f"legacy:{run_id}", result


def _enforce_approved_limits(sb, project_id: str) -> None:
    run_limit = _positive_int("AB001_APPROVED_RUN_LIMIT")
    daily_limit = _positive_int("AB001_APPROVED_DAILY_LIMIT")
    if not run_limit or not daily_limit:
        raise GenerationBlocked("Chybí schválené běhové nebo denní limity.")
    rows = sb.table("visualization_runs").select("created_at").eq("project_id", project_id).execute().data
    today = datetime.now(timezone.utc).date().isoformat()
    if len(rows) >= min(run_limit, 10):
        raise ValueError("Projekt dosáhl schváleného limitu variant.")
    today_count = sum(1 for row in rows if str(row.get("created_at", "")).startswith(today))
    if today_count >= daily_limit:
        raise ValueError("Byl dosažen schválený denní limit generování.")


def start_run(sb, project_id: str, user_id: str, brief_id: str, idempotency_key: str) -> dict:
    if not _authorized_budget():
        raise GenerationBlocked("Placené generování je blokováno: chybí schválené běhové a denní limity.")
    if not idempotency_key or len(idempotency_key) > 200:
        raise ValueError("idempotency_key je povinný")
    _owned_project(sb, project_id, user_id)
    _enforce_approved_limits(sb, project_id)
    existing = sb.table("visualization_runs").select("*").eq("project_id", project_id).eq("idempotency_key", idempotency_key).execute().data
    if existing:
        return existing[0]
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
    run = _insert_reservation(sb, {"project_id": project_id, "brief_id": brief_id, "status": "running",
        "idempotency_key": idempotency_key, "prompt_snapshot": prompt,
        "source_image_id": source["id"], "brief_revision": brief.get("revision"),
        "created_at": datetime.now(timezone.utc).isoformat()})
    if run.get("status") != "running" or run.get("provider_request_id"):
        return run
    try:
        request_id, output = _provider_result(prompt, source_url, image_seed(str(run["id"])), str(run["id"]))
        run = _finish(sb, run["id"], {"provider_request_id": request_id, "status": "running", "seed": image_seed(str(run["id"]))})
        key = _persist_output(sb, str(run["id"]), _output_bytes(output))
        return _finish(sb, str(run["id"]), {"status": "completed", "output_storage_key": key,
            "completed_at": datetime.now(timezone.utc).isoformat()})
    except (TimeoutError, urllib.error.URLError, ConnectionError) as exc:
        return _finish(sb, str(run["id"]), {"status": "unknown", "error_code": "provider_timeout"})
    except Exception:
        return _finish(sb, str(run["id"]), {"status": "failed", "error_code": "provider_failed"})


def list_runs(sb, project_id: str, user_id: str) -> list[dict]:
    _owned_project(sb, project_id, user_id)
    return sb.table("visualization_runs").select("*").eq("project_id", project_id).order("created_at", desc=True).execute().data
