"""Immutable, user-confirmed visualization brief snapshots."""
from __future__ import annotations

from datetime import datetime, timezone

ALLOWED_VIEWS = {"interior", "exterior"}
MAX_PRESERVE = 20


def validate_brief(data: dict) -> dict:
    if not isinstance(data, dict):
        raise ValueError("Brief musí být objekt.")
    view = data.get("view_type")
    source_image_id = str(data.get("source_image_id") or "").strip()
    if view not in ALLOWED_VIEWS or not source_image_id:
        raise ValueError("Brief vyžaduje source_image_id a typ pohledu interior/exterior.")
    return {
        "source_image_id": source_image_id,
        "view_type": view,
        "change_requests": str(data.get("change_requests") or "").strip()[:4000],
        "preserve_requirements": [str(x)[:200] for x in (data.get("preserve_requirements") or [])[:MAX_PRESERVE]],
        "style": str(data.get("style") or "").strip()[:500],
        "materials": str(data.get("materials") or "").strip()[:500],
        "colors": str(data.get("colors") or "").strip()[:500],
        "limitations": str(data.get("limitations") or "").strip()[:1000],
    }


def create_brief(sb, project_id: str, user_id: str, data: dict) -> dict:
    project = sb.table("projects").select("id").eq("id", project_id).eq("user_id", user_id).execute()
    if not project.data:
        raise KeyError("Projekt nenalezen")
    brief = validate_brief(data)
    image = sb.table("project_images").select("id").eq("id", brief["source_image_id"]).eq("project_id", project_id).eq("deletion_state", "active").execute()
    if not image.data:
        raise KeyError("Podklad nenalezen")
    previous = sb.table("visualization_briefs").select("revision").eq("project_id", project_id).order("revision", desc=True).limit(1).execute().data
    revision = int(previous[0]["revision"]) + 1 if previous else 1
    row = {**brief, "project_id": project_id, "revision": revision,
           "confirmed_at": datetime.now(timezone.utc).isoformat()}
    return sb.table("visualization_briefs").insert(row).execute().data[0]


def brief_prompt(brief: dict) -> str:
    preserve = ", ".join(brief.get("preserve_requirements") or []) or "none specified"
    return (f"{brief.get('view_type', 'interior')} architectural visualization; "
            f"requested changes: {brief.get('change_requests', '')}; "
            f"preserve exactly as visible where possible: {preserve}; "
            f"style: {brief.get('style', '')}; materials: {brief.get('materials', '')}; "
            f"colors: {brief.get('colors', '')}; limitations: {brief.get('limitations', '')}. "
            "Illustrative only, no construction facts; obey the stated limitations.")
