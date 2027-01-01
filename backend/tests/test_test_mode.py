from __future__ import annotations

import importlib
import os
import subprocess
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


@pytest.mark.parametrize("railway_var", ["RAILWAY_ENVIRONMENT", "RAILWAY_PROJECT_ID"])
def test_server_import_fails_before_start_on_railway_in_isolated_process(railway_var):
    env = os.environ.copy()
    env.update({
        "ARCHBRIEF_TEST_MODE": "1",
        "ARCHBRIEF_ENV": "test",
        railway_var: "",
        "PYTHONPATH": str(Path(__file__).parents[1]),
    })
    result = subprocess.run(
        [sys.executable, "-c", "import server"],
        cwd=Path(__file__).parents[1], env=env,
        capture_output=True, text=True, timeout=15,
    )
    assert result.returncode != 0
    assert "Railway" in (result.stdout + result.stderr)
    assert "ARCHBRIEF_TEST_MODE" in (result.stdout + result.stderr)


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


def test_generate_image_endpoint_uses_test_asset_and_never_paid_boundary(monkeypatch):
    from io import BytesIO
    from unittest.mock import patch
    from types import SimpleNamespace
    from PIL import Image
    from test_ab001_endpoint_flow import DB
    import agent
    import image_generator
    import server

    db = DB()
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    with patch.object(server, "_require_auth", return_value=(SimpleNamespace(id="u"), None)), \
            patch.object(agent, "get_supabase", return_value=db), \
            patch.object(image_generator.fal_client, "run", side_effect=AssertionError("fal boundary called")), \
            patch("urllib.request.urlopen", side_effect=AssertionError("network boundary called")):
        response = server.app.test_client().post(
            "/api/generate-image", json={"session_id": "s"},
            headers={"Authorization": "Bearer external-double"},
        )

    assert response.status_code == 200
    assert response.get_json()["image_url"] == "/api/test-assets/placeholder.jpg"
    asset = server.app.test_client().get(response.get_json()["image_url"])
    assert asset.status_code == 200
    assert asset.mimetype == "image/jpeg"
    assert asset.data.startswith(b"\xff\xd8")
    with Image.open(BytesIO(asset.data)) as image:
        assert image.format == "JPEG"
        image.verify()


def test_ab001_uses_local_adapter_and_persists_placeholder(monkeypatch):
    from test_ab001_visualization_runs import SB
    import visualization_runs as runs
    import image_generator
    from unittest.mock import patch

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
    sb = SB()
    with patch.object(image_generator.fal_client, "run", side_effect=AssertionError("fal boundary called")), \
            patch.object(image_generator.fal_client, "submit", side_effect=AssertionError("fal boundary called")), \
            patch.object(runs.urllib.request, "urlopen", side_effect=AssertionError("download boundary called")):
        result = runs.start_run(sb, "p", "a", "b", "local-adapter")
    assert result["status"] == "completed"
    assert result["provider_request_id"].startswith("test:mock-v1:")
    assert sb.storage.uploaded == [(
        f"visualizations/{result['id']}/result.jpg",
        test_mode.placeholder_bytes(),
    )]
    assert sb.storage.uploaded[0][1].startswith(b"\xff\xd8")


def test_fake_agent_returns_ordered_patches(monkeypatch):
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    import agent
    agent = importlib.reload(agent)
    try:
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
    finally:
        monkeypatch.delenv("ARCHBRIEF_TEST_MODE", raising=False)
        monkeypatch.delenv("ARCHBRIEF_ENV", raising=False)
        importlib.reload(agent)
