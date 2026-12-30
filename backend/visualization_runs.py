"""Run state machine. Paid provider calls are opt-in and disabled by default."""
from __future__ import annotations

import os
from datetime import datetime, timezone

from image_generator import generate_image, image_seed
from visualization_brief import brief_prompt


class GenerationBlocked(RuntimeError):
    pass


def _authorized_budget() -> bool:
    return os.getenv("AB001_GENERATION_ENABLED", "false").lower() == "true" and bool(os.getenv("AB001_MAX_COST_USD"))


def start_run(sb, project_id: str, user_id: str, brief_id: str, idempotency_key: str) -> dict:
    if not _authorized_budget():
        raise GenerationBlocked("Placené generování je blokováno: chybí autorizovaný provozní limit.")
    if not idempotency_key or len(idempotency_key) > 200:
        raise ValueError("idempotency_key je povinný")
    project = sb.table("projects").select("id").eq("id", project_id).eq("user_id", user_id).execute()
    if not project.data:
        raise KeyError("Projekt nenalezen")
    existing = sb.table("visualization_runs").select("*").eq("project_id", project_id).eq("idempotency_key", idempotency_key).execute().data
    if existing:
        return existing[0]
    active = sb.table("visualization_runs").select("id").eq("project_id", project_id).eq("status", "running").execute().data
    if active:
        raise ValueError("Projekt již má jeden běžící návrh.")
    brief = sb.table("visualization_briefs").select("*").eq("id", brief_id).eq("project_id", project_id).execute().data
    if not brief or not brief[0].get("confirmed_at"):
        raise ValueError("Lze spustit jen potvrzený brief.")
    row = {"project_id": project_id, "brief_id": brief_id, "status": "running",
           "idempotency_key": idempotency_key, "prompt_snapshot": brief_prompt(brief[0]),
           "created_at": datetime.now(timezone.utc).isoformat()}
    return sb.table("visualization_runs").insert(row).execute().data[0]


def list_runs(sb, project_id: str, user_id: str) -> list[dict]:
    if not sb.table("projects").select("id").eq("id", project_id).eq("user_id", user_id).execute().data:
        raise KeyError("Projekt nenalezen")
    return sb.table("visualization_runs").select("*").eq("project_id", project_id).order("created_at", desc=True).execute().data
