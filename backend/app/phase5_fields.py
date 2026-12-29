"""Field checks for verified browser keys. Unmapped fields remain untouched.

Catalogue IDs identify the source labels; browser enums come from the named
views. These checks accept partial records and do not decide release status.
"""
from datetime import date, datetime, timedelta, timezone
from math import isclose, isfinite
import re


# weatherlog.js, energymeter.js, loadprofile.js, precommtests.js,
# vacuumprocessing.js. Catalogue ranges are input bounds, not pass criteria.
NUMBERS = {
    "procurementOrders": {"qty": (0, None, True)},  # FVS-1039, when supplied
    "weatherLogs": {
        "humidity": (0, 100, False),       # FVS-0788
        "windSpeedKmh": (0, 200, False),  # FVS-0789
        "rainfall": (0, 500, False),      # FVS-0791
        "visibility": (0, None, False), # browser minimum
    },
    "meterReadings": {"powerFactor": (0, 1, False)},  # FVS-0768
    "preCommTests": {"humidityPct": (0, 100, False)},  # FVS-0430
    "loadReadings": {"powerFactor": (0, 1, False)},  # browser-derived PF
    "efficiencyCalcs": {
        "powerFactor": (0, 1, True),   # browser requires PF > 0
        "mva": (0, None, True),       # browser requires positive rating
        "noLoadW": (0, None, False),
        "loadLossW": (0, None, False),
    },
    "vacuumLogs": {
        "vacuumLeakRate": (0, None, False),
        "holdDurationHrs": (0, None, False),
        "vacuumHoseDiameter": (0, None, False),
    },
}

ENUMS = {
    "weatherLogs": {
        "conditions": frozenset(("CLEAR", "PARTLY_CLOUDY", "OVERCAST", "FOG",
                                 "DRIZZLE", "RAIN", "HEAVY_RAIN", "THUNDERSTORM", "HAZE")),
        "windDirection": frozenset(("N", "NE", "E", "SE", "S", "SW", "W", "NW")),
    },
    "meterReadings": {"readingType": frozenset(("PRE_COMMISSIONING", "POST_COMMISSIONING", "PERIODIC", "FINAL"))},
    "loadReadings": {"periodType": frozenset(("HOURLY", "DAILY", "WEEKLY"))},
    "preCommTests": {
        "overallResult": frozenset(("PASS", "FAIL", "MARGINAL", "PENDING")),
        "testType": frozenset((
            "TAN_DELTA_WINDING", "TAN_DELTA_BUSHING", "IR_PI_WINDING", "IR_CORE_FRAME",
            "WINDING_RESISTANCE", "TURN_RATIO", "MAGNETIZING_CURRENT", "MAGNETIC_BALANCE",
            "SHORT_CIRCUIT_IMP", "VECTOR_GROUP", "CT_TESTING", "SFRA", "BUSHING_PRE_ERECT",
            "PRE_ERECTION_CT_BUSHING", "CT_TEST_FORMAT", "CT_PHASE_INJECTION",
            "BUSHING_CAP_TANDELTA", "CT_FULL_PROCEDURE", "CONDENSER_BUSHING",
            "PRE_ERECT_ACCESSORIES", "OIL_PREFILT_SAMPLING",
        )),
    },
    "hotWorkPermits": {
        "workType": frozenset(("WELDING", "GRINDING", "CUTTING", "BRAZING",
                               "SOLDERING", "OPEN_FLAME", "OTHER")),
    },
    "vacuumLogs": {
        "processType": frozenset(("VACUUM_INITIAL", "VACUUM_FINAL", "OLTC_EQUALIZATION",
                                  "DRY_AIR_FILL", "OIL_FILLING", "OIL_FILTRATION",
                                  "NAS_FILTRATION", "OLTC_OIL_FILT", "OIL_QUALITY_CHECK",
                                  "DRY_AIR_REPRESSURIZE")),
    },
}

ACTUAL_DATES = {"preCommTests": ("testDate",), "meterReadings": ("readingDate",),
                "riskAssessments": ("conductedAt",)}
ACTUAL_TIMESTAMPS = {"weatherLogs": ("recordedAt",), "loadReadings": ("recordedAt",)}
LOCAL_ZONE = timezone(timedelta(hours=5, minutes=30))


def _present(value):
    return value is not None and value != ""


