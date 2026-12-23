"""Structured MCP reports over the canonical Fishing Logbook document."""

from __future__ import annotations

from collections import defaultdict
from datetime import date
import math
import re
from typing import Any


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _number(value: object) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    match = re.match(r"^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))", str(value))
    try:
        number = float(match.group(1)) if match else None
    except ValueError:
        return None
    return number if number is not None and math.isfinite(number) else None


def _quantity(record: dict) -> float:
    value = record.get("quantity", 1)
    if value == "":
        return 1
    if isinstance(value, str):
        if re.fullmatch(r"\d{1,3}(,\d{3})+", value.strip()):
            value = value.replace(",", "")
        try:
            value = float(value)
        except ValueError:
            return 0
    if type(value) in (int, float) and math.isfinite(value):
        return max(0, float(value))
    return 0


def _measurement(raw: object, field: str, units: dict[str, str]) -> float | None:
    if raw is None or raw == "":
        return None
    match = re.match(r"^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*°?\s*([a-z/]+)?\s*$", str(raw), re.I)
    if not match:
        return None
    number = float(match.group(1))
    suffix = (match.group(2) or "").casefold()
    target = units.get(field, {"fishLength": "in", "fishWeight": "lb", "depth": "ft", "waterTemperature": "F", "speed": "mph"}.get(field, ""))
    aliases = {"feet": "ft", "foot": "ft", "inches": "in", "inch": "in", "lbs": "lb", "pounds": "lb", "kg": "kg", "knots": "kn", "knot": "kn", "kts": "kn", "km/h": "kph", "kmh": "kph", "c": "C", "f": "F"}
    source = aliases.get(suffix, suffix) if suffix else target
    if field == "fishLength":
        inches = {"in": 1, "cm": 1 / 2.54, "mm": 1 / 25.4, "m": 100 / 2.54, "ft": 12}
        if source not in inches or target not in inches:
            return None
        number = number * inches[source] / inches[target]
    elif field == "fishWeight":
        if source not in {"lb", "kg"} or target not in {"lb", "kg"}:
            return None
        number = number * (2.2046226218 if source == "kg" else 1) / (2.2046226218 if target == "kg" else 1)
    elif field == "depth":
        feet = {"ft": 1, "m": 3.280839895, "fm": 6}
        if source not in feet or target not in feet:
            return None
        number = number * feet[source] / feet[target]
    elif field == "waterTemperature":
        if source not in {"F", "C"} or target not in {"F", "C"}:
            return None
        number = (number * 9 / 5 + 32) if source == "C" and target == "F" else (number - 32) * 5 / 9 if source == "F" and target == "C" else number
    elif field == "speed":
        mph = {"mph": 1, "kph": 0.6213711922, "kn": 1.150779448}
        if source not in mph or target not in mph:
            return None
        number = number * mph[source] / mph[target]
    return number if number >= 0 or field == "waterTemperature" else None


def _clock(value: object) -> int | None:
    match = re.search(r"(?:^|T)(\d{1,2}):(\d{2})(?:$|:|\s|Z|[+-])", _text(value))
    if not match:
        return None
    hour, minute = int(match.group(1)), int(match.group(2))
    return hour * 60 + minute if hour < 24 and minute < 60 else None


def _hours(trip: dict) -> float | None:
    start = _clock(trip.get("launchTime") or trip.get("linesSetTime"))
    end = _clock(trip.get("linesPulledTime"))
    if start is not None and end is not None:
        minutes = end - start
        if minutes <= 0:
            minutes += 1440
        return max(0, minutes / 60 - max(0, _number(trip.get("idleHours")) or 0))
    hours = _number(trip.get("hours"))
    return max(0, hours) if hours is not None else None


def _complete(trip: dict) -> bool:
    if trip.get("isDraft") is True or trip.get("liveStatus") in {"active", "paused"}:
        return False
    events = trip.get("liveEvents")
    return trip.get("liveStatus") == "completed" or bool(trip.get("linesPulledTime")) or not any(
        isinstance(event, dict) and event.get("kind") == "trip-started" for event in (events if isinstance(events, list) else [])
    ) or any(isinstance(event, dict) and event.get("kind") == "trip-ended" for event in (events if isinstance(events, list) else []))


