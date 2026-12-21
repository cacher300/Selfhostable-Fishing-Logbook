"""Convert stored measurements on working copies for .trip import and export."""

import math
import re

from .backend_config import DEFAULT_LOGBOOK


_NUMBER = r"[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)"
_MEASUREMENT = re.compile(rf"({_NUMBER})(?:\s*-\s*({_NUMBER}))?(?:\s*([a-zA-Z°]+))?")
_FAMILIES = [
    {"ft": 0.3048, "m": 1, "fm": 1.8288, "cm": 0.01, "mm": 0.001, "in": 0.0254},
    {"kg": 1, "lb": 0.45359237},
    {"kph": 1, "mph": 1.609344, "kn": 1.852},
]
_ALIASES = {
    "foot": "ft", "feet": "ft", "meter": "m", "meters": "m", "metre": "m", "metres": "m",
    "inch": "in", "inches": "in", "centimeters": "cm", "centimetres": "cm", "centimeter": "cm",
    "centimetre": "cm", "pound": "lb", "pounds": "lb", "lbs": "lb", "kilogram": "kg",
    "kilograms": "kg", "c": "C", "f": "F",
    "millimeter": "mm", "millimeters": "mm", "millimetre": "mm", "millimetres": "mm",
}
_FISH_FIELDS = {
    "fishLength": ("length",), "fishWeight": ("weight",), "waterTemperature": ("ballTemp",),
    "speed": ("gpsSpeed", "ballSpeed"),
    "depth": ("waterDepth", "depthDown", "fowCaught", "ballDepth", "cheaterDepth", "lineBehindBoard",
              "estimatedLureDepth", "lineOut", "estimatedDepth"),
}


def _convert(value, source, target):
    match = _MEASUREMENT.fullmatch(str(value).strip())
    if not match:
        return value
    first, second, suffix = match.groups()
    fow = suffix and suffix.upper() == "FOW"
    if suffix and not fow:
        unit = suffix.lstrip("°").lower()
        source = _ALIASES.get(unit, unit)
    family = next((group for group in _FAMILIES if source in group and target in group), None)
    if not family and not {source, target} <= {"C", "F"}:
        return value
    converted = []
    for part in (first, second):
        if part is None:
            continue
        number = float(part.replace(",", "."))
        if family:
            number = number * family[source] / family[target]
        elif source != target:
            number = number * 1.8 + 32 if target == "F" else (number - 32) / 1.8
        if not math.isfinite(number):
            return value
        converted.append(f"{number:.3f}".rstrip("0").rstrip("."))
    result = "-".join(converted)
    if fow:
        return f"{result} {suffix}"
    symbol = f"°{target}" if target in ("C", "F") else target
    return f"{result} {symbol}" if suffix else result


def convert_incoming_measurements(incoming: dict, destination: dict, *, source: dict | None = None) -> None:
    defaults = DEFAULT_LOGBOOK["settings"]["units"]
    old = {**defaults, **(incoming.get("settings", {}).get("units", {}) if source is None else source)}
    new = {**defaults, **destination}
    if old == new:
        return

    def update(record, fields):
        for key, names in fields.items():
            if old[key] != new[key]:
                for name in names:
                    if name in record:
                        record[name] = _convert(record[name], old[key], new[key])

    for trip in incoming.get("trips", []):
        update(trip, {"waterTemperature": ("waterTemp",), "depth": ("thermoclineDepth", "structure"),
                      "waveHeight": ("waveHeight",)})
        for reading in trip.get("probeTemperatureProfile") or []:
            update(reading, {"waterTemperature": ("temperature",)})
        if old["windSpeed"] != new["windSpeed"] and trip.get("wind"):
            trip["wind"] = re.sub(rf"{_NUMBER}\s*(?:kph|mph|kn)\b",
                                  lambda m: _convert(m[0], old["windSpeed"], new["windSpeed"]),
                                  str(trip["wind"]), flags=re.I)
        for key in ("gearUsed", "catches", "lostFish"):
            for record in trip.get(key) or []:
                update(record, _FISH_FIELDS)
    for reel in incoming.get("reels", []):
        update(reel, {"fishWeight": ("maxDrag",)})
        for line in reel.get("lineHistory") or []:
            update(line, {"fishWeight": ("weight",)})
