"""Mockované testy odolnosti vůči výpadkům externích AI služeb."""
from __future__ import annotations

import importlib
from copy import deepcopy
from unittest import mock

import pytest

import archbrief_cli
from archbrief_cli import (
    AGENT_SERVICE_ERROR_MESSAGE,
    AgentServiceError,
    EMPTY_MODEL,
    call_agent,
)


def test_call_agent_converts_timeout_to_friendly_error_without_changing_model():
    model = deepcopy(EMPTY_MODEL)
    client = mock.Mock()
    client.messages.create.side_effect = TimeoutError("mock timeout")

    with pytest.raises(AgentServiceError, match="AI asistent je momentálně nedostupný"):
        call_agent(client, [{"role": "user", "content": "Ahoj"}], model)

    assert model == EMPTY_MODEL


def test_chat_returns_503_for_anthropic_failure_and_keeps_model_untouched():
    import server

    with mock.patch.object(server, "_require_auth", return_value=(mock.Mock(), None)), \
            mock.patch.object(server, "process_message", side_effect=AgentServiceError(AGENT_SERVICE_ERROR_MESSAGE)):
        response = server.app.test_client().post(
            "/api/chat",
            json={"session_id": "session-1", "message": "Chci dům"},
            headers={"Authorization": "Bearer mocked"},
        )

    assert response.status_code == 503
    assert response.get_json() == {"error": AGENT_SERVICE_ERROR_MESSAGE}


def test_generate_image_returns_friendly_502_when_fal_fails():
    import server

    with mock.patch.object(server, "_require_auth", return_value=(mock.Mock(), None)), \
            mock.patch.object(server, "generate_and_save_image", side_effect=RuntimeError("mock fal failure")):
        response = server.app.test_client().post(
            "/api/generate-image",
            json={"session_id": "session-1"},
            headers={"Authorization": "Bearer mocked"},
        )

    assert response.status_code == 502
    assert "Vizualizaci se nepodařilo vygenerovat" in response.get_json()["error"]


def test_model_can_be_overridden_by_environment(monkeypatch):
    monkeypatch.setenv("ARCHBRIEF_MODEL", "mock-model")
    reloaded = importlib.reload(archbrief_cli)
    try:
        assert reloaded.MODEL == "mock-model"
    finally:
        monkeypatch.delenv("ARCHBRIEF_MODEL", raising=False)
        importlib.reload(archbrief_cli)
