"""
agent.py — ArchBrief: agentní logika s Supabase persistencí

Každá session je uložena v tabulce `sessions` (Supabase).
Konverzační historie se načítá ze Supabase před každým voláním agenta
a ukládá zpět po každé odpovědi.
"""
from __future__ import annotations

import json
import os
import sys
from copy import deepcopy
from datetime import datetime, timezone

import anthropic

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from archbrief_cli import EMPTY_MODEL, apply_patch, call_agent  # noqa: E402
from supabase_client import get_supabase
from image_generator import build_image_prompt, generate_image, image_seed
from test_mode import is_test_mode


class _TestMessage:
    def __init__(self, text: str):
        self.content = [type("Block", (), {"text": text})()]


class _TestMessages:
    def create(self, *, messages, **_kwargs):
        # The init trigger is the first deterministic turn. Subsequent turns
        # are counted from the complete conversation, just like production.
        user_turn = sum(1 for message in messages if message.get("role") == "user")
        patch = {}
        if user_turn == 1:
            patch = {"project": {"type": "rekonstrukce bytu"},
                     "site": {"location": "Testov"}}
        elif user_turn == 2:
            patch = {"program": {"spaces": [{
                "id": "obyvak", "name": "Obývák", "area_target": 25,
            }]}}
        body = {
            "assistant_message": f"Testovací odpověď č. {user_turn}. Jaký typ stavby plánujete?",
            "intent_model_update": patch,
        }
        return _TestMessage(json.dumps(body, ensure_ascii=False))


class _TestAnthropicClient:
    messages = _TestMessages()

_client = (_TestAnthropicClient() if is_test_mode() else anthropic.Anthropic(
    timeout=anthropic.Timeout(90.0, connect=10.0),
    max_retries=0,
))
_INIT_TRIGGER = "Zahájení rozhovoru. Představ se a polož první otázku."


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_session(user_id: str, project_name: str = "Nový projekt") -> dict:
    """
    Vytvoří nový projekt a session v Supabase, zavolá agenta pro první zprávu.

    Returns:
        dict: session_id, project_id, assistant_message, intent_model
    """
    sb = get_supabase()

    # 1. Vytvořit projekt
    project_res = sb.table("projects").insert({
        "user_id": user_id,
        "name": project_name,
    }).execute()
    project_id = project_res.data[0]["id"]

    # 2. Zavolat agenta pro první zprávu
    conversation = [{"role": "user", "content": _INIT_TRIGGER}]
    model = deepcopy(EMPTY_MODEL)
    response = call_agent(_client, conversation, model)

    patch = response.get("intent_model_update", {})
    if patch:
        model = apply_patch(model, patch)

    conversation.append({
        "role": "assistant",
        "content": json.dumps(response, ensure_ascii=False),
    })

    # 3. Aktualizovat typ projektu pokud agent zjistil
    project_type = model.get("project", {}).get("type", "")
    if project_type:
        sb.table("projects").update({"type": project_type}).eq("id", project_id).execute()

    # 4. Vytvořit session
    session_res = sb.table("sessions").insert({
        "project_id": project_id,
        "intent_model": model,
        "conversation": conversation,
    }).execute()
    session_id = session_res.data[0]["id"]

    return {
        "session_id": session_id,
        "project_id": project_id,
        "assistant_message": response.get("assistant_message", ""),
        "intent_model": model,
    }