def _waterbody(trip: dict, locations: dict[str, dict]) -> str:
    return _text(trip.get("location")) or _text(locations.get(_text(trip.get("locationId")), {}).get("name"))


def _launch(trip: dict, locations: dict[str, dict]) -> str:
    name = _text(trip.get("launch"))
    if name:
        return name
    location = locations.get(_text(trip.get("locationId")), {})
    return next((_text(row.get("name")) for row in location.get("launches", []) if isinstance(row, dict) and row.get("id") == trip.get("launchId")), "")


def _rating(value: object) -> str:
    try:
        index = int(value)
    except (ValueError, TypeError):
        return ""
    return ("", "Bad", "Mediocre", "Good", "Outstanding")[index] if 1 <= index <= 4 else ""


def _front(trip: dict) -> str:
    data = trip.get("weatherData")
    assessment = data.get("frontAssessment") if isinstance(data, dict) else None
    value = assessment.get("value") if isinstance(assessment, dict) else None
    if not value and trip.get("weatherFrontSource") == "automatic":
        value = trip.get("weatherFront")
    return {"pre-front": "Pre-front", "during-front": "During front", "post-front": "Post-front", "no-front": "No front"}.get(value, "Unclassified")


def _new_group(name: str, secondary: str) -> dict[str, Any]:
    return {
        "name": name,
        "secondary": secondary,
        "tripIds": set(),
        "effortKeys": set(),
        "fish": 0.0,
        "lost": 0.0,
        "hours": 0.0,
        "hasHours": False,
        "timedFish": 0.0,
        "timedLost": 0.0,
        "released": 0.0,
        "targetHit": set(),
        "lengths": [],
        "weights": [],
    }


def _credit_effort(row: dict[str, Any], hours: float | None, key: str) -> None:
    if key in row["effortKeys"]:
        return
    row["effortKeys"].add(key)
    if hours is not None:
        row["hasHours"] = True
    if hours:
        row["hours"] += hours


def _line_effort_key(line: dict) -> str:
    target = "cheater" if line.get("setupLineTarget") == "cheater" else "main"
    return f"line:{_text(line.get('id'))}:{target}"


def _line_matches_filters(line: dict, trip: dict, filters: dict[str, Any], lookups: dict[str, dict]) -> bool:
    participants = {
        person.get("id"): _text(person.get("name"))
        for person in trip.get("people", [])
        if isinstance(person, dict)
    }
    person_id = _text(line.get("personId"))
    person_name = participants.get(person_id) or _text(lookups["people"].get(person_id, {}).get("name"))
    lure = lookups["lures"].get(_text(line.get("lureId")), {})
    flasher = lookups["flashers"].get(_text(line.get("flasherId")), {})
    return (
        (not filters.get("person") or person_name.casefold() == filters["person"].casefold())
        and (not filters.get("lure") or _text(lure.get("name")).casefold() == filters["lure"].casefold())
        and (not filters.get("lure_type") or _text(lure.get("type")).casefold() == filters["lure_type"].casefold())
        and (not filters.get("lure_color") or _text(lure.get("color")).casefold() == filters["lure_color"].casefold())
        and (not filters.get("flasher") or _text(flasher.get("name")).casefold() == filters["flasher"].casefold())
    )


