from __future__ import annotations

import io
import os
import sys
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import agent
import server
import visualization_runs
import image_generator


class Result:
    def __init__(self, data):
        self.data = data


class Storage:
    def __init__(self):
        self.objects = {}

    def from_(self, _bucket):
        return self

    def upload(self, key, content, _options):
        self.objects[key] = content

    def remove(self, keys):
        for key in keys:
            self.objects.pop(key, None)

    def create_signed_url(self, key, _ttl):
        return {"signedURL": f"https://local.invalid/signed/{key}"}


class Auth:
    def __init__(self):
        self.users = {"u-token": SimpleNamespace(id="u"), "other-token": SimpleNamespace(id="other")}

    def get_user(self, token):
        user = self.users.get(token)
        if user is None:
            raise ValueError("invalid token")
        return SimpleNamespace(user=user)


class Query:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.filters, self.operation, self.payload = [], "select", None
        self.columns, self.order_key, self.descending, self.limit_count = "*", None, False, None

    def select(self, columns="*"): self.columns = columns; return self
    def eq(self, key, value): self.filters.append((key, "eq", value)); return self
    def neq(self, key, value): self.filters.append((key, "neq", value)); return self
    def in_(self, key, values): self.filters.append((key, "in", values)); return self
    def order(self, key, desc=False, **_): self.order_key, self.descending = key, desc; return self
    def limit(self, count): self.limit_count = count; return self
    def insert(self, payload): self.operation, self.payload = "insert", payload; return self
    def update(self, payload): self.operation, self.payload = "update", payload; return self

    def execute(self):
        rows = self.db.rows.setdefault(self.table, [])
        if self.operation == "insert":
            item = dict(self.payload)
            item.setdefault("id", f"{self.table}-{len(rows) + 1}")
            rows.append(item)
            return Result([item])
        selected = []
        for row in rows:
            if all((row.get(key) == value if op == "eq" else row.get(key) != value if op == "neq" else row.get(key) in value) for key, op, value in self.filters):
                selected.append(row)
        if self.order_key:
            selected.sort(key=lambda row: row.get(self.order_key) or 0, reverse=self.descending)
        if self.limit_count is not None:
            selected = selected[:self.limit_count]
        if self.operation == "update":
            for row in selected: row.update(self.payload)
            return Result(selected)
        if self.columns not in ("*", None):
            fields = {field.strip() for field in self.columns.split(",")}
            selected = [{key: row.get(key) for key in fields} for row in selected]
        return Result(selected)


class DB:
    def __init__(self):
        self.rows = {
            "projects": [{"id": "p", "user_id": "u", "name": "Průchod"}],
            "sessions": [{"id": "s", "project_id": "p", "intent_model": {}, "conversation": []}],
            "project_images": [], "visualization_briefs": [], "visualization_runs": [],
        }
        self.storage = Storage()
        self.auth = Auth()

    def table(self, name): return Query(self, name)
    def rpc(self, _name, _args): return Result(True)


def _jpeg():
    out = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(out, format="JPEG")
    return out.getvalue()


def test_real_endpoints_cover_photo_chat_reconfirm_run_history_and_delete(monkeypatch):
    db = DB()
    values = {"AB001_GENERATION_ENABLED": "true", "AB001_TEST_ADAPTER": "true",
              "AB001_MAX_COST_USD": "0.01", "AB001_APPROVED_COST_USD": "0.01",
              "AB001_APPROVED_BUDGET_USD": "0.10", "AB001_APPROVED_RUN_LIMIT": "10",
              "AB001_APPROVED_DAILY_LIMIT": "10", "AB001_APPROVED_PROVIDER": "fal",
              "AB001_APPROVED_MODEL": "fal-ai/flux/dev/image-to-image"}
    for key, value in values.items(): monkeypatch.setenv(key, value)
    user = SimpleNamespace(id="u")
    response = {"assistant_message": "Změnu připravím k potvrzení.", "intent_model_update": {}}
    class Request:
        request_id = "remote-request-flow"

        def get(self):
            return {"images": [{"url": "https://provider.invalid/result.jpg"}]}

    with patch.object(server, "get_supabase", return_value=db), \
            patch.object(agent, "get_supabase", return_value=db), \
            patch.object(agent, "call_agent", return_value=response), \
            patch.object(image_generator.fal_client, "submit", return_value=Request()) as submit, \
            patch.object(visualization_runs.urllib.request, "urlopen") as urlopen:
        urlopen.return_value.__enter__.return_value.read.return_value = b"jpeg"
        headers = {"Authorization": "Bearer u-token"}
        client = server.app.test_client()
        uploaded = client.post("/api/projects/p/images", data={"file": (io.BytesIO(_jpeg()), "house.jpg"), "view_type": "exterior"}, content_type="multipart/form-data", headers=headers)
        assert uploaded.status_code == 201
        image_id = uploaded.get_json()["id"]
        brief = client.post("/api/projects/p/visualization-briefs", json={"source_image_id": image_id, "view_type": "exterior", "change_requests": "dřevěná fasáda"}, headers=headers)
        assert brief.status_code == 201
        first = brief.get_json()
        chat = client.post("/api/chat", json={"session_id": "s", "message": "Změň barvu na bílou", "visualization_brief": {"id": first["id"], "revision": 1, "source_image_id": image_id, "view_type": "exterior"}}, headers=headers)
        assert chat.status_code == 200
        assert "Změň barvu na bílou" in chat.get_json()["visualization_brief_draft"]["change_requests"]
        revised = client.post("/api/projects/p/visualization-briefs", json=chat.get_json()["visualization_brief_draft"], headers=headers)
        assert revised.status_code == 201
        run = client.post("/api/projects/p/visualizations", json={"brief_id": revised.get_json()["id"], "idempotency_key": "flow-1"}, headers=headers)
        assert run.status_code == 202
        assert "dřevěná fasáda" in run.get_json()["prompt_snapshot"]
        assert "bílou" in run.get_json()["prompt_snapshot"]
        same = client.post("/api/projects/p/visualizations", json={"brief_id": revised.get_json()["id"], "idempotency_key": "flow-1"}, headers=headers)
        assert same.status_code == 202 and same.get_json()["id"] == run.get_json()["id"]
        second = client.post("/api/projects/p/visualizations", json={"brief_id": revised.get_json()["id"], "idempotency_key": "flow-2"}, headers=headers)
        assert second.status_code == 202 and second.get_json()["id"] != run.get_json()["id"]
        assert submit.call_count == 2 and urlopen.call_count == 2
        history = client.get("/api/projects/p/visualizations", headers=headers)
        assert history.status_code == 200 and len(history.get_json()) == 2
        assert history.get_json()[0]["result_url"].startswith("https://local.invalid/signed/")
        foreign = client.get("/api/projects/p/visualizations", headers={"Authorization": "Bearer other-token"})
        assert foreign.status_code == 404
        deleted = client.delete(f"/api/projects/p/visualizations/{run.get_json()['id']}", headers=headers)
        assert deleted.status_code == 200
        deleted_second = client.delete(f"/api/projects/p/visualizations/{second.get_json()['id']}", headers=headers)
        assert deleted_second.status_code == 200
        assert client.get("/api/projects/p/visualizations", headers=headers).get_json() == []
