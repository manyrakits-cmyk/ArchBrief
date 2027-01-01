from __future__ import annotations

import importlib
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import test_mode


@pytest.mark.parametrize("missing", ["ARCHBRIEF_TEST_MODE", "ARCHBRIEF_ENV"])
def test_test_mode_requires_both_environment_variables(monkeypatch, missing):
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    monkeypatch.delenv(missing, raising=False)
    assert not test_mode.is_test_mode()


def test_railway_environment_rejects_test_mode(monkeypatch):
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
    with pytest.raises(RuntimeError, match="Railway"):
        test_mode.ensure_not_on_railway()


def test_placeholder_is_a_repository_jpeg():
    path = Path(__file__).parents[1] / "test_assets" / "placeholder.jpg"
    assert path.is_file()
    assert path.read_bytes().startswith(b"\xff\xd8")


def test_placeholder_endpoint_exists_only_in_test_mode(monkeypatch):
    import server
    client = server.app.test_client()
    monkeypatch.delenv("ARCHBRIEF_TEST_MODE", raising=False)
    monkeypatch.delenv("ARCHBRIEF_ENV", raising=False)
    assert client.get("/api/test-assets/placeholder.jpg").status_code == 404
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    response = client.get("/api/test-assets/placeholder.jpg")
    assert response.status_code == 200
    assert response.mimetype == "image/jpeg"
    assert response.data.startswith(b"\xff\xd8")


def test_ab001_uses_local_adapter_and_persists_placeholder(monkeypatch):
    from test_ab001_visualization_runs import SB
    import visualization_runs as runs

    values = {
        "ARCHBRIEF_TEST_MODE": "1", "ARCHBRIEF_ENV": "test",
        "AB001_GENERATION_ENABLED": "true", "AB001_TEST_ADAPTER": "true",
        "AB001_MAX_COST_USD": "0.01", "AB001_APPROVED_COST_USD": "0.01",
        "AB001_APPROVED_BUDGET_USD": "0.10", "AB001_APPROVED_RUN_LIMIT": "10",
        "AB001_APPROVED_DAILY_LIMIT": "10", "AB001_APPROVED_PROVIDER": "test",
        "AB001_APPROVED_MODEL": "mock-v1",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    result = runs.start_run(SB(), "p", "a", "b", "local-adapter")
    assert result["status"] == "completed"
    assert result["provider_request_id"].startswith("test:mock-v1:")


def test_fake_agent_returns_ordered_patches(monkeypatch):
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    import agent
    agent = importlib.reload(agent)
    model = {"project": {}, "site": {}, "program": {"spaces": []}}
    first = agent.call_agent(agent._client, [{"role": "user", "content": "init"}], model)
    second = agent.call_agent(agent._client, [
        {"role": "user", "content": "init"},
        {"role": "assistant", "content": "{}"},
        {"role": "user", "content": "pokoj"},
    ], model)
    third = agent.call_agent(agent._client, [
        {"role": "user", "content": "init"},
        {"role": "assistant", "content": "{}"},
        {"role": "user", "content": "pokoj"},
        {"role": "assistant", "content": "{}"},
        {"role": "user", "content": "díky"},
    ], model)
    assert first["intent_model_update"] == {"project": {"type": "rekonstrukce bytu"}, "site": {"location": "Testov"}}
    assert second["intent_model_update"]["program"]["spaces"] == [{"id": "obyvak", "name": "Obývák", "area_target": 25}]
    assert third["intent_model_update"] == {}
    assert first["assistant_message"].startswith("Testovací odpověď č. 1.")
