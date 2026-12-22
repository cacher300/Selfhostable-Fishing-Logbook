from __future__ import annotations

import json
import math
import re
import shutil
import unicodedata
import uuid
from copy import deepcopy
from dataclasses import dataclass
from difflib import SequenceMatcher
from io import BytesIO
from pathlib import Path
from typing import BinaryIO, Callable
from zipfile import BadZipFile, ZIP_STORED, ZipFile

from .backend_config import ALLOWED_IMAGE_EXTENSIONS, DEFAULT_LOGBOOK, PREVIEW_DIRNAME, UPLOAD_CATEGORIES
from .logbook_store import canonical_trip_times, validate_logbook
from .media_service import media_key_from_reference, referenced_uploads, shared_image_preview
from .shared_trip_units import convert_incoming_measurements


SHARED_ARCHIVE_FORMAT = "fishing-logbook-shared-trip"
SHARED_ARCHIVE_VERSION = 2


def _checked_logbook(document: dict) -> dict:
    valid, error = validate_logbook(document)
    if not valid:
        raise SharedTripArchiveError(error or "Only v2 logbooks are supported.")
    return deepcopy(canonical_trip_times(document))


_GEAR_COLLECTIONS = ("lures", "flashers", "reels", "rods", "rodReelCombos")
_ID_COLLECTIONS = ("lures", "flashers", "reels", "rods", "rodReelCombos")
_FISH_GEAR = (("lures", "secondBeadLureId"), ("lures", "thirdBeadLureId"), ("lures", "lureId"),
              ("flashers", "flasherId"), ("rods", "rodId"))
_SETUP_GEAR = (*_FISH_GEAR, ("lures", "cheaterLureId"), ("reels", "reelId"), ("rodReelCombos", "comboId"))


def _detach_shared_trip(trip):
    if isinstance(trip, dict):
        # Device-transfer lineage belongs in the authenticated transfer
        # envelope and is recorded locally after review, never embedded in a
        # portable .trip file sent to a friend or another device.
        trip.pop("tripTransfer", None)
        if isinstance(trip.get("track"), dict):
            trip["track"]["recording"] = False
        if trip.get("liveStatus") in ("active", "paused") or any(
            isinstance(event, dict) and event.get("kind") == "trip-started" for event in trip.get("liveEvents") or []
        ):
            trip["liveStatus"] = "completed"
        trip.pop("pausedAt", None)
        trip.pop("experimentId", None)
        trip.pop("experimentIds", None)
    if isinstance(trip, dict) and isinstance(trip.get("gearUsed"), list):
        for line in trip["gearUsed"]:
            if isinstance(line, dict):
                line.pop("experimentAssignments", None)


class SharedTripArchiveError(ValueError):
    """A share archive is invalid or cannot be merged safely."""


@dataclass
class ArchiveMedia:
    category: str
    filename: str
    content: bytes | Path
    metadata: dict
    preview: bytes | None = None


@dataclass
class SharedTripArchive:
    logbook: dict
    media: dict[tuple[str, str], ArchiveMedia]


def normalized_name(value: object) -> str:
    """Compare human names without treating presentation differences as identity."""
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(character for character in text if not unicodedata.combining(character))
    return re.sub(r"[^a-z0-9]+", "", text.casefold())


def _record_by_id(records: list[dict], record_id: object) -> dict | None:
    requested_id = str(record_id or "")
    return next((item for item in records if str(item.get("id") or "") == requested_id), None)


def _records_by_ids(records: list[dict], ids: set[str]) -> list[dict]:
    return [deepcopy(item) for item in records if str(item.get("id") or "") in ids]


def _referenced_trip_ids(trip: dict, combos: list[dict]) -> dict[str, set[str]]:
    referenced = {key: set() for key in (*_ID_COLLECTIONS, "people", "spots", "drifts")}
    for person in trip.get("people", []):
        if isinstance(person, dict) and person.get("id"):
            referenced["people"].add(str(person["id"]))
    for record_group in ("catches", "lostFish"):
        for record in trip.get(record_group, []):
            if not isinstance(record, dict):
                continue
            for key, field in (("people", "personId"), ("spots", "spotId"), ("drifts", "driftId"), *_FISH_GEAR):
                if record.get(field):
                    referenced[key].add(str(record[field]))
    for setup in trip.get("gearUsed", []):
        if not isinstance(setup, dict):
            continue
        for key, field in (("people", "personId"), *_SETUP_GEAR):
            if setup.get(field):
                referenced[key].add(str(setup[field]))
    for combo in combos:
        if combo.get("id") in referenced["rodReelCombos"]:
            for key, field in (("rods", "rodId"), ("reels", "reelId")):
                if combo.get(field):
                    referenced[key].add(str(combo[field]))
    return referenced


def build_shared_logbook(logbook: dict, trip_id: str) -> dict:
    """Return a valid, intentionally small logbook document for one shared trip."""
    normalized = _checked_logbook(logbook)
    trip = _record_by_id(normalized["trips"], trip_id)
    if not trip:
        raise SharedTripArchiveError("Trip not found.")

    selected_trip = deepcopy(trip)
    _detach_shared_trip(selected_trip)
    # An expedition represents other trip history, so a single-trip share stands alone.
    selected_trip["expeditionId"] = ""
    referenced = _referenced_trip_ids(selected_trip, normalized["rodReelCombos"])

    selected_combos = _records_by_ids(normalized["rodReelCombos"], referenced["rodReelCombos"])

    people_sources = [*normalized.get("people", []), *(selected_trip.get("people", []))]
    people_by_id: dict[str, dict] = {}
    for person in people_sources:
        if isinstance(person, dict) and person.get("id") and person.get("name"):
            people_by_id.setdefault(str(person["id"]), {"id": str(person["id"]), "name": str(person["name"]).strip()})

    locations: list[dict] = []
    location = _record_by_id(normalized.get("locations", []), selected_trip.get("locationId"))
    if not location:
        location_name = normalized_name(selected_trip.get("location"))
        location = next((item for item in normalized.get("locations", []) if normalized_name(item.get("name")) == location_name), None)
    if location:
        selected_location = deepcopy(location)
        launch_id = str(selected_trip.get("launchId") or "")
        launch_name = normalized_name(selected_trip.get("launch"))
        selected_location["launches"] = [
            launch for launch in selected_location.get("launches", [])
            if str(launch.get("id") or "") == launch_id
            or (launch_name and normalized_name(launch.get("name")) == launch_name)
        ]
        locations.append(selected_location)

    shared = deepcopy(DEFAULT_LOGBOOK)
    shared["settings"]["units"].update(normalized["settings"].get("units", {}))
    shared.pop("experiments", None)
    shared.update({
        "schemaVersion": 2,
        "trips": [selected_trip],
        "people": [people_by_id[person_id] for person_id in referenced["people"] if person_id in people_by_id],
        "locations": locations,
        "spots": _records_by_ids(normalized.get("spots", []), referenced["spots"]),
        "drifts": _records_by_ids(normalized.get("drifts", []), referenced["drifts"]),
        "expeditions": [],
        "lures": _records_by_ids(normalized.get("lures", []), referenced["lures"]),
        "flashers": _records_by_ids(normalized.get("flashers", []), referenced["flashers"]),
        "reels": _records_by_ids(normalized.get("reels", []), referenced["reels"]),
        "rods": _records_by_ids(normalized.get("rods", []), referenced["rods"]),
        "rodReelCombos": selected_combos,
    })
    valid, error = validate_logbook(shared)
    if not valid:
        raise SharedTripArchiveError(error or "The selected trip cannot be shared.")
    return shared


