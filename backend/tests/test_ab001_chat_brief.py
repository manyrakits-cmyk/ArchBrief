from __future__ import annotations

import os
import sys
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import agent


class Result:
    def __init__(self, data):
        self.data = data


class Query:
    def __init__(self, db, table):
        self.db, self.table, self.filters, self.op, self.payload = db, table, [], "select", None

    def select(self, *_): return self
    def eq(self, key, value): self.filters.append((key, value)); return self
    def update(self, payload): self.op, self.payload = "update", payload; return self

    def execute(self):
        rows = self.db.rows.setdefault(self.table, [])
        selected = [row for row in rows if all(row.get(key) == value for key, value in self.filters)]
        if self.op == "update":
            for row in selected: row.update(self.payload)
        return Result(selected)


class DB:
    def __init__(self):
        self.rows = {
            "sessions": [{"id": "s", "project_id": "p", "intent_model": {}, "conversation": []}],
            "projects": [{"id": "p", "user_id": "u"}],
            "visualization_briefs": [{
                "id": "b", "project_id": "p", "revision": 2,
                "source_image_id": "img", "view_type": "exterior",
                "change_requests": "dřevěné obložení", "preserve_requirements": ["střecha"],
                "confirmed_at": "2026-12-30T00:00:00Z",
            }],
        }

    def table(self, name): return Query(self, name)


def test_chat_passes_owned_confirmed_brief_into_agent_context():
    db = DB()
    seen = {}

    def fake_call(_client, conversation, _model):
        seen["conversation"] = conversation
        return {"assistant_message": "Rozumím fotografickému zadání.", "intent_model_update": {}}

    with patch.object(agent, "get_supabase", return_value=db), patch.object(agent, "call_agent", side_effect=fake_call):
        result = agent.process_message("s", "Změň prosím barvu fasády.", "u", {
            "id": "b", "revision": 2, "source_image_id": "img", "view_type": "exterior",
        })

    message = seen["conversation"][-2]["content"]
    assert "Změň prosím barvu fasády." in message
    assert "dřevěné obložení" in message
    assert "novou revizi a nové potvrzení" in message
    assert result["assistant_message"] == "Rozumím fotografickému zadání."
    assert "Požadavek z rozhovoru: Změň prosím barvu fasády." in result["visualization_brief_draft"]["change_requests"]
    assert not any(row.get("revision") == 3 for row in db.rows["visualization_briefs"])


def test_chat_rejects_foreign_brief_before_agent_call():
    db = DB()
    with patch.object(agent, "get_supabase", return_value=db), patch.object(agent, "call_agent") as call:
        with pytest.raises(KeyError):
            agent.process_message("s", "cizí", "u", {
                "id": "foreign", "revision": 1, "source_image_id": "other", "view_type": "interior",
            })
    call.assert_not_called()
