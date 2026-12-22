from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path

import pytest

from backend.backend_config import DEFAULT_LOGBOOK
from conftest import FishTestApp


def _write_media(fish: FishTestApp, filename: str, *, category: str = "trip-photos") -> tuple[Path, Path, Path]:
    root = fish.uploads / category
    previews = root / "_previews"
    previews.mkdir(parents=True, exist_ok=True)
    media = root / filename
    metadata = root / f"{filename}.json"
    preview = previews / f"preview-{Path(filename).stem}.jpg"
    media.write_bytes(b"original image")
    metadata.write_text(json.dumps({"previewFilename": preview.name}), encoding="utf-8")
    preview.write_bytes(b"preview image")
    return media, metadata, preview


def test_delete_upload_refuses_nested_additive_reference_and_keeps_sidecars(fish: FishTestApp) -> None:
    media, metadata, preview = _write_media(fish, "nested-reference.jpg")
    document = deepcopy(DEFAULT_LOGBOOK)
    document["trips"] = [{
        "id": "mobile-trip",
        "title": "Mobile trip",
        "people": [],
        "gearUsed": [],
        "catches": [],
        "lostFish": [],
        # Mobile and future clients can retain media references inside additive fields.
        "mobileExtension": {
            "review": [{"hero": {"category": "trip-photos", "filename": "nested-reference.jpg"}}]
        },
    }]
    fish.logbook.write(document, None)

    response = fish.client.delete(
        "/api/uploads/trip-photos/nested-reference.jpg",
        headers={"X-CSRF-Token": fish.csrf()},
    )

    assert response.status_code == 409
    assert "still attached" in response.get_json()["error"].lower()
    assert media.read_bytes() == b"original image"
    assert metadata.is_file()
    assert preview.read_bytes() == b"preview image"
    assert fish.logbook.read().document == document


def test_delete_unreferenced_upload_removes_its_metadata_and_named_preview(fish: FishTestApp) -> None:
    media, metadata, preview = _write_media(fish, "orphan.jpg")

    response = fish.client.delete(
        "/api/uploads/trip-photos/orphan.jpg",
        headers={"X-CSRF-Token": fish.csrf()},
    )

    assert response.status_code == 200
    assert response.get_json() == {"ok": True}
    assert not media.exists()
    assert not metadata.exists()
    assert not preview.exists()


@pytest.mark.parametrize("category", ["queue", "not-a-category"])
def test_delete_upload_rejects_categories_outside_gallery(category: str, fish: FishTestApp) -> None:
    response = fish.client.delete(
        f"/api/uploads/{category}/photo.jpg",
        headers={"X-CSRF-Token": fish.csrf()},
    )

    assert response.status_code == 400
    assert response.get_json() == {"error": "Invalid upload category"}