def create_shared_archive(
    logbook: dict,
    trip_id: str,
    read_media: Callable[[str, str], ArchiveMedia | None],
    output: BinaryIO | None = None,
) -> BinaryIO:
    shared = build_shared_logbook(logbook, trip_id)
    requested_media = referenced_uploads(shared)
    archive = output if output is not None else BytesIO()
    with ZipFile(archive, "w", ZIP_STORED) as bundle:
        bundle.writestr("manifest.json", json.dumps({
            "format": SHARED_ARCHIVE_FORMAT,
            "sharedTripArchiveVersion": SHARED_ARCHIVE_VERSION,
            "schemaVersion": shared["schemaVersion"],
        }, separators=(",", ":")))
        bundle.writestr("logbook.json", json.dumps(shared, allow_nan=False, separators=(",", ":")))
        for category, filename in sorted(requested_media):
            item = read_media(category, filename)
            if not item:
                raise SharedTripArchiveError(f"Shared trip media is missing: {category}/{filename}")
            name = f"media/{category}/{filename}"
            if isinstance(item.content, Path):
                bundle.write(item.content, name)
            else:
                bundle.writestr(name, item.content)
            bundle.writestr(f"media/{category}/{filename}.json", json.dumps(item.metadata, allow_nan=False, separators=(",", ":")))
            if item.preview:
                preview_name = str(item.metadata.get("previewFilename") or f"{Path(filename).stem}.jpg")
                bundle.writestr(f"media/{category}/{PREVIEW_DIRNAME}/{preview_name}", item.preview)
    archive.seek(0)
    return archive


def _archive_media_path(name: str) -> tuple[str, str, bool] | None:
    if not name.startswith("media/") or name.endswith("/"):
        return None
    parts = Path(name).parts
    if len(parts) < 3 or parts[0] != "media" or parts[1] not in UPLOAD_CATEGORIES or parts[1] == "queue":
        raise SharedTripArchiveError("Archive contains an invalid media path.")
    if any(part in {"", ".", ".."} for part in parts) or len(parts) > 4:
        raise SharedTripArchiveError("Archive contains an invalid media path.")
    category = parts[1]
    if len(parts) == 4:
        if parts[2] != PREVIEW_DIRNAME or not parts[3]:
            raise SharedTripArchiveError("Archive contains an invalid preview path.")
        return category, parts[3], True
    filename = parts[2]
    if not filename or Path(filename).name != filename:
        raise SharedTripArchiveError("Archive contains an invalid media path.")
    return category, filename, filename.endswith(".json")


def validate_shared_trip_document(payload: object) -> dict:
    if isinstance(payload, dict):
        payload.pop("experiments", None)
        if isinstance(payload.get("trips"), list):
            for trip in payload["trips"]:
                _detach_shared_trip(trip)
    normalized = _checked_logbook(payload)
    if len(normalized.get("trips", [])) != 1:
        raise SharedTripArchiveError("A shared trip archive must contain exactly one trip.")
    return normalized


