"""
server.py — ArchBrief Flask backend (Fáze 3 — Supabase)

Endpoints:
    POST /api/session/new        — nový projekt + session, první zpráva agenta
    POST /api/chat               — zpráva uživatele → odpověď agenta + uložení
    GET  /api/projects           — seznam projektů přihlášeného uživatele
    GET  /api/session/<id>       — stav session + čitelná historie konverzace
"""
from __future__ import annotations

from datetime import datetime, timezone

from dotenv import load_dotenv
load_dotenv()  # načíst .env před importem modulů používajících env proměnné

from flask import Flask, jsonify, request, send_file
from flask_cors import CORS

from flask import Response
from test_mode import ensure_not_on_railway, is_test_mode, placeholder_path
ensure_not_on_railway()
from agent import create_session, process_message, get_user_projects, get_session, rename_project, generate_and_save_image
from archbrief_cli import AgentServiceError
from floorplan import generate_floorplan_svg
from pdf_generator import generate_pdf
from supabase_client import get_supabase
from project_images import ImageValidationError, normalize_image, store_image, list_images, get_image, delete_image, MAX_BYTES
from visualization_brief import create_brief
from visualization_runs import GenerationBlocked, start_run, list_runs, delete_run

app = Flask(__name__)
CORS(app)


def _require_auth() -> tuple:
    """
    Ověří Bearer token ze záhlaví požadavku.

    Returns:
        (user, None) při úspěchu
        (None, (error_message, status_code)) při chybě
    """
    auth = request.headers.get("Authorization", "")
    token = auth.removeprefix("Bearer ").strip()
    if not token:
        return None, ("Chybí Authorization header", 401)
    try:
        result = get_supabase().auth.get_user(token)
        return result.user, None
    except Exception as exc:
        return None, (f"Neplatný token: {exc}", 401)


@app.route("/api/session/new", methods=["POST"])
def new_session():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True) or {}
        project_name = data.get("project_name", "Nový projekt")
        result = create_session(str(user.id), project_name)
        return jsonify(result)
    except AgentServiceError as exc:
        return jsonify({"error": str(exc)}), 503
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/chat", methods=["POST"])
def chat():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True)
        session_id = (data.get("session_id") or "").strip()
        message = (data.get("message") or "").strip()
        if not session_id or not message:
            return jsonify({"error": "session_id a message jsou povinné"}), 400
        # The brief is only a client hint. process_message resolves its id and
        # revision against the owned project before giving it to the agent.
        result = process_message(
            session_id, message, str(user.id), data.get("visualization_brief")
        )
        return jsonify(result)
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except AgentServiceError as exc:
        return jsonify({"error": str(exc)}), 503
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/projects", methods=["GET"])
def projects():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        result = get_user_projects(str(user.id))
        return jsonify(result)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/session/<session_id>", methods=["GET"])
def get_session_endpoint(session_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = get_session(session_id, str(user.id))
        return jsonify(data)
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/generate-image", methods=["POST"])
def generate_image_endpoint():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True) or {}
        session_id = (data.get("session_id") or "").strip()
        reference_url = data.get("reference_image_url") or None
        if not session_id:
            return jsonify({"error": "session_id je povinný"}), 400
        if reference_url:
            return jsonify({"error": "Volná reference URL není podporována; použijte soukromý AB-001 podklad."}), 400
        result = generate_and_save_image(session_id, reference_url, str(user.id))
        return jsonify(result)
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception:
        app.logger.exception("generate-image failed")
        return jsonify({
            "error": "Vizualizaci se nepodařilo vygenerovat. Zkuste to prosím za chvíli znovu."
        }), 502


@app.route("/api/test-assets/placeholder.jpg", methods=["GET"])
def test_placeholder_endpoint():
    if not is_test_mode():
        return jsonify({"error": "Nenalezeno"}), 404
    return send_file(placeholder_path(), mimetype="image/jpeg", max_age=0)


@app.route("/api/floorplan-svg", methods=["POST"])
def floorplan_svg_endpoint():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True) or {}
        session_id = (data.get("session_id") or "").strip()
        if not session_id:
            return jsonify({"error": "session_id je povinný"}), 400

        sb = get_supabase()
        result = (sb.table("sessions").select("intent_model,project_id").eq("id", session_id).execute())
        if not result.data:
            return jsonify({"error": f"Session '{session_id}' nenalezena"}), 404
        project = sb.table("projects").select("id").eq("id", result.data[0]["project_id"]).eq("user_id", str(user.id)).execute()
        if not project.data:
            return jsonify({"error": "Session nenalezena"}), 404

        floorplan_data = generate_floorplan_svg(result.data[0]["intent_model"])

        try:
            sb.table("sessions").update({
                "floorplan_svg": floorplan_data["svg"],
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }).eq("id", session_id).execute()
        except Exception:
            pass  # non-fatal — sloupec možná ještě neexistuje v DB

        return jsonify(floorplan_data)
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/export-pdf", methods=["POST"])
def export_pdf_endpoint():
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True) or {}
        session_id = (data.get("session_id") or "").strip()
        if not session_id:
            return jsonify({"error": "session_id je povinný"}), 400

        session_data = get_session(session_id, str(user.id))
        user_email = getattr(user, "email", "") or ""

        pdf_bytes = generate_pdf(session_data, user_email)

        project_name = (session_data.get("intent_model") or {}) \
            .get("project", {}).get("name", "projekt")
        safe_name = "".join(
            c if c.isalnum() or c in "-_" else "-"
            for c in project_name.lower()
        ).strip("-") or "projekt"
        from datetime import date as _date
        filename = f"archbrief-{safe_name}-{_date.today()}.pdf"

        return Response(
            pdf_bytes,
            mimetype="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except KeyError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/projects/<project_id>", methods=["PATCH"])
