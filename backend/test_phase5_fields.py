from copy import deepcopy
from datetime import datetime, timedelta, timezone

import pytest

from app.phase5_fields import ENUMS, validate_phase5_fields


@pytest.mark.parametrize(("kind", "key", "good", "bad"), [
    ("weatherLogs", "humidity", [0, 100, "65"], [-1, 101, "NaN", True, [], " "]),
    ("weatherLogs", "windSpeedKmh", [0, 200], [-1, 201, float("inf")]),
    ("weatherLogs", "rainfall", [0, 500], [-1, 501]),
    ("weatherLogs", "visibility", [0, 10], [-1, "bad"]),
    ("meterReadings", "powerFactor", [0, 1], [-0.01, 1.01]),
    ("preCommTests", "humidityPct", [0, 100], [-1, 101]),
    ("loadReadings", "powerFactor", [0, 1], [-1, 2]),
    ("efficiencyCalcs", "mva", [0.01, 100], [0, -1]),
    ("efficiencyCalcs", "powerFactor", [0.01, 1], [0, -1, 1.01]),
    ("efficiencyCalcs", "noLoadW", [0, 10], [-1]),
    ("vacuumLogs", "vacuumLeakRate", [0, 150], [-1, "Infinity"]),
])
def test_numeric_bounds(kind, key, good, bad):
    for value in good + [None, ""]:
        assert validate_phase5_fields(kind, {key: value}) == {}
    for value in bad:
        assert key in validate_phase5_fields(kind, {key: value})


@pytest.mark.parametrize("psi", [2, 4.5, 7, "4.5", None])
def test_dispatch_enroute_pressure_accepts_boundaries_and_optional_values(psi):
    reading = {"pressurePsi": psi}
    if psi is not None:
        reading["pressureKpa"] = float(psi) * 6.894757293
    assert validate_phase5_fields("factoryDispatchData", {"enrouteReadings": [reading]}) == {}


@pytest.mark.parametrize("psi", [1, 1.99, 7.01, 8, -2, 4.55, "NaN", "Infinity", True, "bad"])
def test_dispatch_enroute_pressure_rejects_invalid_values(psi):
    errors = validate_phase5_fields("factoryDispatchData", {"enrouteReadings": [
        {"pressurePsi": 4.5}, {"pressurePsi": psi},
    ]})
    assert "enrouteReadings.1.pressurePsi" in errors


def test_dispatch_enroute_pressure_validates_legacy_units_and_structure():
    def validate(readings):
        return validate_phase5_fields("factoryDispatchData", {"enrouteReadings": readings})

    assert validate([{"pressureKpa": 2 * 6.894757293}, {"pressureKpa": 7 * 6.894757293}]) == {}
    assert "enrouteReadings.0.pressureKpa" in validate([{"pressureKpa": 1 * 6.894757293}])
    assert "enrouteReadings.0" in validate([{"pressurePsi": 4, "pressureKpa": 40}])
    assert "enrouteReadings" in validate({})
    assert "enrouteReadings.0" in validate([None])


@pytest.mark.parametrize(("kind", "key", "valid"), [
    ("weatherLogs", "conditions", "CLEAR"),
    ("weatherLogs", "windDirection", "NE"),
    ("meterReadings", "readingType", "PERIODIC"),
    ("loadReadings", "periodType", "HOURLY"),
    ("preCommTests", "overallResult", "MARGINAL"),
    ("preCommTests", "testType", "SFRA"),
    ("vacuumLogs", "processType", "VACUUM_INITIAL"),
    ("hotWorkPermits", "workType", "WELDING"),
])
def test_browser_enums(kind, key, valid):
    assert validate_phase5_fields(kind, {key: valid}) == {}
    assert key in validate_phase5_fields(kind, {key: "UNKNOWN"})
    assert key in validate_phase5_fields(kind, {key: []})


def test_actual_dates_and_timestamps():
    future = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()
    assert validate_phase5_fields("preCommTests", {"testDate": "2024-02-29"}) == {}
    for value in ("2023-02-29", "1949-12-31", future, "2024-01-01T12:00"):
        assert "testDate" in validate_phase5_fields("preCommTests", {"testDate": value})
    assert validate_phase5_fields("weatherLogs", {"recordedAt": "2024-01-01T12:00:00Z"}) == {}
    for value in ("invalid", "2024-02-30T12:00", future + "T12:00"):
        assert "recordedAt" in validate_phase5_fields("weatherLogs", {"recordedAt": value})


def test_intervals_and_offsets():
    assert validate_phase5_fields("vacuumLogs", {
        "startTime": "2024-01-01T10:00:00+05:30",
        "endTime": "2024-01-01T06:00:00Z",
        "oneMillibarAchievedAt": "2024-01-01T05:00:00Z",
    }) == {}
    assert set(validate_phase5_fields("vacuumLogs", {
        "startTime": "2024-01-01T10:00",
        "endTime": "2024-01-01T09:00",
        "oneMillibarAchievedAt": "2024-01-02T10:00",
    })) == {"endTime", "oneMillibarAchievedAt"}
    assert "validTo" in validate_phase5_fields("hotWorkPermits", {
        "validFrom": "2024-01-01T10:00Z", "validTo": "2024-01-01T10:00Z",
    })
    assert "validFrom" in validate_phase5_fields("hotWorkPermits", {"validFrom": "bad"})


def test_partial_unknown_and_unrelated_fields_are_preserved():
    payload = {"humidity": None, "notes": "  ", "extra": {"x": 1}}
    original = deepcopy(payload)
    assert validate_phase5_fields("weatherLogs", payload) == {}
    assert payload == original
    assert validate_phase5_fields("unknown", {"humidity": -1}) == {}
    assert validate_phase5_fields("documents", {"powerFactor": 99}) == {}


def test_efficiency_losses_cannot_both_be_zero():
    assert "loadLossW" in validate_phase5_fields("efficiencyCalcs", {"noLoadW": 0, "loadLossW": 0})
    assert validate_phase5_fields("efficiencyCalcs", {"noLoadW": 0, "loadLossW": 1}) == {}


def test_procurement_quantity_must_be_positive_when_supplied():
    assert validate_phase5_fields("procurementOrders", {"qty": None}) == {}
    assert validate_phase5_fields("procurementOrders", {"qty": 2}) == {}
    for value in (0, -1, "NaN", "Infinity"):
        assert "qty" in validate_phase5_fields("procurementOrders", {"qty": value})


def test_every_mapped_dropdown_option():
    for kind, fields in ENUMS.items():
        for key, options in fields.items():
            for value in options:
                assert validate_phase5_fields(kind, {key: value}) == {}, (kind, key, value)
            assert key in validate_phase5_fields(kind, {key: "__invalid__"})