def _canonical_visualization_context(sb, project_id: str, user_id: str, brief_hint: object) -> str | None:
    """Resolve the UI brief to an owned, confirmed immutable DB revision."""
    if brief_hint is None:
        return None
    if not isinstance(brief_hint, dict):
        raise ValueError("visualization_brief musí být objekt")
    brief_id = str(brief_hint.get("id") or "").strip()
    if not brief_id:
        raise ValueError("visualization_brief vyžaduje id")
    rows = (sb.table("visualization_briefs").select("*").eq("id", brief_id)
            .eq("project_id", project_id).execute().data)
    if not rows or not rows[0].get("confirmed_at"):
        raise KeyError("Fotografické zadání nenalezeno")
    brief = rows[0]
    # Never let a foreign or edited client snapshot become the prompt context.
    expected = (brief.get("revision"), brief.get("source_image_id"), brief.get("view_type"))
    supplied = (brief_hint.get("revision"), brief_hint.get("source_image_id"), brief_hint.get("view_type"))
    if supplied != expected:
        raise ValueError("Fotografické zadání se změnilo; potvrďte novou revizi.")
    preserve = ", ".join(brief.get("preserve_requirements") or []) or "neuvedeno"
    return (
        "[Potvrzené fotografické zadání, revize {revision}] "
        "podklad={source}; pohled={view}; změny={changes}; zachovat={preserve}. "
        "Toto zadání je pouze kontext rozhovoru. Jakákoli změna fotografického "
        "zadání vyžaduje novou revizi a nové potvrzení před spuštěním."
    ).format(revision=brief["revision"], source=brief["source_image_id"],
             view=brief["view_type"], changes=brief.get("change_requests", ""),
             preserve=preserve)


def _visualization_brief_draft(sb, project_id: str, user_id: str, brief_hint: object,
                               requested_change: str) -> dict | None:
    """Return an unpersisted brief revision proposal for the UI to confirm."""
    if brief_hint is None:
        return None
    if not isinstance(brief_hint, dict):
        raise ValueError("visualization_brief musí být objekt")
    brief_id = str(brief_hint.get("id") or "").strip()
    rows = (sb.table("visualization_briefs").select("*").eq("id", brief_id)
            .eq("project_id", project_id).execute().data)
    if not rows or not rows[0].get("confirmed_at"):
        raise KeyError("Fotografické zadání nenalezeno")
    brief = rows[0]
    old = str(brief.get("change_requests") or "").strip()
    addition = requested_change.strip()[:4000]
    changes = f"{old}\nPožadavek z rozhovoru: {addition}" if old else f"Požadavek z rozhovoru: {addition}"
    return {
        "source_image_id": brief["source_image_id"],
        "view_type": brief["view_type"],
        "change_requests": changes[:4000],
        "preserve_requirements": list(brief.get("preserve_requirements") or []),
        "style": brief.get("style", ""), "materials": brief.get("materials", ""),
        "colors": brief.get("colors", ""), "limitations": brief.get("limitations", ""),
    }


def process_message(session_id: str, user_message: str, user_id: str | None = None,
                    visualization_brief: object = None) -> dict:
    """
    Zpracuje zprávu uživatele — načte session ze Supabase, zavolá agenta,
    uloží nový stav zpět.

    Raises:
        KeyError: Pokud session neexistuje.
    """
    sb = get_supabase()

    # 1. Načíst session ze Supabase
    result = sb.table("sessions").select("*").eq("id", session_id).execute()
    if not result.data:
        raise KeyError(f"Session '{session_id}' nenalezena")

    row = result.data[0]
    if user_id is not None:
        owner = sb.table("projects").select("id").eq("id", row["project_id"]).eq("user_id", user_id).execute()
        if not owner.data:
            raise KeyError("Session nenalezena")
    model: dict = row["intent_model"]
    conversation: list = row["conversation"]

    brief_context = _canonical_visualization_context(
        sb, row["project_id"], user_id or "", visualization_brief
    ) if visualization_brief is not None else None
    brief_draft = _visualization_brief_draft(
        sb, row["project_id"], user_id or "", visualization_brief, user_message
    ) if visualization_brief is not None else None

    # 2. Přidat zprávu uživatele a zavolat agenta
    agent_message = user_message
    if brief_context:
        agent_message = f"{user_message}\n\n{brief_context}"
    request_conversation = conversation + [{"role": "user", "content": agent_message}]
    response = call_agent(_client, request_conversation, model)

    # 3. Aplikovat patch
    patch = response.get("intent_model_update", {})
    if patch:
        model = apply_patch(model, patch)

    conversation = request_conversation
    conversation.append({
        "role": "assistant",
        "content": json.dumps(response, ensure_ascii=False),
    })

    # 4. Uložit zpět do Supabase
    sb.table("sessions").update({
        "intent_model": model,
        "conversation": conversation,
        "updated_at": _now(),
    }).eq("id", session_id).execute()

    # 5. Aktualizovat typ projektu pokud se změnil
    project_type = model.get("project", {}).get("type", "")
    if project_type:
        sb.table("projects").update({
            "type": project_type,
            "updated_at": _now(),
        }).eq("id", row["project_id"]).execute()

    result = {
        "assistant_message": response.get("assistant_message", ""),
        "intent_model": model,
    }
    if brief_draft is not None:
        result["visualization_brief_draft"] = brief_draft
    return result