def patch_project(project_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        data = request.get_json(force=True) or {}
        name = (data.get("name") or "").strip()
        if not name:
            return jsonify({"error": "name je povinný"}), 400
        if not get_supabase().table("projects").select("id").eq("id", project_id).eq("user_id", str(user.id)).execute().data:
            return jsonify({"error": "Projekt nenalezen"}), 404
        rename_project(project_id, name)
        return jsonify({"ok": True})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


def _project_id_from_request() -> str:
    return (request.view_args.get("project_id") or "").strip()


@app.route("/api/projects/<project_id>/images", methods=["GET", "POST"])
def project_images_endpoint(project_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        sb = get_supabase()
        if request.method == "GET":
            return jsonify(list_images(sb, project_id, str(user.id)))
        upload = request.files.get("file")
        if not upload:
            return jsonify({"error": "file je povinný"}), 400
        declared_length = request.content_length or upload.content_length or 0
        if declared_length > MAX_BYTES + 1024 * 1024:
            return jsonify({"error": "Upload je příliš velký."}), 413
        content = upload.stream.read(MAX_BYTES + 1)
        if len(content) > MAX_BYTES:
            return jsonify({"error": "Soubor musí mít nejvýše 10 MB."}), 413
        image = normalize_image(content, upload.mimetype)
        row = store_image(sb, project_id, str(user.id), image,
                          request.form.get("view_type", "interior"), request.form.get("caption", ""))
        return jsonify(row), 201
    except ImageValidationError as exc:
        return jsonify({"error": str(exc)}), 400
    except KeyError:
        return jsonify({"error": "Projekt nenalezen"}), 404
    except Exception:
        app.logger.exception("project image operation failed")
        return jsonify({"error": "Operaci s podkladem se nepodařilo dokončit."}), 500


@app.route("/api/projects/<project_id>/images/<image_id>", methods=["DELETE"])
def delete_project_image_endpoint(project_id: str, image_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        delete_image(get_supabase(), project_id, str(user.id), image_id)
        return jsonify({"ok": True})
    except KeyError:
        return jsonify({"error": "Podklad nenalezen"}), 404
    except Exception:
        app.logger.exception("project image deletion failed")
        return jsonify({"error": "Podklad se nepodařilo odstranit; stav lze bezpečně opakovat."}), 500


@app.route("/api/projects/<project_id>/images/<image_id>", methods=["GET"])
def get_project_image_endpoint(project_id: str, image_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        return jsonify(get_image(get_supabase(), project_id, str(user.id), image_id))
    except KeyError:
        return jsonify({"error": "Podklad nenalezen"}), 404


@app.route("/api/projects/<project_id>/visualization-briefs", methods=["GET", "POST"])
def visualization_briefs_endpoint(project_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        sb = get_supabase()
        if not sb.table("projects").select("id").eq("id", project_id).eq("user_id", str(user.id)).execute().data:
            return jsonify({"error": "Projekt nenalezen"}), 404
        if request.method == "GET":
            return jsonify(sb.table("visualization_briefs").select("*").eq("project_id", project_id).order("revision", desc=True).execute().data)
        return jsonify(create_brief(sb, project_id, str(user.id), request.get_json(force=True) or {})), 201
    except (ValueError, KeyError) as exc:
        return jsonify({"error": str(exc)}), 400 if isinstance(exc, ValueError) else 404


@app.route("/api/projects/<project_id>/visualizations", methods=["GET", "POST"])
def visualizations_endpoint(project_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        sb = get_supabase()
        if request.method == "GET":
            return jsonify(list_runs(sb, project_id, str(user.id)))
        data = request.get_json(force=True) or {}
        run = start_run(sb, project_id, str(user.id), str(data.get("brief_id") or ""), str(data.get("idempotency_key") or ""))
        # start_run persists the row first; list_runs is the single authorized
        # serializer that can attach a short-lived private signed URL.
        visible = next((item for item in list_runs(sb, project_id, str(user.id)) if item.get("id") == run.get("id")), run)
        return jsonify(visible), 202
    except GenerationBlocked as exc:
        return jsonify({"error": str(exc), "code": "generation_not_authorized"}), 403
    except (ValueError, KeyError) as exc:
        return jsonify({"error": str(exc)}), 400 if isinstance(exc, ValueError) else 404


@app.route("/api/projects/<project_id>/visualizations/<run_id>", methods=["DELETE"])
def delete_visualization_endpoint(project_id: str, run_id: str):
    user, auth_err = _require_auth()
    if auth_err:
        return jsonify({"error": auth_err[0]}), auth_err[1]
    try:
        delete_run(get_supabase(), project_id, str(user.id), run_id)
        return jsonify({"ok": True})
    except (ValueError, KeyError) as exc:
        return jsonify({"error": str(exc)}), 400 if isinstance(exc, ValueError) else 404


if __name__ == "__main__":
    app.run(debug=True, port=5000)
