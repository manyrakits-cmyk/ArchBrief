from __future__ import annotations

import os
import sys
from unittest.mock import Mock

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from project_images import ImageValidationError, normalize_image
from visualization_brief import validate_brief
from visualization_runs import GenerationBlocked, start_run


def test_brief_allowlists_view_and_preserve_fields():
    brief = validate_brief({"source_image_id": "img-1", "view_type": "exterior", "preserve_requirements": ["střecha", 3]})
    assert brief["view_type"] == "exterior"
    assert brief["preserve_requirements"] == ["střecha", "3"]
    with pytest.raises(ValueError):
        validate_brief({"source_image_id": "img-1", "view_type": "plan"})


def test_image_validation_rejects_svg_and_oversized_payload():
    with pytest.raises(ImageValidationError):
        normalize_image(b"<svg />", "image/svg+xml")
    with pytest.raises(ImageValidationError):
        normalize_image(b"x" * (10 * 1024 * 1024 + 1), "image/jpeg")


def test_paid_run_is_blocked_without_authorized_budget(monkeypatch):
    monkeypatch.delenv("AB001_GENERATION_ENABLED", raising=False)
    monkeypatch.delenv("AB001_MAX_COST_USD", raising=False)
    with pytest.raises(GenerationBlocked):
        start_run(Mock(), "project", "user", "brief", "idem-1")
