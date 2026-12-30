"""Private project-photo workflow for AB-001.

This module deliberately keeps storage behind a small adapter so all tests use
mock storage and no production bucket or credentials are required locally.
"""
from __future__ import annotations

import io
import os
import re
import uuid
from dataclasses import dataclass

ALLOWED_MEDIA = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_SIDE = 2048
MAX_IMAGES = 5
_SAFE_ID = re.compile(r"^[a-fA-F0-9-]{8,64}$")


class ImageValidationError(ValueError):
    pass


@dataclass(frozen=True)
class NormalizedImage:
    content: bytes
    media_type: str
    width: int
    height: int
    size_bytes: int
    format: str = "JPEG"
    n_frames: int = 1


def normalize_image(content: bytes, media_type: str | None) -> NormalizedImage:
    """Decode, orient, strip metadata and resize using Pillow when available."""
    if not content or len(content) > MAX_BYTES:
        raise ImageValidationError("Soubor musí mít nejvýše 10 MB.")
    media_type = (media_type or "").split(";", 1)[0].lower()
    if media_type not in ALLOWED_MEDIA:
        raise ImageValidationError("Povoleny jsou pouze JPEG, PNG a WebP.")
    try:
        from PIL import Image, ImageOps
    except ImportError as exc:
        raise ImageValidationError("Server nemá aktivní bezpečnou podporu obrázků.") from exc
    try:
        with Image.open(io.BytesIO(content)) as source:
            actual = (source.format or "").upper()
            expected = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}[media_type]
            if actual != expected:
                raise ImageValidationError("Deklarovaný typ neodpovídá skutečnému formátu obrázku.")
            n_frames = int(getattr(source, "n_frames", 1) or 1)
            if n_frames != 1:
                raise ImageValidationError("Animované obrázky nejsou podporovány.")
            source.verify()
        with Image.open(io.BytesIO(content)) as source:
            if source.width * source.height > MAX_PIXELS:
                raise ImageValidationError("Obrázek má více než 24 megapixelů.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
            output = io.BytesIO()
            image.save(output, format="JPEG", quality=90, optimize=True)
            normalized = output.getvalue()
            return NormalizedImage(normalized, "image/jpeg", image.width, image.height, len(normalized), actual, n_frames)
    except ImageValidationError:
        raise
    except Exception as exc:
        raise ImageValidationError("Soubor není platný rastrový obrázek.") from exc


def _project_query(sb, project_id: str, user_id: str):
    result = sb.table("projects").select("id").eq("id", project_id).eq("user_id", user_id).execute()
    if not result.data:
        raise KeyError("Projekt nenalezen")
    return result


def list_images(sb, project_id: str, user_id: str) -> list[dict]:
    _project_query(sb, project_id, user_id)
    rows = sb.table("project_images").select("*").eq("project_id", project_id).eq("deletion_state", "active").order("created_at").execute().data
    bucket = sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images"))
    output = []
    for row in rows:
        item = dict(row)
        signed = bucket.create_signed_url(item["storage_key"], 300)
        item["signed_url"] = signed.get("signedURL") or signed.get("signedUrl") or signed.get("url")
        output.append(item)
    return output


def get_image(sb, project_id: str, user_id: str, image_id: str) -> dict:
    _project_query(sb, project_id, user_id)
    result = sb.table("project_images").select("*").eq("id", image_id).eq("project_id", project_id).eq("deletion_state", "active").execute()
    if not result.data:
        raise KeyError("Podklad nenalezen")
    row = result.data[0]
    bucket = sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images"))
    # URL is created only after the project and active row have been authorized.
    signed = bucket.create_signed_url(row["storage_key"], 300)
    row = dict(row)
    row["signed_url"] = signed.get("signedURL") or signed.get("signedUrl") or signed.get("url")
    return row


def store_image(sb, project_id: str, user_id: str, image: NormalizedImage, view_type: str, caption: str = "") -> dict:
    _project_query(sb, project_id, user_id)
    # The database reservation is the authority under concurrency. The count is
    # retained as a fast error for adapters without the RPC in local tests.
    try:
        reservation = sb.rpc("reserve_project_image_slot", {"p_project_id": project_id}).execute()
        if reservation.data is False or reservation.data == []:
            raise ImageValidationError("Projekt může mít nejvýše 5 podkladových fotografií.")
    except ImageValidationError:
        raise
    except Exception:
        current = list_images(sb, project_id, user_id)
        if len(current) >= MAX_IMAGES:
            raise ImageValidationError("Projekt může mít nejvýše 5 podkladových fotografií.")
    if view_type not in {"interior", "exterior"}:
        raise ImageValidationError("Typ pohledu musí být interiér nebo exteriér.")
    image_id = str(uuid.uuid4())
    key = f"{user_id}/{project_id}/{image_id}.jpg"
    sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images")).upload(
        key, image.content, {"content-type": image.media_type, "upsert": "false"}
    )
    row = {"id": image_id, "project_id": project_id, "storage_key": key, "view_type": view_type,
           "caption": caption[:500], "media_type": image.media_type, "width": image.width,
           "height": image.height, "size_bytes": image.size_bytes, "format": image.format,
           "n_frames": image.n_frames, "deletion_state": "active"}
    try:
        return sb.table("project_images").insert(row).execute().data[0]
    except Exception:
        try:
            sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images")).remove([key])
        finally:
            raise


def delete_image(sb, project_id: str, user_id: str, image_id: str) -> None:
    _project_query(sb, project_id, user_id)
    result = sb.table("project_images").select("*").eq("id", image_id).eq("project_id", project_id).execute()
    if not result.data:
        raise KeyError("Podklad nenalezen")
    row = result.data[0]
    sb.table("project_images").update({"deletion_state": "deleting"}).eq("id", image_id).execute()
    try:
        sb.storage.from_(os.getenv("AB001_STORAGE_BUCKET", "project-images")).remove([row["storage_key"]])
        # Keep a tombstone: briefs/runs retain provenance and FK integrity.
        sb.table("project_images").update({"deletion_state": "deleted", "deleted_at": "now()"}).eq("id", image_id).execute()
    except Exception:
        sb.table("project_images").update({"deletion_state": "delete_failed"}).eq("id", image_id).execute()
        raise
