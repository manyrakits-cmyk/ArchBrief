from __future__ import annotations

import os
import sys
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import visualization_runs as runs


class Result:
    def __init__(self, data):
        self.data = data


class Storage:
    def __init__(self):
        self.uploaded = []

    def from_(self, _bucket):
        return self

    def create_signed_url(self, key, _ttl):
        return {"signedURL": f"https://mock/{key}"}

    def upload(self, key, content, _options):
        self.uploaded.append((key, content))


class Query:
    def __init__(self, sb, table):
        self.sb, self.table, self.filters, self.operation = sb, table, [], "select"
        self.payload = None
        self.columns = None

    def select(self, columns="*"):
        self.columns = columns
        return self
    def eq(self, key, value): self.filters.append((key, value)); return self
    def neq(self, key, value): self.filters.append((f"!{key}", value)); return self
    def in_(self, key, value): self.filters.append((f"@{key}", value)); return self
    def order(self, *_args, **_kwargs): return self
    def limit(self, *_): return self
    def insert(self, payload): self.operation, self.payload = "insert", payload; return self
    def update(self, payload): self.operation, self.payload = "update", payload; return self

    def execute(self):
        rows = self.sb.rows.setdefault(self.table, [])
        if self.operation == "insert":
            if any(r.get("project_id") == self.payload.get("project_id") and r.get("idempotency_key") == self.payload.get("idempotency_key") for r in rows):
                raise RuntimeError("unique idempotency")
            if self.table == "visualization_runs" and any(r.get("project_id") == self.payload.get("project_id") and r.get("status") in {"running", "unknown"} for r in rows):
                raise RuntimeError("unique active")
            item = dict(self.payload)
            item.setdefault("id", f"run-{len(rows) + 1}")
            rows.append(item)
            return Result([item])
        selected = [r for r in rows if all((r.get(k[1:]) != v if k.startswith("!") else r.get(k[1:]) in v if k.startswith("@") else r.get(k) == v) for k, v in self.filters)]
        if self.operation == "update":
            for row in selected: row.update(self.payload)
        elif self.operation == "select" and self.columns not in (None, "*"):
            fields = {field.strip() for field in self.columns.split(",")}
            selected = [{key: row.get(key) for key in fields} for row in selected]
        return Result(selected)


class SB:
    def __init__(self):
        self.rows = {"projects": [{"id": "p", "user_id": "a"}],
                     "project_images": [{"id": "img", "project_id": "p", "storage_key": "a/p/img.jpg", "deletion_state": "active"}],
                     "visualization_briefs": [{"id": "b", "project_id": "p", "source_image_id": "img", "confirmed_at": "now", "revision": 1, "view_type": "interior", "change_requests": "keep roof", "preserve_requirements": []}],
                     "visualization_runs": []}
        self.storage = Storage()

    def table(self, name): return Query(self, name)


@pytest.fixture
def approved(monkeypatch):
    values = {"AB001_GENERATION_ENABLED": "true", "AB001_TEST_ADAPTER": "true", "AB001_MAX_COST_USD": "0.01", "AB001_APPROVED_COST_USD": "0.01", "AB001_APPROVED_BUDGET_USD": "0.10",
              "AB001_APPROVED_RUN_LIMIT": "10", "AB001_APPROVED_DAILY_LIMIT": "10", "AB001_APPROVED_PROVIDER": "test", "AB001_APPROVED_MODEL": "mock-v1"}
    for key, value in values.items(): monkeypatch.setenv(key, value)


def test_provider_arguments_and_result_are_persisted(approved):
    sb = SB()
    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-1", "output": b"jpeg"}) as provider:
        result = runs.start_run(sb, "p", "a", "b", "key-1")
    provider.assert_called_once()
    assert provider.call_args.args[0].startswith("interior architectural visualization")
    assert provider.call_args.args[1] == "https://mock/a/p/img.jpg"
    assert result["status"] == "completed"
    assert result["output_storage_key"] == f"visualizations/{result['id']}/result.jpg"


def test_same_key_has_exactly_one_provider_call(approved):
    sb = SB()
    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-1", "output": b"jpeg"}) as provider:
        first = runs.start_run(sb, "p", "a", "b", "same")
        second = runs.start_run(sb, "p", "a", "b", "same")
    assert provider.call_count == 1
    assert second["id"] == first["id"]


def test_explicit_new_variant_after_success_requires_new_key(approved):
    sb = SB()
    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-1", "output": b"jpeg"}) as provider:
        first = runs.start_run(sb, "p", "a", "b", "variant-1")
        assert first["status"] == "completed"
        second = runs.start_run(sb, "p", "a", "b", "variant-2")
    assert provider.call_count == 2
    assert first["id"] != second["id"]


def test_unknown_result_is_not_retried_or_charged_again(approved):
    sb = SB()
    with patch.object(runs, "generate_image", side_effect=TimeoutError) as provider:
        first = runs.start_run(sb, "p", "a", "b", "unknown")
        second = runs.start_run(sb, "p", "a", "b", "unknown")
    assert provider.call_count == 1
    assert first["status"] == second["status"] == "unknown"


def test_foreign_project_is_rejected(approved):
    with pytest.raises(KeyError):
        runs.start_run(SB(), "p", "other-user", "b", "foreign")


def test_exhausted_limit_blocks_before_provider(approved):
    sb = SB()
    sb.rows["visualization_runs"] = [{"project_id": "p", "status": "completed", "created_at": "2026-12-30T00:00:00Z"} for _ in range(10)]
    with patch.object(runs, "generate_image") as provider, pytest.raises(ValueError, match="limitu"):
        runs.start_run(sb, "p", "a", "b", "over-limit")
    provider.assert_not_called()