def _dimension_values(dimension: str, trip: dict, event: dict | None, line: dict | None, book: dict, locations: dict[str, dict], lookups: dict[str, dict]) -> list[str]:
    record = event or line or {}
    method = _text(trip.get("method")).casefold()
    if dimension == "method": return [_text(trip.get("method"))]
    if dimension == "waterbody": return [_waterbody(trip, locations)]
    if dimension == "launch": return [_launch(trip, locations)]
    if dimension == "expedition": return [_text(lookups["expeditions"].get(_text(trip.get("expeditionId")), {}).get("name"))]
    if dimension == "target_species": return [_text(trip.get("targetSpecies"))]
    if dimension == "species": return [_text(event.get("species")) or "Unidentified"] if event and not event.get("lost") else []
    if dimension == "lost_species": return [_text(event.get("possibleSpecies") or event.get("species")) or "Unidentified"] if event and event.get("lost") else []
    if dimension == "outcome": return ["Lost" if event.get("lost") else "Released" if event.get("released") else "Kept"] if event else []
    if dimension == "lure":
        lure_id = _text(record.get("lureId"))
        if method == "trolling" and line:
            lure_id = _text(line.get("cheaterLureId")) if event and event.get("setupLineTarget") == "cheater" else _text(line.get("lureId"))
        lure = lookups["lures"].get(lure_id, {})
        return [_text(lure.get("name"))]
    if dimension == "lure_type":
        lure_id = _text(line.get("cheaterLureId")) if method == "trolling" and event and event.get("setupLineTarget") == "cheater" and line else _text((line or record).get("lureId"))
        return [_text(lookups["lures"].get(lure_id, {}).get("type"))]
    if dimension == "lure_color":
        lure_id = _text(line.get("cheaterLureId")) if method == "trolling" and event and event.get("setupLineTarget") == "cheater" and line else _text((line or record).get("lureId"))
        return [_text(lookups["lures"].get(lure_id, {}).get("color"))]
    if dimension == "flasher": return [_text(lookups["flashers"].get(_text((line or record).get("flasherId")), {}).get("name"))]
    if dimension == "presentation": return [_text(line.get("presentation")) if line and method == "trolling" else _text(record.get("presentation"))]
    if dimension == "side": return [_text(line.get("side")) if line and method == "trolling" else _text(record.get("side"))]
    if dimension == "rigging": return [_text(record.get("rigging") or line.get("rigging")) if line else _text(record.get("rigging"))]
    if dimension == "water_clarity": return [_text(trip.get("waterClarity"))]
    if dimension == "weather": return [_text(trip.get("weather"))]
    if dimension == "weather_front": return [_front(trip)]
    if dimension == "chop": return [_text(trip.get("waveChop"))]
    if dimension == "month":
        try: return [date.fromisoformat(_text(trip.get("date"))).strftime("%Y-%m")]
        except ValueError: return []
    if dimension == "year":
        try: return [date.fromisoformat(_text(trip.get("date"))).strftime("%Y")]
        except ValueError: return []
    if dimension == "weekday":
        try: return [date.fromisoformat(_text(trip.get("date"))).strftime("%A")]
        except ValueError: return []
    if dimension == "trip_rating": return [_rating(trip.get("tripRating"))]
    if dimension == "spot": return [_text(lookups["spots"].get(_text(record.get("spotId")), {}).get("name"))]
    if dimension == "drift":
        drift = lookups["drifts"].get(_text(record.get("driftId")), {})
        return [" · ".join(value for value in (_text(drift.get("name")), _text(drift.get("waterbody"))) if value)]
    if dimension == "angler":
        person_id = _text(record.get("personId")) or _text(line.get("personId")) if line else _text(record.get("personId"))
        person_name = next((_text(person.get("name")) for person in trip.get("people", []) if isinstance(person, dict) and person.get("id") == person_id), "")
        return [person_name or _text(lookups["people"].get(person_id, {}).get("name"))]
    if dimension == "gps_speed":
        speed = _measurement(record.get("gpsSpeed"), "speed", book.get("settings", {}).get("units", {}))
        return [f"{math.floor(speed * 2) / 2:g}–{math.floor(speed * 2) / 2 + 0.5:g} {book.get('settings', {}).get('units', {}).get('speed', 'mph')}" ] if speed is not None else []
    if dimension == "ball_speed":
        speed = _measurement(record.get("ballSpeed"), "speed", book.get("settings", {}).get("units", {}))
        return [f"{math.floor(speed * 2) / 2:g}–{math.floor(speed * 2) / 2 + 0.5:g} {book.get('settings', {}).get('units', {}).get('speed', 'mph')}" ] if speed is not None else []
    if dimension == "depth_down":
        raw = record.get("cheaterDepth") if record.get("setupLineTarget") == "cheater" else record.get("depthDown") or record.get("estimatedLureDepth") or record.get("estimatedDepth") or record.get("ballDepth")
        value = _measurement(raw, "depth", book.get("settings", {}).get("units", {}))
        return [f"{math.floor(value / 10) * 10:g}–{math.floor(value / 10) * 10 + 10:g} {book.get('settings', {}).get('units', {}).get('depth', 'ft')}" ] if value is not None else []
    if dimension == "water_depth":
        value = _measurement(record.get("fowCaught") or record.get("waterDepth"), "depth", book.get("settings", {}).get("units", {}))
        return [f"{math.floor(value / 10) * 10:g}–{math.floor(value / 10) * 10 + 10:g} {book.get('settings', {}).get('units', {}).get('depth', 'ft')}" ] if value is not None else []
    if dimension == "water_temperature":
        value = _measurement(trip.get("waterTemp"), "waterTemperature", book.get("settings", {}).get("units", {}))
        step = 2 if book.get("settings", {}).get("units", {}).get("waterTemperature", "F") == "C" else 5
        return [f"{math.floor(value / step) * step:g}–{math.floor(value / step) * step + step:g} °{book.get('settings', {}).get('units', {}).get('waterTemperature', 'F')}" ] if value is not None else []
    return []