def read_shared_archive(stream, *, include_media: bool = True, staging_dir: Path | None = None) -> SharedTripArchive:
    try:
        with ZipFile(stream) as bundle:
            names = bundle.namelist()
            if len(names) != len(set(names)):
                raise SharedTripArchiveError("Archive contains duplicate file paths.")
            if sum(entry.file_size for entry in bundle.infolist()) >= 10_000_000_000:
                raise SharedTripArchiveError("The extracted trip must be smaller than 10 GB.")
            if "manifest.json" not in names or "logbook.json" not in names:
                raise SharedTripArchiveError("Shared trip archive is missing its manifest or logbook.")
            if bundle.getinfo("manifest.json").file_size > 64 * 1024 or bundle.getinfo("logbook.json").file_size > 25 * 1024 * 1024:
                raise SharedTripArchiveError("Shared trip archive metadata is too large.")
            manifest = json.loads(bundle.read("manifest.json"))
            if (
                not isinstance(manifest, dict)
                or manifest.get("format") != SHARED_ARCHIVE_FORMAT
                or manifest.get("sharedTripArchiveVersion") != SHARED_ARCHIVE_VERSION
                or manifest.get("schemaVersion") != 2
            ):
                raise SharedTripArchiveError("This is not a supported shared trip archive.")
            normalized = validate_shared_trip_document(json.loads(bundle.read("logbook.json")))

            media_content: dict[tuple[str, str], bytes | Path] = {}
            metadata: dict[tuple[str, str], dict] = {}
            previews: dict[tuple[str, str], bytes] = {}
            for name in names:
                media_path = _archive_media_path(name)
                if not media_path:
                    continue
                category, filename, is_preview = media_path
                if is_preview and Path(name).parts[-2] == PREVIEW_DIRNAME:
                    if include_media:
                        if bundle.getinfo(name).file_size > 16 * 1024 * 1024:
                            raise SharedTripArchiveError("A shared trip media preview is too large.")
                        previews[(category, filename)] = bundle.read(name)
                elif filename.endswith(".json"):
                    if not include_media:
                        continue
                    if bundle.getinfo(name).file_size > 256 * 1024:
                        raise SharedTripArchiveError("Shared trip media metadata is too large.")
                    target = (category, filename.removesuffix(".json"))
                    try:
                        decoded = json.loads(bundle.read(name))
                    except json.JSONDecodeError as error:
                        raise SharedTripArchiveError("Archive contains invalid media metadata.") from error
                    metadata[target] = decoded if isinstance(decoded, dict) else {}
                elif include_media and staging_dir is not None:
                    staged = staging_dir / uuid.uuid4().hex
                    with bundle.open(name) as source, staged.open("xb") as target:
                        shutil.copyfileobj(source, target, 1024 * 1024)
                    media_content[(category, filename)] = staged
                else:
                    media_content[(category, filename)] = bundle.read(name) if include_media else b""

            required_media = referenced_uploads(normalized)
            missing = sorted(required_media - set(media_content))
            if missing:
                category, filename = missing[0]
                raise SharedTripArchiveError(f"Shared trip media is missing: {category}/{filename}")
            if not include_media:
                return SharedTripArchive(normalized, {})
            media: dict[tuple[str, str], ArchiveMedia] = {}
            for key in required_media:
                content = media_content[key]
                category, filename = key
                item_metadata = metadata.get(key, {})
                preview_name = str(item_metadata.get("previewFilename") or "")
                media[key] = ArchiveMedia(
                    category=category,
                    filename=filename,
                    content=content,
                    metadata=item_metadata,
                    preview=previews.get((category, preview_name)),
                )
            return SharedTripArchive(normalized, media)
    except SharedTripArchiveError:
        raise
    except (BadZipFile, OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise SharedTripArchiveError("Could not read the shared trip archive.") from error


def _fish_count(records: list[dict]) -> float:
    total = 0
    for fish in records:
        quantity = fish.get("quantity", "")
        if isinstance(quantity, str) and re.fullmatch(r"\d{1,3}(,\d{3})+", quantity.strip()):
            quantity = quantity.replace(",", "")
        try:
            value = 1 if quantity == "" else float(quantity)
        except (TypeError, ValueError, OverflowError):
            continue
        if math.isfinite(value):
            total += max(0, value)
    return total


def _trip_summary(trip: dict) -> dict:
    return {
        "id": str(trip.get("id") or ""),
        "title": str(trip.get("title") or "Untitled trip"),
        "date": str(trip.get("date") or ""),
        "location": str(trip.get("location") or ""),
        "launch": str(trip.get("launch") or ""),
        "method": str(trip.get("method") or ""),
        "launchTime": str(trip.get("launchTime") or ""),
        "linesPulledTime": str(trip.get("linesPulledTime") or ""),
        "caught": _fish_count(trip.get("catches") or []),
        "lost": _fish_count(trip.get("lostFish") or []),
        "people": [str(person.get("name") or "") for person in trip.get("people", []) if isinstance(person, dict) and person.get("name")],
    }


_MATCH_FIELDS = {
    "lures": ("name", "brand", "model", "type", "color", "weight", "spoonSize", "beadSize", "beadMaterial", "beadFinish"),
    "flashers": ("name", "brand", "model", "type", "color"),
    "reels": ("name", "brand", "model", "style", "size", "gearRatio", "retrieveRate", "maxDrag"),
    "rods": ("name", "brand", "model", "type", "length", "power", "action"),
    "rodReelCombos": ("shortName", "name"),
}


def _entity_key(collection: str, source_id: object) -> str:
    return f"{collection}:{str(source_id or '').strip()}"


def _entity_name(collection: str, record: dict) -> str:
    return str(record.get("name") or record.get("shortName") or record.get("model") or "Unnamed item").strip()


def _entity_exact(collection: str, source: dict, candidate: dict) -> bool:
    if collection in {"people", "locations", "launches"}:
        if normalized_name(source.get("name")) != normalized_name(candidate.get("name")):
            return False
        if collection == "locations":
            source_type = normalized_name(source.get("waterbodyType"))
            candidate_type = normalized_name(candidate.get("waterbodyType"))
            if source_type and candidate_type and source_type != candidate_type:
                return False
        return True
    if collection == "spots":
        return all((
            normalized_name(source.get("name")) == normalized_name(candidate.get("name")),
            normalized_name(source.get("lake")) == normalized_name(candidate.get("lake")),
            source.get("coordinates") == candidate.get("coordinates"),
            source.get("radiusMeters") == candidate.get("radiusMeters"),
            (source.get("boundaryType") or "circle") == (candidate.get("boundaryType") or "circle"),
            (source.get("polygon") or []) == (candidate.get("polygon") or []),
        ))
    if collection == "drifts":
        return all((
            normalized_name(source.get("name")) == normalized_name(candidate.get("name")),
            normalized_name(source.get("waterbody")) == normalized_name(candidate.get("waterbody")),
            (source.get("polygon") or []) == (candidate.get("polygon") or []),
        ))
    if collection == "rodReelCombos":
        source_name = normalized_name(source.get("shortName") or source.get("name"))
        candidate_name = normalized_name(candidate.get("shortName") or candidate.get("name"))
        same_components = (
            str(source.get("rodId") or "") == str(candidate.get("rodId") or "")
            and str(source.get("reelId") or "") == str(candidate.get("reelId") or "")
        )
        return same_components and (
            bool(source.get("rodId") or source.get("reelId"))
            or bool(source_name and source_name == candidate_name)
        )
    fields = _MATCH_FIELDS.get(collection)
    if fields:
        return all(source.get(field) == candidate.get(field) for field in fields)
    return False


def _preferred_exact_match(collection: str, source: dict, matches: list[dict]) -> dict | None:
    if len(matches) == 1:
        return matches[0]
    if collection != "rodReelCombos" or not matches:
        return None

    def combo_name(record: dict) -> str:
        return normalized_name(record.get("name") or record.get("shortName") or record.get("model"))

    source_name = combo_name(source)
    matching_names = [item for item in matches if source_name and combo_name(item) == source_name]
    return matching_names[0] if len(matching_names) == 1 else None


def _distance_meters(first: object, second: object) -> float | None:
    if not isinstance(first, dict) or not isinstance(second, dict):
        return None
    try:
        lat1, lon1 = float(first["latitude"]), float(first["longitude"])
        lat2, lon2 = float(second["latitude"]), float(second["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    if not all(math.isfinite(value) for value in (lat1, lon1, lat2, lon2)):
        return None
    radius = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi, d_lambda = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    value = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return radius * 2 * math.atan2(math.sqrt(value), math.sqrt(max(0, 1 - value)))


def _entity_score(collection: str, source: dict, candidate: dict) -> int:
    if _entity_exact(collection, source, candidate):
        return 100
    source_name = normalized_name(source.get("shortName") or source.get("name") or source.get("model")) if collection == "rodReelCombos" else normalized_name(_entity_name(collection, source))
    candidate_name = normalized_name(candidate.get("shortName") or candidate.get("name") or candidate.get("model")) if collection == "rodReelCombos" else normalized_name(_entity_name(collection, candidate))
    if not source_name or not candidate_name:
        return 0
    ratio = SequenceMatcher(None, source_name, candidate_name).ratio()
    score = int(ratio * 65)
    if collection == "locations":
        source_type = normalized_name(source.get("waterbodyType"))
        candidate_type = normalized_name(candidate.get("waterbodyType"))
        if source_type and candidate_type and source_type != candidate_type:
            return 0
        if source_type and source_type == candidate_type:
            score += 25
    elif collection == "launches":
        distance = _distance_meters(source.get("coordinates"), candidate.get("coordinates"))
        if distance is not None and distance <= 500:
            score += 25
    elif collection == "spots":
        same_lake = normalized_name(source.get("lake")) == normalized_name(candidate.get("lake"))
        if same_lake:
            score += 18
        distance = _distance_meters(source.get("coordinates"), candidate.get("coordinates"))
        if distance is not None and distance <= 500:
            score += 20
        if not same_lake and (distance is None or distance > 100):
            return 0
    elif collection == "drifts":
        same_water = normalized_name(source.get("waterbody")) == normalized_name(candidate.get("waterbody"))
        if same_water:
            score += 20
        if not same_water and ratio < 0.9:
            return 0
    elif collection in _MATCH_FIELDS:
        same_brand = normalized_name(source.get("brand")) == normalized_name(candidate.get("brand"))
        same_model = normalized_name(source.get("model")) == normalized_name(candidate.get("model"))
        if same_brand and same_model and normalized_name(source.get("brand")) and normalized_name(source.get("model")):
            score = max(score, 75)
        if same_brand and normalized_name(source.get("brand")):
            score += 12
        if same_model and normalized_name(source.get("model")):
            score += 20
        for field in ("type", "color", "size"):
            source_value = normalized_name(source.get(field))
            if source_value and source_value == normalized_name(candidate.get(field)):
                score += 5
    return min(score, 99)


def _combo_possible_score(source: dict, candidate: dict) -> int:
    source_name = normalized_name(source.get("shortName") or source.get("name") or source.get("model"))
    candidate_name = normalized_name(candidate.get("shortName") or candidate.get("name") or candidate.get("model"))
    return int(SequenceMatcher(None, source_name, candidate_name).ratio() * 65) if source_name and candidate_name else 0


def _preview_combo_source(source: dict, archive: dict, local: dict, saved: dict) -> dict | None:
    def mapped_component(collection: str, source_id: object) -> str:
        component_id = str(source_id or "").strip()
        if not component_id:
            return ""
        remembered_id = str(saved.get(_entity_key(collection, component_id)) or "")
        remembered = _record_by_id(local.get(collection, []), remembered_id) if remembered_id else None
        if remembered:
            return str(remembered.get("id") or "")
        source_component = _record_by_id(archive.get(collection, []), component_id)
        if not source_component:
            return ""
        exact = [item for item in local.get(collection, []) if _entity_exact(collection, source_component, item)]
        return str(exact[0].get("id") or "") if len(exact) == 1 else ""

    source_rod_id = str(source.get("rodId") or "").strip()
    source_reel_id = str(source.get("reelId") or "").strip()
    rod_id = mapped_component("rods", source_rod_id)
    reel_id = mapped_component("reels", source_reel_id)
    if (source_rod_id and not rod_id) or (source_reel_id and not reel_id):
        return None
    return {**source, "rodId": rod_id, "reelId": reel_id}


def _source_entities(incoming: dict, trip: dict) -> list[tuple[str, dict]]:
    referenced = _referenced_trip_ids(trip, incoming.get("rodReelCombos", []))
    result: list[tuple[str, dict]] = []
    for source in incoming.get("people", []):
        if str(source.get("id") or "") in referenced["people"] and source.get("name"):
            result.append(("people", deepcopy(source)))
    location = _record_by_id(incoming.get("locations", []), trip.get("locationId"))
    if not location:
        location = next((item for item in incoming.get("locations", []) if normalized_name(item.get("name")) == normalized_name(trip.get("location"))), None)
    if location:
        result.append(("locations", deepcopy(location)))
        launch = next((item for item in location.get("launches", []) if str(item.get("id") or "") == str(trip.get("launchId") or "")), None)
        if not launch:
            launch = next((item for item in location.get("launches", []) if normalized_name(item.get("name")) == normalized_name(trip.get("launch"))), None)
        if launch:
            result.append(("launches", deepcopy(launch)))
    for collection in ("spots", "drifts", *_ID_COLLECTIONS):
        result.extend((collection, item) for item in _records_by_ids(incoming.get(collection, []), referenced[collection]))
    return result


def _time_window_overlaps(first: dict, second: dict) -> bool | None:
    first_start = str(first.get("launchTime") or "")
    first_end = str(first.get("linesPulledTime") or "")
    second_start = str(second.get("launchTime") or "")
    second_end = str(second.get("linesPulledTime") or "")
    if not all((first_start, first_end, second_start, second_end)):
        return None

    def minutes(value: str) -> int | None:
        match = re.fullmatch(r"(\d{1,2}):(\d{2})", value)
        if not match:
            return None
        hour, minute = (int(part) for part in match.groups())
        return (hour * 60) + minute if hour < 24 and minute < 60 else None

    first_values = (minutes(first_start), minutes(first_end))
    second_values = (minutes(second_start), minutes(second_end))
    if any(value is None for value in (*first_values, *second_values)):
        return None
    first_begin, first_finish = first_values
    second_begin, second_finish = second_values
    if first_finish < first_begin:
        first_finish += 24 * 60
    if second_finish < second_begin:
        second_finish += 24 * 60
    return max(first_begin, second_begin) <= min(first_finish, second_finish)


def likely_overlaps(incoming_trip: dict, local_logbook: dict) -> list[dict]:
    """Rank intentionally conservative same-day candidates for human reconciliation."""
    candidates: list[tuple[int, dict]] = []
    incoming_location = normalized_name(incoming_trip.get("location"))
    incoming_launch = normalized_name(incoming_trip.get("launch"))
    incoming_people = {normalized_name(person.get("name")) for person in incoming_trip.get("people", []) if isinstance(person, dict)}
    for trip in _checked_logbook(local_logbook).get("trips", []):
        if str(trip.get("date") or "") != str(incoming_trip.get("date") or ""):
            continue
        location_matches = bool(incoming_location and incoming_location == normalized_name(trip.get("location")))
        launch_matches = bool(incoming_launch and incoming_launch == normalized_name(trip.get("launch")))
        if not (location_matches or launch_matches):
            continue
        time_overlap = _time_window_overlaps(incoming_trip, trip)
        if time_overlap is False:
            continue
        score = 4 + (2 if location_matches else 0) + (2 if launch_matches else 0)
        if time_overlap:
            score += 2
        if normalized_name(incoming_trip.get("method")) and normalized_name(incoming_trip.get("method")) == normalized_name(trip.get("method")):
            score += 1
        if normalized_name(incoming_trip.get("title")) and normalized_name(incoming_trip.get("title")) == normalized_name(trip.get("title")):
            score += 1
        local_people = {normalized_name(person.get("name")) for person in trip.get("people", []) if isinstance(person, dict)}
        if incoming_people & local_people:
            score += 1
        candidates.append((score, _trip_summary(trip)))
    return [candidate for _, candidate in sorted(candidates, key=lambda item: (-item[0], item[1]["title"], item[1]["id"]))]


def archive_preview(archive: SharedTripArchive, local_logbook: dict) -> dict:
    trip = archive.logbook["trips"][0]
    local = _checked_logbook(local_logbook)
    saved = local.get("settings", {}).get("sharedTripLinks", {})
    saved = saved if isinstance(saved, dict) else {}
    entities = []
    for collection, source in _source_entities(archive.logbook, trip):
        source_id = str(source.get("id") or "")
        if not source_id:
            continue
        key = _entity_key(collection, source_id)
        targets = local.get(collection, [])
        launch_targets = []
        if collection == "launches":
            launch_targets = [
                (location, launch)
                for location in local.get("locations", [])
                for launch in location.get("launches", [])
                if launch.get("id")
            ]
            targets = [launch for _, launch in launch_targets]
        combo_source = _preview_combo_source(source, archive.logbook, local, saved) if collection == "rodReelCombos" else None
        remembered_id = str(saved.get(key) or "")
        remembered_candidate = _record_by_id(targets, remembered_id) if remembered_id else None
        remembered_is_exact = bool(
            combo_source
            and remembered_candidate
            and _entity_exact(collection, combo_source, remembered_candidate)
        ) if collection == "rodReelCombos" else True
        remembered = remembered_candidate if remembered_is_exact else None
        score_source = combo_source or source
        scored = []
        for candidate in targets:
            if not candidate.get("id"):
                continue
            score = (
                _combo_possible_score(source, candidate)
                if collection == "rodReelCombos" and combo_source is None
                else _entity_score(collection, score_source, candidate)
            )
            scored.append((score, candidate))
        scored.sort(key=lambda pair: (-pair[0], _entity_name(collection, pair[1]).casefold(), str(pair[1].get("id"))))
        candidate_parent = {
            str(launch.get("id") or ""): location
            for location, launch in launch_targets
        }
        candidates = [
            {
                "id": str(candidate.get("id") or ""),
                "name": _entity_name(collection, candidate),
                "match": "Exact match" if score == 100 else "Possible match",
                "score": score,
                **({"parentId": str(candidate_parent[str(candidate.get("id") or "")].get("id") or ""), "parentName": str(candidate_parent[str(candidate.get("id") or "")].get("name") or "")} if collection == "launches" else {}),
            }
            for score, candidate in scored if score >= 45
        ]
        preferred = remembered or _preferred_exact_match(collection, source, [candidate for score, candidate in scored if score == 100])
        preferred_id = str((preferred or {}).get("id") or "")
        if preferred:
            preferred_index = next((index for index, item in enumerate(candidates) if item["id"] == preferred_id), None)
            if preferred_index is not None:
                candidates.insert(0, candidates.pop(preferred_index))
            else:
                preferred_parent = candidate_parent.get(preferred_id)
                candidates.insert(0, {
                    "id": preferred_id,
                    "name": _entity_name(collection, preferred),
                    "match": "Remembered link",
                    "score": _entity_score(collection, score_source, preferred),
                    **({"parentId": str(preferred_parent.get("id") or ""), "parentName": str(preferred_parent.get("name") or "")} if collection == "launches" and preferred_parent else {}),
                })
        candidates = candidates[:6]
        suggested = next((item for item in candidates if item["id"] == preferred_id), None)
        if collection == "launches" and suggested:
            location_source = next((item for kind, item in _source_entities(archive.logbook, trip) if kind == "locations"), None)
            location_choice = str(saved.get(_entity_key("locations", (location_source or {}).get("id"))) or "")
            if not location_choice and location_source:
                exact_locations = [item for item in local.get("locations", []) if _entity_exact("locations", location_source, item)]
                location_choice = str(exact_locations[0].get("id") or "") if len(exact_locations) == 1 else ""
            if not location_choice or str(suggested.get("parentId") or "") != location_choice:
                suggested = None
        entities.append({
            "key": key,
            "collection": collection,
            "sourceId": source_id,
            "name": _entity_name(collection, source),
            "suggestedLocalId": str((suggested or {}).get("id") or ""),
            "suggestedLocalName": _entity_name(collection, suggested) if suggested else "",
            "matchKind": "remembered" if remembered and suggested else "exact" if suggested else "possible" if candidates else "none",
            "candidates": candidates,
        })
    entities.sort(key=lambda item: (item["collection"], item["name"].casefold(), item["sourceId"]))
    return {
        "trip": _trip_summary(trip),
        "entities": entities,
        # Retain the former response field for older callers while clients move to entity review.
        "people": [item for item in entities if item["collection"] == "people"],
        "candidates": likely_overlaps(trip, local),
    }


def _unique_id(existing_ids: set[str], preferred: object) -> str:
    candidate = str(preferred or "").strip()
    if candidate and candidate not in existing_ids:
        existing_ids.add(candidate)
        return candidate
    while True:
        candidate = str(uuid.uuid4())
        if candidate not in existing_ids:
            existing_ids.add(candidate)
            return candidate


def _canonical_record(record: dict) -> str:
    value = {key: item for key, item in record.items() if key != "id"}
    return json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)


def rewrite_media_references(value: object, mapping: dict[tuple[str, str], ArchiveMedia]) -> object:
    if isinstance(value, list):
        return [rewrite_media_references(item, mapping) for item in value]
    if not isinstance(value, dict):
        return value
    rewritten = {key: rewrite_media_references(item, mapping) for key, item in value.items()}
    key = media_key_from_reference(rewritten)
    if not key or key not in mapping:
        return rewritten
    item = mapping[key]
    rewritten["category"] = item.category
    rewritten["filename"] = item.filename
    if item.preview:
        rewritten["previewFilename"] = item.metadata["previewFilename"]
    else:
        rewritten.pop("previewFilename", None)
    rewritten.pop("uri", None)
    rewritten.pop("assetId", None)
    return rewritten


def _unique_spot_name(name: str, used_names: set[str]) -> str:
    base = name or "Imported Spot"
    candidate = base
    suffix = 2
    while normalized_name(candidate) in used_names:
        candidate = f"{base} (Imported {suffix})"
        suffix += 1
    used_names.add(normalized_name(candidate))
    return candidate


def _remove_replacement_trip(local: dict, replacement_trip_id: str, candidates: set[str]) -> list[str]:
    if not replacement_trip_id or replacement_trip_id not in candidates:
        raise SharedTripArchiveError("Choose one of the suggested overlapping trips to replace.")
    replacement = _record_by_id(local["trips"], replacement_trip_id)
    if not replacement:
        raise SharedTripArchiveError("The selected local trip no longer exists.")
    discarded_media = [f"{category}/{filename}" for category, filename in referenced_uploads(replacement)]
    local["trips"] = [item for item in local["trips"] if str(item.get("id") or "") != replacement_trip_id]
    return discarded_media


def _merge_people(local: dict, incoming: dict, trip: dict, person_mappings: dict[str, str]) -> None:
    """Map shared people onto local IDs before rewriting trip records."""
    source_people = {
        str(person.get("id")): deepcopy(person)
        for person in incoming.get("people", [])
        if person.get("id") and person.get("name")
    }
    for person in trip.get("people", []):
        if isinstance(person, dict) and person.get("id") and person.get("name"):
            source_people.setdefault(str(person["id"]), deepcopy(person))

    existing_people = {str(person.get("id")): person for person in local.get("people", []) if person.get("id")}
    used_person_ids = set(existing_people)
    people_map: dict[str, str] = {}
    for source_id, person in source_people.items():
        selected_id = str(person_mappings.get(source_id) or "").strip()
        if selected_id:
            if selected_id not in existing_people:
                raise SharedTripArchiveError("A selected person is no longer available in this logbook.")
            people_map[source_id] = selected_id
            continue
        destination_id = _unique_id(used_person_ids, source_id)
        people_map[source_id] = destination_id
        local["people"].append({"id": destination_id, "name": str(person.get("name") or "").strip()})

    for person in trip.get("people", []):
        if isinstance(person, dict) and str(person.get("id") or "") in people_map:
            person["id"] = people_map[str(person["id"])]
            if person["id"] in existing_people:
                person["name"] = existing_people[person["id"]]["name"]
    for record_group in ("catches", "lostFish", "gearUsed"):
        for record in trip.get(record_group, []):
            source_person_id = str(record.get("personId") or "")
            if source_person_id in people_map:
                record["personId"] = people_map[source_person_id]


def _merge_source_location(local: dict, incoming: dict, trip: dict) -> None:
    """Reuse or add the shared location and its referenced launch."""
    source_locations = incoming.get("locations", [])
    source_location = _record_by_id(source_locations, trip.get("locationId"))
    if not source_location:
        source_location = next(
            (
                item for item in source_locations
                if normalized_name(item.get("name")) == normalized_name(trip.get("location"))
            ),
            None,
        )
    if not source_location:
        return

    existing_location = next(
        (
            item for item in local["locations"]
            if normalized_name(item.get("name")) == normalized_name(source_location.get("name"))
        ),
        None,
    )
    if not existing_location:
        location_ids = {str(item.get("id") or "") for item in local["locations"]}
        existing_location = deepcopy(source_location)
        existing_location["id"] = _unique_id(location_ids, source_location.get("id"))
        launch_ids: set[str] = set()
        for launch in existing_location.get("launches", []):
            launch["id"] = _unique_id(launch_ids, launch.get("id"))
        local["locations"].append(existing_location)

    trip["locationId"] = str(existing_location.get("id") or "")
    trip["location"] = str(existing_location.get("name") or trip.get("location") or "")
    source_launch = next(
        (
            item for item in source_location.get("launches", [])
            if str(item.get("id") or "") == str(trip.get("launchId") or "")
        ),
        None,
    )
    if not source_launch:
        source_launch = next(
            (
                item for item in source_location.get("launches", [])
                if normalized_name(item.get("name")) == normalized_name(trip.get("launch"))
            ),
            None,
        )
    if not source_launch:
        return

    existing_launch = next(
        (
            item for item in existing_location.get("launches", [])
            if normalized_name(item.get("name")) == normalized_name(source_launch.get("name"))
        ),
        None,
    )
    if not existing_launch:
        existing_launch = deepcopy(source_launch)
        existing_launch["id"] = _unique_id(
            {str(item.get("id") or "") for item in existing_location.get("launches", [])},
            source_launch.get("id"),
        )
        existing_location.setdefault("launches", []).append(existing_launch)
    trip["launchId"] = str(existing_launch.get("id") or "")
    trip["launch"] = str(existing_launch.get("name") or trip.get("launch") or "")


def _merge_referenced_spots(local: dict, incoming: dict, trip: dict) -> dict[str, set[str]]:
    """Reuse matching spots and rewrite the trip's spot references."""
    referenced = _referenced_trip_ids(trip, incoming.get("rodReelCombos", []))
    spot_map: dict[str, str] = {}
    used_spot_ids = {str(item.get("id") or "") for item in local["spots"]}
    used_spot_names = {normalized_name(item.get("name")) for item in local["spots"]}
    for source_spot in _records_by_ids(incoming.get("spots", []), referenced["spots"]):
        source_id = str(source_spot.get("id") or "")
        existing_spot = next(
            (
                item for item in local["spots"]
                if normalized_name(item.get("name")) == normalized_name(source_spot.get("name"))
                and normalized_name(item.get("lake")) == normalized_name(source_spot.get("lake"))
                and item.get("coordinates") == source_spot.get("coordinates")
                and item.get("radiusMeters") == source_spot.get("radiusMeters")
                and (item.get("boundaryType") or "circle") == (source_spot.get("boundaryType") or "circle")
                and (item.get("polygon") or []) == (source_spot.get("polygon") or [])
            ),
            None,
        )
        if existing_spot:
            spot_map[source_id] = str(existing_spot.get("id") or "")
            continue
        source_spot["id"] = _unique_id(used_spot_ids, source_id)
        source_spot["name"] = _unique_spot_name(str(source_spot.get("name") or ""), used_spot_names)
        spot_map[source_id] = source_spot["id"]
        local["spots"].append(source_spot)

    for record_group in ("catches", "lostFish"):
        for record in trip.get(record_group, []):
            source_spot_id = str(record.get("spotId") or "")
            if source_spot_id in spot_map:
                record["spotId"] = spot_map[source_spot_id]
    return referenced


def _merge_referenced_drifts(local: dict, incoming: dict, trip: dict, referenced: dict[str, set[str]]) -> None:
    drift_map: dict[str, str] = {}
    used_ids = {str(item.get("id") or "") for item in local["drifts"]}
    used_names = {normalized_name(item.get("name")) for item in local["drifts"]}
    for source in _records_by_ids(incoming.get("drifts", []), referenced["drifts"]):
        source_id = str(source.get("id") or "")
        existing = next((item for item in local["drifts"]
                         if normalized_name(item.get("name")) == normalized_name(source.get("name"))
                         and normalized_name(item.get("waterbody")) == normalized_name(source.get("waterbody"))
                         and item.get("polygon") == source.get("polygon")), None)
        if existing:
            drift_map[source_id] = str(existing["id"])
            continue
        source["id"] = _unique_id(used_ids, source_id)
        source["name"] = _unique_spot_name(str(source.get("name") or "Imported Drift"), used_names)
        drift_map[source_id] = source["id"]
        local["drifts"].append(source)
    for group in ("catches", "lostFish"):
        for fish in trip.get(group, []):
            if fish.get("driftId") in drift_map:
                fish["driftId"] = drift_map[fish["driftId"]]


def _merge_referenced_gear(local: dict, incoming: dict, trip: dict, referenced: dict[str, set[str]]) -> dict[str, list[dict]]:
    """Copy only referenced gear, reusing exact matches and remapping collisions."""
    id_maps: dict[str, dict[str, str]] = {key: {} for key in _ID_COLLECTIONS}
    imported_gear_ids: dict[str, set[str]] = {key: set() for key in _ID_COLLECTIONS}
    used_ids = {key: {str(item.get("id") or "") for item in local[key]} for key in _ID_COLLECTIONS}

    for collection in ("lures", "flashers", "reels", "rods"):
        for source in incoming.get(collection, []):
            source_id = str(source.get("id") or "")
            if source_id not in referenced[collection]:
                continue
            existing = _record_by_id(local[collection], source_id)
            if existing and _canonical_record(existing) == _canonical_record(source):
                id_maps[collection][source_id] = source_id
                continue
            copied = deepcopy(source)
            copied["id"] = _unique_id(used_ids[collection], source_id)
            id_maps[collection][source_id] = copied["id"]
            local[collection].append(copied)
            imported_gear_ids[collection].add(copied["id"])

    for source in incoming.get("rodReelCombos", []):
        source_id = str(source.get("id") or "")
        if source_id not in referenced["rodReelCombos"]:
            continue
        copied = deepcopy(source)
        if str(copied.get("rodId") or "") in id_maps["rods"]:
            copied["rodId"] = id_maps["rods"][str(copied["rodId"])]
        if str(copied.get("reelId") or "") in id_maps["reels"]:
            copied["reelId"] = id_maps["reels"][str(copied["reelId"])]
        existing = _record_by_id(local["rodReelCombos"], source_id)
        if existing and _canonical_record(existing) == _canonical_record(copied):
            id_maps["rodReelCombos"][source_id] = source_id
            continue
        copied["id"] = _unique_id(used_ids["rodReelCombos"], source_id)
        id_maps["rodReelCombos"][source_id] = copied["id"]
        local["rodReelCombos"].append(copied)
        imported_gear_ids["rodReelCombos"].add(copied["id"])

    for setup in trip.get("gearUsed", []):
        for collection, field in _SETUP_GEAR:
            source_id = str(setup.get(field) or "")
            if source_id in id_maps[collection]:
                setup[field] = id_maps[collection][source_id]
    for record_group in ("catches", "lostFish"):
        for record in trip.get(record_group, []):
            for collection, field in _FISH_GEAR:
                source_id = str(record.get(field) or "")
                if source_id in id_maps[collection]:
                    record[field] = id_maps[collection][source_id]

    return {
        collection: [
            item for item in local[collection]
            if str(item.get("id") or "") in imported_gear_ids[collection]
        ]
        for collection in _GEAR_COLLECTIONS
    }


def _rewrite_imported_media(
    archive: SharedTripArchive,
    local: dict,
    trip: dict,
    imported_gear: dict[str, list[dict]],
) -> tuple[dict, dict[tuple[str, str], ArchiveMedia]]:
    """Give imported media fresh names and update every copied reference."""
    required_source_media = referenced_uploads([trip, *imported_gear.values()])
    media_map: dict[tuple[str, str], ArchiveMedia] = {}
    rewritten_media: dict[tuple[str, str], ArchiveMedia] = {}
    imported_gear_ids = {
        collection: {str(item.get("id") or "") for item in items}
        for collection, items in imported_gear.items()
    }
    for key in required_source_media:
        item = archive.media.get(key)
        if not item:
            category, filename = key
            raise SharedTripArchiveError(f"Shared trip media is missing: {category}/{filename}")
        category, filename = key
        extension = Path(filename).suffix.lower()
        replacement = f"{uuid.uuid4().hex}{extension or '.bin'}"
        metadata = deepcopy(item.metadata)
        preview = item.preview
        if extension in ALLOWED_IMAGE_EXTENSIONS and (isinstance(item.content, bytes) or item.content.stat().st_size <= 85_000_000):
            content = item.content.read_bytes() if isinstance(item.content, Path) else item.content
            preview = shared_image_preview(content, filename, preview)
        if preview:
            metadata["previewFilename"] = f"{Path(replacement).stem}.jpg"
        else:
            metadata.pop("previewFilename", None)
        imported = ArchiveMedia(category, replacement, item.content, metadata, preview)
        media_map[key] = imported
        rewritten_media[(category, replacement)] = imported

    for collection in _GEAR_COLLECTIONS:
        local[collection] = [
            rewrite_media_references(item, media_map)
            if str(item.get("id") or "") in imported_gear_ids[collection]
            else item
            for item in local[collection]
        ]
    return rewrite_media_references(trip, media_map), rewritten_media


def merge_shared_archive(
    archive: SharedTripArchive,
    local_logbook: dict,
    entity_mappings: dict[str, str],
    action: str,
    replacement_trip_id: str = "",
) -> tuple[dict, list[str], str]:
    """Merge a reviewed shared archive; return state, stale-media keys, and trip ID."""
    if action not in {"add", "replace", "keep-local"}:
        raise SharedTripArchiveError("Choose how to handle the possible duplicate trip.")
    if action == "keep-local":
        return _checked_logbook(local_logbook), [], ""

    local = _checked_logbook(local_logbook)
    incoming = deepcopy(archive.logbook)
    convert_incoming_measurements(incoming, local["settings"].get("units", {}))
    trip = deepcopy(incoming["trips"][0])
    _detach_shared_trip(trip)
    source_trip_id = str(trip.get("id") or "")
    candidates = {item["id"] for item in likely_overlaps(trip, local)}
    discarded_media = (
        _remove_replacement_trip(local, replacement_trip_id, candidates)
        if action == "replace"
        else []
    )

    if not isinstance(entity_mappings, dict):
        raise SharedTripArchiveError("Review the shared item matches before importing.")
    all_entities = _source_entities(incoming, trip)
    mapping = {str(key): str(value or "").strip() for key, value in entity_mappings.items()}
    remembered = local["settings"].get("sharedTripLinks")
    if not isinstance(remembered, dict):
        remembered = {}
        local["settings"]["sharedTripLinks"] = remembered

    def resolve(collection: str, source: dict, destination: list[dict], *, parent_id: str = "", keep_children: bool = True) -> dict:
        source_id = str(source.get("id") or "")
        key = _entity_key(collection, source_id)
        explicit = key in mapping
        selected_id = mapping.get(key, "")
        if collection == "people" and not explicit and source_id in mapping:
            explicit = True
            selected_id = mapping[source_id]
        if not explicit:
            remembered_id = str(remembered.get(key) or "")
            remembered_target = _record_by_id(destination, remembered_id) if remembered_id else None
            if remembered_target and (collection != "rodReelCombos" or _entity_exact(collection, source, remembered_target)):
                selected_id = remembered_id
            else:
                exact = [candidate for candidate in destination if _entity_exact(collection, source, candidate)]
                preferred = _preferred_exact_match(collection, source, exact)
                selected_id = str((preferred or {}).get("id") or "")
        target = _record_by_id(destination, selected_id) if selected_id else None
        if selected_id and not target:
            raise SharedTripArchiveError(f"The selected {collection} item is no longer available in this logbook.")
        if collection == "launches" and target and str(target.get("_parentId") or parent_id) != parent_id:
            raise SharedTripArchiveError("Choose a launch in the selected waterbody.")
        if target:
            remembered[key] = str(target.get("id") or "")
            return target

        copied = deepcopy(source)
        if not keep_children and collection == "locations":
            copied["launches"] = []
        used_ids = {str(item.get("id") or "") for item in destination}
        copied["id"] = _unique_id(used_ids, source_id)
        if collection in {"spots", "drifts"}:
            used_names = {normalized_name(item.get("name")) for item in destination}
            copied["name"] = _unique_spot_name(str(copied.get("name") or f"Imported {collection[:-1].title()}"), used_names)
        if collection == "launches":
            copied["_parentId"] = parent_id
        destination.append(copied)
        remembered[key] = str(copied["id"])
        return copied

    people_map: dict[str, str] = {}
    for collection, source in all_entities:
        if collection != "people":
            continue
        target = resolve("people", source, local["people"])
        people_map[str(source["id"])] = str(target["id"])
    for person in trip.get("people", []):
        if isinstance(person, dict) and str(person.get("id") or "") in people_map:
            person["id"] = people_map[str(person["id"])]
            person["name"] = str(_record_by_id(local["people"], person["id"]).get("name") or person.get("name"))
    for group in ("catches", "lostFish", "gearUsed"):
        for record in trip.get(group, []):
            source_person_id = str(record.get("personId") or "")
            if source_person_id in people_map:
                record["personId"] = people_map[source_person_id]

    destination_waterbody = str(trip.get("location") or "")
    source_location = next((item for collection, item in all_entities if collection == "locations"), None)
    if source_location:
        location_target = resolve("locations", source_location, local["locations"], keep_children=False)
        trip["locationId"] = str(location_target["id"])
        trip["location"] = str(location_target.get("name") or trip.get("location") or "")
        destination_waterbody = str(location_target.get("name") or trip.get("location") or "")
        source_launch = next((item for collection, item in all_entities if collection == "launches"), None)
        if source_launch:
            launch_key = _entity_key("launches", source_launch.get("id"))
            raw_launch_choice = mapping.get(launch_key, "")
            local_launches = location_target.setdefault("launches", [])
            if raw_launch_choice and not _record_by_id(local_launches, raw_launch_choice):
                raise SharedTripArchiveError("Choose a launch in the selected waterbody.")
            launch_target = resolve("launches", source_launch, local_launches, parent_id=str(location_target["id"]))
            launch_target.pop("_parentId", None)
            trip["launchId"] = str(launch_target["id"])
            trip["launch"] = str(launch_target.get("name") or trip.get("launch") or "")

    id_maps: dict[str, dict[str, str]] = {collection: {} for collection in (*_ID_COLLECTIONS, "spots", "drifts")}
    for collection in ("spots", "drifts"):
        destination = local[collection]
        for entity_collection, source in all_entities:
            if entity_collection != collection:
                continue
            match_source = deepcopy(source)
            if collection == "spots" and destination_waterbody:
                match_source["lake"] = destination_waterbody
            elif collection == "drifts" and destination_waterbody:
                match_source["waterbody"] = destination_waterbody
            target = resolve(collection, match_source, destination)
            id_maps[collection][str(source["id"])] = str(target["id"])
    for group in ("catches", "lostFish"):
        for fish in trip.get(group, []):
            for collection in ("spots", "drifts"):
                source_id = str(fish.get("spotId" if collection == "spots" else "driftId") or "")
                field = "spotId" if collection == "spots" else "driftId"
                if source_id in id_maps[collection]:
                    fish[field] = id_maps[collection][source_id]

    imported_gear: dict[str, list[dict]] = {collection: [] for collection in _GEAR_COLLECTIONS}
    for collection in ("lures", "flashers", "reels", "rods"):
        for entity_collection, source in all_entities:
            if entity_collection != collection:
                continue
            before = {str(item.get("id") or "") for item in local[collection]}
            target = resolve(collection, source, local[collection])
            id_maps[collection][str(source["id"])] = str(target["id"])
            if str(target["id"]) not in before:
                imported_gear[collection].append(target)

    for entity_collection, source in all_entities:
        if entity_collection != "rodReelCombos":
            continue
        source = deepcopy(source)
        for collection, field in (("rods", "rodId"), ("reels", "reelId")):
            source_id = str(source.get(field) or "")
            if source_id in id_maps[collection]:
                source[field] = id_maps[collection][source_id]
        before = {str(item.get("id") or "") for item in local["rodReelCombos"]}
        target = resolve("rodReelCombos", source, local["rodReelCombos"])
        id_maps["rodReelCombos"][str(source["id"])] = str(target["id"])
        if str(target["id"]) not in before:
            imported_gear["rodReelCombos"].append(target)

    for setup in trip.get("gearUsed", []):
        for collection, field in _SETUP_GEAR:
            source_id = str(setup.get(field) or "")
            if source_id in id_maps[collection]:
                setup[field] = id_maps[collection][source_id]
    for group in ("catches", "lostFish"):
        for record in trip.get(group, []):
            for collection, field in _FISH_GEAR:
                source_id = str(record.get(field) or "")
                if source_id in id_maps[collection]:
                    record[field] = id_maps[collection][source_id]

    trip, rewritten_media = _rewrite_imported_media(archive, local, trip, imported_gear)

    trip["id"] = replacement_trip_id if action == "replace" else _unique_id({str(item.get("id") or "") for item in local["trips"]}, source_trip_id)
    trip["expeditionId"] = ""
    local["trips"].append(trip)
    valid, error = validate_logbook(local)
    if not valid:
        raise SharedTripArchiveError(error or "Shared trip could not be merged.")
    # The caller needs the transformed media to copy it after the merge is validated.
    archive.media = rewritten_media
    return local, discarded_media, str(trip["id"])