def test_budget_projection_counts_estimated_cost_and_fake_honors_columns(approved):
    sb = SB()
    sb.rows["visualization_runs"] = [{
        "project_id": "p", "status": "completed",
        "created_at": "2026-12-30T00:00:00Z", "estimated_cost_usd": "0.10",
    }]
    with patch.object(runs, "generate_image") as provider, pytest.raises(ValueError, match="rozpočet"):
        runs.start_run(sb, "p", "a", "b", "over-budget")
    provider.assert_not_called()


def test_real_adapter_seam_preserves_provider_request_id_without_network(approved, monkeypatch):
    class Request:
        request_id = "remote-request-7"

        def get(self):
            return {"images": [{"url": "https://provider.invalid/result.jpg"}]}

    monkeypatch.setenv("AB001_APPROVED_PROVIDER", "fal")
    monkeypatch.setenv("AB001_APPROVED_MODEL", "fal-ai/flux/dev/image-to-image")
    sb = SB()
    with patch("image_generator.fal_client.submit", return_value=Request()) as submit, \
            patch.object(runs.urllib.request, "urlopen") as urlopen:
        urlopen.return_value.__enter__.return_value.read.return_value = b"jpeg"
        result = runs.start_run(sb, "p", "a", "b", "adapter-seam")
    submit.assert_called_once()
    assert result["provider_request_id"] == "remote-request-7"
    urlopen.assert_called_once()


def test_completed_run_is_immediately_visible_with_owner_signed_url(approved):
    sb = SB()
    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-1", "output": b"jpeg"}):
        created = runs.start_run(sb, "p", "a", "b", "signed-result")
    visible = next(item for item in runs.list_runs(sb, "p", "a") if item["id"] == created["id"])
    assert visible["result_url"] == f"https://mock/visualizations/{created['id']}/result.jpg"


def test_storage_failure_is_recorded_without_second_provider_call(approved):
    sb = SB()
    def fail_upload(*_args, **_kwargs): raise OSError("storage down")
    sb.storage.upload = fail_upload
    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-1", "output": b"jpeg"}) as provider:
        result = runs.start_run(sb, "p", "a", "b", "storage")
        retry = runs.start_run(sb, "p", "a", "b", "storage")
    assert provider.call_count == 1
    # Storage failed after the provider request was accepted and its ID was
    # durably written; retrying would risk a second paid request.
    assert result["status"] == retry["status"] == "unknown"


@pytest.mark.parametrize("value", ["nan", "inf", "-inf"])
def test_non_finite_price_blocks_before_provider(approved, monkeypatch, value):
    monkeypatch.setenv("AB001_MAX_COST_USD", value)
    with patch.object(runs, "generate_image") as provider, pytest.raises(runs.GenerationBlocked):
        runs.start_run(SB(), "p", "a", "b", f"non-finite-{value}")
    provider.assert_not_called()


def test_foreign_provider_or_model_blocks_before_provider(approved, monkeypatch):
    monkeypatch.setenv("AB001_APPROVED_PROVIDER", "other")
    monkeypatch.setenv("AB001_APPROVED_MODEL", "other-model")
    with patch.object(runs, "generate_image") as provider, pytest.raises(runs.GenerationBlocked):
        runs.start_run(SB(), "p", "a", "b", "foreign-adapter")
    provider.assert_not_called()


@pytest.mark.parametrize("provider,model", [
    ("fal", "fal-ai/flux/dev/image-to-image"),
    ("test", "not-mock-v1"),
])
def test_test_mode_requires_exact_local_provider_and_model(approved, monkeypatch, provider, model):
    monkeypatch.setenv("ARCHBRIEF_TEST_MODE", "1")
    monkeypatch.setenv("ARCHBRIEF_ENV", "test")
    monkeypatch.setenv("AB001_APPROVED_PROVIDER", provider)
    monkeypatch.setenv("AB001_APPROVED_MODEL", model)
    with patch.object(runs, "generate_image") as paid_or_wrong_adapter, \
            pytest.raises(runs.GenerationBlocked, match="(?i)test|adaptér|parametr"):
        runs.start_run(SB(), "p", "a", "b", f"wrong-{provider}-{model}")
    paid_or_wrong_adapter.assert_not_called()


def test_get_failure_keeps_real_request_id_and_unknown_state(approved, monkeypatch):
    class Request:
        request_id = "remote-request-get-failed"
        def get(self):
            raise TimeoutError("poll failed")

    monkeypatch.setenv("AB001_APPROVED_PROVIDER", "fal")
    monkeypatch.setenv("AB001_APPROVED_MODEL", "fal-ai/flux/dev/image-to-image")
    sb = SB()
    with patch("image_generator.fal_client.submit", return_value=Request()):
        result = runs.start_run(sb, "p", "a", "b", "get-failure")
    assert result["status"] == "unknown"
    assert result["provider_request_id"] == "remote-request-get-failed"


def test_request_id_write_failure_is_not_reported_as_retryable_failed(approved, monkeypatch):
    sb = SB()
    original_finish = runs._finish
    calls = {"count": 0}

    def fail_id_write(db, run_id, patch):
        calls["count"] += 1
        if calls["count"] == 1:
            raise OSError("database write failed")
        return original_finish(db, run_id, patch)

    with patch.object(runs, "generate_image", return_value={"request_id": "test:req-write", "output": b"jpeg"}) as provider, \
            patch.object(runs, "_finish", side_effect=fail_id_write):
        result = runs.start_run(sb, "p", "a", "b", "id-write-failure")
    provider.assert_called_once()
    assert result["status"] == "unknown"