def _line_hours(line: dict, trip: dict) -> float | None:
    start = _clock(line.get("startTime"))
    end = _clock(line.get("endTime"))
    if start is not None and end is not None:
        minutes = end - start
        if minutes <= 0:
            minutes += 1440
        return minutes / 60
    duration = _number(line.get("durationHours"))
    return max(0, duration) if duration is not None else None


def advanced_stats(book: dict[str, Any], *, filters: dict[str, Any], group_by: str, split_by: str | None, metric: str,
                   limit: int, offset: int, min_trips: int, min_hours: float) -> dict[str, Any]:
    """Compute a compact, source-linked advanced comparison from completed trips."""
    locations = {row.get("id"): row for row in book.get("locations", []) if isinstance(row, dict)}
    lookups = {name: {row.get("id"): row for row in book.get(name, []) if isinstance(row, dict)} for name in ("lures", "flashers", "expeditions", "spots", "drifts", "people")}
    groups: dict[tuple[str, str], dict[str, Any]] = {}
    scoped_trips = []
    for trip in book.get("trips", []):
        day = _text(trip.get("date"))
        if not _complete(trip):
            continue
        if filters.get("start_date") and (not day or day < filters["start_date"]): continue
        if filters.get("end_date") and (not day or day > filters["end_date"]): continue
        if filters.get("method") and _text(trip.get("method")).casefold() != filters["method"].casefold(): continue
        if filters.get("target_species") and _text(trip.get("targetSpecies")).casefold() != filters["target_species"].casefold(): continue
        if filters.get("waterbody") and _waterbody(trip, locations).casefold() != filters["waterbody"].casefold(): continue
        if filters.get("location_id") and trip.get("locationId") != filters["location_id"]: continue
        if filters.get("launch_id") and trip.get("launchId") != filters["launch_id"]: continue
        if filters.get("expedition_id") and trip.get("expeditionId") != filters["expedition_id"]: continue
        if filters.get("water_clarity") and _text(trip.get("waterClarity")).casefold() != filters["water_clarity"].casefold(): continue
        if filters.get("weather") and _text(trip.get("weather")).casefold() != filters["weather"].casefold(): continue
        if filters.get("trip_rating") and _rating(trip.get("tripRating")).casefold() != filters["trip_rating"].casefold(): continue
        scoped_trips.append(trip)

    line_dimensions = {"lure", "lure_type", "lure_color", "flasher", "presentation", "side"}
    fish_dimensions = {"species", "lost_species", "outcome", "spot", "drift", "rigging", "gps_speed", "ball_speed", "depth_down", "water_depth"}
    group_is_line = group_by in line_dimensions
    group_is_fish = group_by in fish_dimensions
    for trip in scoped_trips:
        setups = {line.get("id"): line for line in trip.get("gearUsed", []) if isinstance(line, dict)}
        hours = _hours(trip)
        lines = list(setups.values())
        line_contexts = []
        for line in lines:
            line_contexts.append(line)
            if _text(trip.get("method")).casefold() == "trolling" and line.get("hasCheater") and _text(line.get("cheaterLureId")):
                line_contexts.append({
                    **line, "setupLineTarget": "cheater", "lureId": line.get("cheaterLureId"),
                    "flasherId": "", "presentation": "Cheater",
                })
        report_lines = [line for line in line_contexts if _line_matches_filters(line, trip, filters, lookups)]
        # A trip dimension gets one effort credit per trip. Line reports get a separate timed effort credit per setup.
        if not group_is_line and not group_is_fish and (not split_by or split_by not in line_dimensions | fish_dimensions):
            for name in _dimension_values(group_by, trip, None, None, book, locations, lookups):
                for secondary in _dimension_values(split_by, trip, None, None, book, locations, lookups) if split_by else [""]:
                    key = (name, secondary)
                    row = groups.setdefault(key, _new_group(name, secondary))
                    row["tripIds"].add(trip.get("id"))
                    _credit_effort(row, hours, f"trip:{trip.get('id')}")

        if not group_is_line and not group_is_fish and split_by in line_dimensions:
            for line in report_lines:
                line_hours = _line_hours(line, trip)
                if not line_hours:
                    continue
                for name in _dimension_values(group_by, trip, None, line, book, locations, lookups):
                    for secondary in _dimension_values(split_by, trip, None, line, book, locations, lookups):
                        key = (name, secondary)
                        row = groups.setdefault(key, _new_group(name, secondary))
                        row["tripIds"].add(trip.get("id"))
                        _credit_effort(row, line_hours, _line_effort_key(line))

        for line in report_lines:
            line_hours = _line_hours(line, trip)
            if not line_hours:
                continue
            line_values = _dimension_values(group_by, trip, None, line, book, locations, lookups)
            if group_is_line:
                for name in line_values:
                    for secondary in _dimension_values(split_by, trip, None, line, book, locations, lookups) if split_by else [""]:
                        key = (name, secondary)
                        row = groups.setdefault(key, _new_group(name, secondary))
                        row["tripIds"].add(trip.get("id"))
                        _credit_effort(row, line_hours, _line_effort_key(line))

        participants = {p.get("id"): _text(p.get("name")) for p in trip.get("people", []) if isinstance(p, dict)}
        events = [(fish, False) for fish in trip.get("catches", []) if isinstance(fish, dict)] + [(fish, True) for fish in trip.get("lostFish", []) if isinstance(fish, dict)]
        for fish, lost in events:
            if filters.get("species"):
                fish_species = _text(fish.get("possibleSpecies") or fish.get("species"))
                if fish_species.casefold() != filters["species"].casefold(): continue
            setup = setups.get(_text(fish.get("setupLineId")), {})
            event_line = setup
            if setup and _text(trip.get("method")).casefold() == "trolling" and fish.get("setupLineTarget") == "cheater":
                event_line = {**setup, "setupLineTarget": "cheater", "lureId": setup.get("cheaterLureId"), "flasherId": "", "presentation": "Cheater"}
            elif not setup:
                fish_lure_id = _text(fish.get("lureId"))
                event_line = next((candidate for candidate in line_contexts if fish_lure_id and fish_lure_id in {
                    _text(candidate.get("lureId")), _text(candidate.get("cheaterLureId")),
                }), {})
            event = {**fish, "lost": lost}
            line = event_line if event_line else None
            person_id = _text(fish.get("personId")) or _text(event_line.get("personId"))
            if filters.get("person"):
                angler = participants.get(person_id) or _text(lookups["people"].get(person_id, {}).get("name"))
                if angler.casefold() != filters["person"].casefold(): continue
            if filters.get("lure"):
                lure_id = _text(event_line.get("lureId") or event_line.get("cheaterLureId")) or _text(fish.get("lureId"))
                if _text(lookups["lures"].get(lure_id, {}).get("name")).casefold() != filters["lure"].casefold(): continue
            filter_lure_id = _text(event_line.get("lureId") or event_line.get("cheaterLureId")) or _text(fish.get("lureId"))
            filter_lure = lookups["lures"].get(filter_lure_id, {})
            if filters.get("lure_type") and _text(filter_lure.get("type")).casefold() != filters["lure_type"].casefold(): continue
            if filters.get("lure_color") and _text(filter_lure.get("color")).casefold() != filters["lure_color"].casefold(): continue
            if filters.get("flasher") and _text(lookups["flashers"].get(_text(event_line.get("flasherId") or fish.get("flasherId")), {}).get("name")).casefold() != filters["flasher"].casefold(): continue
            name_values = _dimension_values(group_by, trip, event, line, book, locations, lookups)
            if not name_values:
                continue
            seconds = _dimension_values(split_by, trip, event, line, book, locations, lookups) if split_by else [""]
            quantity = _quantity(fish)
            if quantity <= 0:
                continue
            event_hours = (_line_hours(event_line, trip) or 0) if group_is_line or split_by in line_dimensions else (_hours(trip) or 0)
            for name in name_values:
                for secondary in seconds:
                    key = (name, secondary)
                    row = groups.setdefault(key, _new_group(name, secondary))
                    row["tripIds"].add(trip.get("id"))
                    if group_is_line or split_by in line_dimensions:
                        effort_hours = _line_hours(event_line, trip)
                        effort_key = _line_effort_key(event_line)
                    else:
                        effort_hours = hours
                        effort_key = f"trip:{trip.get('id')}"
                    _credit_effort(row, effort_hours, effort_key)
                    if lost:
                        row["lost"] += quantity
                        if event_hours: row["timedLost"] += quantity
                    else:
                        row["fish"] += quantity
                        if event_hours: row["timedFish"] += quantity
                        if fish.get("released") is True: row["released"] += quantity
                        if _text(fish.get("species")) and _text(fish.get("species")) == _text(trip.get("targetSpecies")):
                            row["targetHit"].add(trip.get("id"))
                        length = _measurement(fish.get("length"), "fishLength", book.get("settings", {}).get("units", {}))
                        weight = _measurement(fish.get("weight"), "fishWeight", book.get("settings", {}).get("units", {}))
                        if length is not None and length > 0: row["lengths"].append(length)
                        if weight is not None and weight > 0: row["weights"].append(weight)

    rows = []
    for row in groups.values():
        trips = len(row["tripIds"])
        if trips < min_trips or row["hours"] < min_hours:
            continue
        strikes = row["fish"] + row["lost"]
        lengths = sorted(row["lengths"])
        weights = sorted(row["weights"])
        median = lambda values: (values[(len(values) - 1) // 2] + values[len(values) // 2]) / 2 if values else None
        average = lambda values: sum(values) / len(values) if values else None
        values = {
            "fish": row["fish"], "lost": row["lost"], "strikes": strikes, "trips": trips,
            "hours": row["hours"] if row["hasHours"] else None,
            "fishPerHour": row["timedFish"] / row["hours"] if row["hours"] else None,
            "strikesPerHour": (row["timedFish"] + row["timedLost"]) / row["hours"] if row["hours"] else None,
            "landingRate": row["fish"] / strikes * 100 if strikes else None,
            "releaseRate": row["released"] / row["fish"] * 100 if row["fish"] else None,
            "targetSuccess": len(row["targetHit"]) / trips * 100 if trips else None,
            "fishPerTrip": row["fish"] / trips if trips else None,
            "timedFish": row["timedFish"], "timedStrikes": row["timedFish"] + row["timedLost"],
            "meanLength": average(lengths), "medianLength": median(lengths),
            "meanWeight": average(weights), "medianWeight": median(weights),
        }
        rows.append({"key": f"{row['name']}\0{row['secondary']}", "name": row["name"], "secondary": row["secondary"], "values": values, "tripIds": sorted(row["tripIds"])})
    rows.sort(key=lambda row: (-(row["values"].get(metric) or 0), row["name"].casefold(), row["secondary"].casefold()))
    # Catch-only reports do not invent trip effort or a trip count in their denominator.
    selected = rows[offset:offset + limit]
    return {
        "groupBy": group_by, "splitBy": split_by, "metric": metric,
        "tripCount": len(scoped_trips), "rows": selected,
        "nextOffset": offset + limit if offset + limit < len(rows) else None,
        "units": {key: book.get("settings", {}).get("units", {}).get(key, value) for key, value in {
            "fishLength": "in", "fishWeight": "lb", "depth": "ft", "waterTemperature": "F", "speed": "mph",
        }.items()},
        "note": "Fish dimensions count recorded landed and lost quantities. Fish/hour uses timed trip hours; lure, flasher, presentation, and side dimensions use timed setup hours. Source trip IDs are included for every row.",
    }
