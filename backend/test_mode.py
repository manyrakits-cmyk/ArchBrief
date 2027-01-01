"""Centralized, deliberately strict switch for the browser test environment."""
from __future__ import annotations

import os


def is_test_mode() -> bool:
    return (os.getenv("ARCHBRIEF_TEST_MODE") == "1"
            and os.getenv("ARCHBRIEF_ENV") == "test")


def ensure_not_on_railway() -> None:
    """Fail closed before Flask starts if the test switch reaches Railway."""
    if is_test_mode() and (os.getenv("RAILWAY_ENVIRONMENT") is not None
                           or os.getenv("RAILWAY_PROJECT_ID") is not None):
        raise RuntimeError(
            "ARCHBRIEF_TEST_MODE je zakázán na Railway; odstraňte testovací režim."
        )


def placeholder_path():
    from pathlib import Path
    return Path(__file__).with_name("test_assets") / "placeholder.jpg"


def placeholder_bytes() -> bytes:
    return placeholder_path().read_bytes()
