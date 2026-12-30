from __future__ import annotations

import io
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from project_images import ImageValidationError, normalize_image
from visualization_brief import brief_prompt, validate_brief


def _image(fmt: str, **kwargs) -> bytes:
    Image = pytest.importorskip("PIL.Image")
    image = Image.new("RGB", (40, 20), "white")
    out = io.BytesIO()
    image.save(out, format=fmt, **kwargs)
    return out.getvalue()


def test_actual_format_must_match_declared_mime_and_is_normalized():
    with pytest.raises(ImageValidationError):
        normalize_image(_image("PNG"), "image/jpeg")
    normalized = normalize_image(_image("PNG"), "image/png")
    assert normalized.media_type == "image/jpeg"
    assert normalized.format == "PNG"
    assert normalized.n_frames == 1


def test_animated_images_are_rejected():
    Image = pytest.importorskip("PIL.Image")
    content = _image("WEBP", save_all=True, append_images=[Image.new("RGB", (40, 20), "black")], duration=1)
    with pytest.raises(ImageValidationError, match="Animované"):
        normalize_image(content, "image/webp")


def test_brief_prompt_contains_limits_and_strict_types():
    brief = validate_brief({"source_image_id": "img-1", "view_type": "interior", "limitations": "bez zásahu do nosných stěn"})
    assert "bez zásahu" in brief_prompt(brief)
    with pytest.raises(ValueError):
        validate_brief({"source_image_id": "img-1", "view_type": "side"})