def get_user_projects(user_id: str) -> list:
    """Vrátí seznam projektů uživatele seřazených od nejnovějšího."""
    sb = get_supabase()
    projects = (
        sb.table("projects")
        .select("*")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .execute()
    )

    result = []
    for project in projects.data:
        # Přidáme session_id nejnovější session projektu
        session = (
            sb.table("sessions")
            .select("id")
            .eq("project_id", project["id"])
            .order("updated_at", desc=True)
            .limit(1)
            .execute()
        )
        project["session_id"] = session.data[0]["id"] if session.data else None
        result.append(project)

    return result


def rename_project(project_id: str, name: str) -> None:
    """Přejmenuje projekt."""
    get_supabase().table("projects").update({
        "name": name,
        "updated_at": _now(),
    }).eq("id", project_id).execute()


def generate_and_save_image(session_id: str, reference_image_url: str | None = None, user_id: str | None = None) -> dict:
    """
    Sestaví prompt z intent_model, vygeneruje obrázek přes fal.ai a uloží do Supabase.

    Returns:
        dict: image_url, prompt_used
    """
    sb = get_supabase()

    # 1. Načíst intent_model ze session
    result = sb.table("sessions").select("intent_model,project_id").eq("id", session_id).execute()
    if not result.data:
        raise KeyError(f"Session '{session_id}' nenalezena")

    intent_model = result.data[0]["intent_model"]
    if user_id is not None:
        owner = sb.table("projects").select("id").eq("id", result.data[0]["project_id"]).eq("user_id", user_id).execute()
        if not owner.data:
            raise KeyError("Session nenalezena")

    # 2. Sestavit prompt a vygenerovat obrázek
    prompt = build_image_prompt(intent_model)
    if is_test_mode():
        image_url = "/api/test-assets/placeholder.jpg"
    else:
        image_url = generate_image(prompt, reference_image_url, seed=image_seed(session_id))

    # 3. Uložit výsledek do Supabase
    sb.table("sessions").update({
        "generated_image_url": image_url,
        "image_prompt": prompt,
        "updated_at": _now(),
    }).eq("id", session_id).execute()

    return {"image_url": image_url, "prompt_used": prompt}


def get_session(session_id: str, user_id: str | None = None) -> dict:
    """
    Načte session ze Supabase a extrahuje čitelnou historii konverzace.

    Returns:
        dict: intent_model, project_id, messages (čitelné zprávy pro UI)
    """
    sb = get_supabase()
    result = sb.table("sessions").select("*").eq("id", session_id).execute()
    if not result.data:
        raise KeyError(f"Session '{session_id}' nenalezena")

    row = result.data[0]
    if user_id is not None:
        owner = sb.table("projects").select("id").eq("id", row["project_id"]).eq("user_id", user_id).execute()
        if not owner.data:
            raise KeyError("Session nenalezena")

    # Extrahovat čitelné zprávy z konverzace (přeskočit init trigger)
    messages = []
    for msg in row["conversation"]:
        if msg["role"] == "user" and msg["content"] == _INIT_TRIGGER:
            continue
        if msg["role"] == "user":
            messages.append({"role": "user", "content": msg["content"]})
        elif msg["role"] == "assistant":
            try:
                parsed = json.loads(msg["content"])
                messages.append({
                    "role": "assistant",
                    "content": parsed.get("assistant_message", ""),
                })
            except json.JSONDecodeError:
                messages.append({"role": "assistant", "content": msg["content"]})

    return {
        "intent_model": row["intent_model"],
        "project_id": row["project_id"],
        "messages": messages,
        "generated_image_url": row.get("generated_image_url"),
        "image_prompt": row.get("image_prompt"),
        "floorplan_svg": row.get("floorplan_svg"),
    }
