"""Validate MCP trip input and build an ordinary saved v2 trip."""

from datetime import date
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=250)]
Clock = Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]


class TripInputModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SetupInput(TripInputModel):
    key: Text = Field(description="Unique key in this request. Fish use it to link to this setup.")
    lineLabel: Text | None = None
    personId: Text | None = None
    startTime: Clock | None = None
    endTime: Clock | None = None
    comboId: Text | None = None
    lureId: Text | None = None
    flasherId: Text | None = None
    cheaterLureId: Text | None = None
    presentation: Text | None = None
    side: Text | None = None
    leaderStrengthLb: Text | None = None
    rigging: Text | None = None


class FishInput(TripInputModel):
    personId: Text | None = None
    setupKey: Text | None = None
    setupLineTarget: Literal["main", "cheater"] | None = None
    lureId: Text | None = None
    time: Clock | None = None
    fowCaught: Text | None = None
    depthDown: Text | None = None
    gpsSpeed: Text | None = None
    ballSpeed: Text | None = None


class CatchInput(FishInput):
    species: Text
    released: bool | None = None
    length: Text | None = None
    weight: Text | None = None
    gender: Literal["male", "female", "unknown"] | None = None


class LostFishInput(FishInput):
    possibleSpecies: Text | None = None


class TripInput(TripInputModel):
    date: Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")]
    locationId: Text = Field(description="Saved waterbody ID from list_trip_references.")
    method: Text
    targetSpecies: Text
    title: Text | None = None
    launchId: Text | None = None
    expeditionId: Text | None = None
    launchTime: Clock | None = None
    linesPulledTime: Clock | None = None
    idleHours: Annotated[float, Field(ge=0, allow_inf_nan=False)] | None = None
    waterTemp: Text | None = None
    thermoclineDepth: Text | None = None
    notes: Annotated[str, Field(max_length=10000)] | None = None
    personIds: Annotated[list[Text], Field(max_length=50)] = Field(default_factory=list)
    setups: Annotated[list[SetupInput], Field(max_length=100)] = Field(default_factory=list)
    catches: Annotated[list[CatchInput], Field(max_length=200)] = Field(default_factory=list)
    lostFish: Annotated[list[LostFishInput], Field(max_length=200)] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_trip_date(self):
        date.fromisoformat(self.date)
        return self


def _index(records):
    if not isinstance(records, list):
        return {}
    return {
        item["id"]: item for item in records
        if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]
    }


def _require(index, record_id, field):
    if record_id not in index:
        raise ValueError(f"{field} must reference a saved entry. Use list_trip_references to look up IDs.")
    return index[record_id]


def _choice(options, value, field):
    for option in options:
        if option.strip().casefold() == value.casefold():
            return option.strip()
    raise ValueError(f"{field} must match a saved choice. Use list_trip_references to look up choices.")


def _clock_minutes(clock):
    return int(clock[:2]) * 60 + int(clock[3:])


def _minutes(start, end):
    return (_clock_minutes(end) - _clock_minutes(start)) % 1440


def _setup_rows(request, indices, people):
    setups = {}
    trolling = request.method.casefold() == "trolling"
    for entry in request.setups:
        if entry.key in setups:
            raise ValueError("Setup keys must be unique within the trip.")
        row = entry.model_dump(exclude_none=True, exclude={"key"})
        for field, index in (("lureId", "lures"), ("cheaterLureId", "lures"), ("flasherId", "flashers")):
            if field in row:
                _require(indices[index], row[field], f"setups.{field}")
        if entry.comboId:
            combo = _require(indices["rodReelCombos"], entry.comboId, "setups.comboId")
            row.update({field: combo[field] for field in ("rodId", "reelId") if isinstance(combo.get(field), str)})
        if entry.personId:
            _require(people, entry.personId, "setups.personId")
        if not trolling and (entry.flasherId or entry.presentation or entry.side or entry.cheaterLureId):
            raise ValueError("Setup flasher, presentation, side, and cheater lure are for trolling trips.")
        if entry.cheaterLureId:
            if not entry.presentation or entry.presentation.casefold() != "downrigger":
                raise ValueError("A cheater lure requires a Downrigger presentation.")
            row["hasCheater"] = True
        if entry.startTime and entry.endTime:
            minutes = _minutes(entry.startTime, entry.endTime)
            row["lureMinutes"] = minutes if entry.lureId else 0
            row["flasherMinutes"] = minutes if entry.flasherId else 0
        row["id"] = str(uuid4())
        setups[entry.key] = row
    return setups


def _fish_rows(entries, book, people, setups, lures, *, lost):
    field = "possibleSpecies" if lost else "species"
    rows = []
    for entry in entries:
        row = entry.model_dump(exclude_none=True, exclude={"setupKey"})
        if field in row:
            row[field] = _choice(book["species"], row[field], field)
        if entry.personId:
            _require(people, entry.personId, "Fish personId")
        if entry.lureId:
            _require(lures, entry.lureId, "Fish lureId")
        line = setups.get(entry.setupKey) if entry.setupKey else None
        if entry.setupKey and line is None:
            raise ValueError("Fish setupKey must match a setup key within the trip.")
        if entry.setupLineTarget and line is None:
            raise ValueError("Fish setupLineTarget requires a setupKey.")
        if entry.setupLineTarget == "cheater" and not line.get("hasCheater"):
            raise ValueError("A cheater fish must link to a setup with a cheater lure.")
        if line is not None:
            row["setupLineId"] = line["id"]
        if entry.time is None:
            row["timeUnknown"] = True
        if lost:
            row["released"] = False
        row["id"] = str(uuid4())
        rows.append(row)
    return rows


def build_trip(book, request: TripInput, trip_id: str) -> dict:
    indices = {name: _index(book[name]) for name in ("locations", "people", "expeditions", "lures", "flashers", "rodReelCombos")}
    location = _require(indices["locations"], request.locationId, "locationId")
    method = _choice(book["methods"], request.method, "method")
    species = _choice(book["species"], request.targetSpecies, "targetSpecies")
    people = {person_id: _require(indices["people"], person_id, "personIds") for person_id in request.personIds}
    launch = _require(_index(location.get("launches", [])), request.launchId, "launchId for this waterbody") if request.launchId else None
    if request.expeditionId:
        _require(indices["expeditions"], request.expeditionId, "expeditionId")
    if request.idleHours is not None and not (request.launchTime and request.linesPulledTime):
        raise ValueError("idleHours requires both trip clocks.")
    setups = _setup_rows(request, indices, people)
    excluded = {"personIds", "setups", "catches", "lostFish"}
    trip = request.model_dump(exclude_none=True, exclude=excluded)
    number = 1 + sum(
        str(item.get("method", "")).strip().casefold() == method.casefold()
        and str(item.get("targetSpecies", "")).strip().casefold() == species.casefold()
        for item in book["trips"]
    )
    trip.update(
        id=trip_id, method=method, targetSpecies=species,
        title=request.title or f"{species} {method} Trip #{number}",
        location=location["name"],
        people=[{"id": person_id, "name": person["name"]} for person_id, person in people.items()],
        gearUsed=list(setups.values()),
        catches=_fish_rows(request.catches, book, people, setups, indices["lures"], lost=False),
        lostFish=_fish_rows(request.lostFish, book, people, setups, indices["lures"], lost=True),
    )
    if launch and isinstance(launch.get("name"), str):
        trip["launch"] = launch["name"]
    if request.launchTime and request.linesPulledTime:
        trip["hours"] = max(0, _minutes(request.launchTime, request.linesPulledTime) / 60 - (request.idleHours or 0))
    return trip
