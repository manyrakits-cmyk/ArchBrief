"""Mockované testy odolnosti vůči výpadkům externích AI služeb."""
from __future__ import annotations

import importlib
from copy import deepcopy
import re
from pathlib import Path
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


def test_agent_timeout_budget_fits_gunicorn_timeout():
    import agent

    procfile = (Path(__file__).parents[1] / "Procfile").read_text(encoding="utf-8")
    gunicorn_timeout = int(re.search(r"--timeout (\d+)", procfile).group(1))
    timeout = agent._client.timeout
    read = getattr(timeout, "read", timeout.read)
    connect = getattr(timeout, "connect", timeout.connect)
    assert (agent._client.max_retries + 1) * (read + connect) < gunicorn_timeout


def test_agent_prompt_contains_location_and_no_invented_context_rules():
    assert "site.location" in archbrief_cli._SYSTEM_BASE
    assert "v Pise" in archbrief_cli._SYSTEM_BASE
    assert "Myslíte Pisu?" in archbrief_cli._SYSTEM_BASE
    assert "- Nepřidávej okolnosti, které uživatel neřekl (developerský projekt, sousedství, název stavby…)" in archbrief_cli._SYSTEM_BASE