def _validate_dispatch_pressures(payload, errors):
    readings = payload.get("enrouteReadings")
    if readings is None:
        return
    if not isinstance(readings, list):
        errors["enrouteReadings"] = "Enter a list of en-route readings."
        return
    for index, reading in enumerate(readings):
        key = f"enrouteReadings.{index}"
        if not isinstance(reading, dict):
            errors[key] = "Enter a valid en-route reading."
            continue
        pressures = []
        for field, divisor in (("pressurePsi", 1), ("pressureKpa", 6.894757293)):
            value = reading.get(field)
            if not _present(value):
                continue
            try:
                if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                    raise ValueError
                psi = float(value) / divisor
                if not isfinite(psi) or psi < 2 - 1e-9 or psi > 7 + 1e-9:
                    raise ValueError
                if field == "pressurePsi" and not isclose(psi * 10, round(psi * 10), abs_tol=1e-7):
                    raise ValueError
                pressures.append(psi)
            except (ValueError, OverflowError):
                errors[f"{key}.{field}"] = "Enter en-route pressure from 2 to 7 PSI, to one decimal place."
        if len(pressures) == 2 and not isclose(*pressures, rel_tol=1e-5):
            errors[key] = "PSI and kPa must describe the same pressure."


def _timestamp(value):
    if not isinstance(value, str) or not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", value):
        raise ValueError
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed.replace(tzinfo=LOCAL_ZONE) if parsed.tzinfo is None else parsed


def validate_phase5_fields(record_type: str, payload: dict) -> dict[str, str]:
    """Return field-keyed errors for supplied values without mutating payload."""
    errors = {}
    if record_type == "factoryDispatchData":
        _validate_dispatch_pressures(payload, errors)
    for key, (lower, upper, exclusive) in NUMBERS.get(record_type, {}).items():
        value = payload.get(key)
        if not _present(value):
            continue
        try:
            if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                raise ValueError
            number = float(value)
            if not isfinite(number):
                raise ValueError
        except (ValueError, OverflowError):
            errors[key] = "Enter a finite number."
            continue
        if number < lower or (exclusive and number == lower) or (upper is not None and number > upper):
            errors[key] = (f"Enter a value from {lower} to {upper}." if upper is not None
                           else f"Enter a value {'greater than' if exclusive else 'at least'} {lower}.")

    for key, options in ENUMS.get(record_type, {}).items():
        value = payload.get(key)
        if _present(value) and (not isinstance(value, str) or value not in options):
            errors[key] = "Select one of the available options."

    if record_type == "efficiencyCalcs":
        # The browser rejects a calculation with both losses equal to zero.
        losses = [payload.get(key) for key in ("noLoadW", "loadLossW")]
        if all(_present(value) for value in losses) and not any(
                key in errors for key in ("noLoadW", "loadLossW")):
            if all(float(value) == 0 for value in losses):
                errors["loadLossW"] = "At least one loss must be positive."

    now = datetime.now(timezone.utc)
    for key in ACTUAL_DATES.get(record_type, ()):
        value = payload.get(key)
        if not _present(value):
            continue
        try:
            if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                raise ValueError
            day = date.fromisoformat(value)
            if day.year < 1950 or day > now.astimezone(LOCAL_ZONE).date() + timedelta(days=1):
                errors[key] = "Enter an actual date from 1950 through tomorrow."
        except ValueError:
            errors[key] = "Enter a real calendar date as YYYY-MM-DD."

    for key in ACTUAL_TIMESTAMPS.get(record_type, ()):
        value = payload.get(key)
        if not _present(value):
            continue
        try:
            if _timestamp(value) > now + timedelta(hours=1):
                errors[key] = "Actual time cannot be more than one hour in the future."
        except (ValueError, OverflowError):
            errors[key] = "Enter a valid date and time."

    if record_type == "vacuumLogs":
        times = {}
        for key in ("startTime", "endTime", "oneMillibarAchievedAt"):
            value = payload.get(key)
            if _present(value):
                try:
                    times[key] = _timestamp(value)
                except (ValueError, OverflowError):
                    errors[key] = "Enter a valid date and time."
        start, end, achieved = (times.get(key) for key in ("startTime", "endTime", "oneMillibarAchievedAt"))
        if start and end and end <= start:
            errors["endTime"] = "End time must be after start time."
        if achieved and ((start and achieved < start) or (end and achieved > end)):
            errors["oneMillibarAchievedAt"] = "Time must fall within the recorded interval."
    if record_type == "hotWorkPermits":
        times = {}
        for key in ("validFrom", "validTo"):
            value = payload.get(key)
            if _present(value):
                try:
                    times[key] = _timestamp(value)
                except (ValueError, OverflowError):
                    errors[key] = "Enter a valid date and time."
        if "validFrom" in times and "validTo" in times and times["validTo"] <= times["validFrom"]:
            errors["validTo"] = "Valid To must be after Valid From."
    return errors
