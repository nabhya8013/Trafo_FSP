from app.validation_catalogue import CATALOGUE, FIELDS, RULES, validate_by_rule
from app.record_validation import validate_catalogue_field
from app.validation_schemas import CatalogueFieldInput, validate_catalogue_input


def test_catalogue_shape_and_ids_are_complete():
    assert CATALOGUE["catalogue_version"].startswith("phase1-")
    assert len(FIELDS) == 1185
    assert len(RULES) == 170
    assert all(field["rule_id"] in RULES for field in FIELDS.values())


def test_portable_rules_match_spec_examples_and_boundaries():
    assert validate_by_rule("TEXT_NAME", " Rampur 220 kV ")["errors"] == []
    assert validate_by_rule("TEXT_NAME", "  ")["errors"]
    assert validate_by_rule("CODE", "TRF-2026-001")["errors"] == []
    assert validate_by_rule("CODE", "bad code")["errors"]
    assert validate_by_rule("HUMIDITY", 100)["errors"] == []
    assert validate_by_rule("HUMIDITY", 101)["errors"]
    assert validate_by_rule("HUMIDITY", 85)["warnings"]
    assert validate_by_rule("PF", 1)["errors"] == []
    assert validate_by_rule("PF", 1.01)["errors"]
    assert validate_by_rule("DERIVED_CALC", 1)["errors"]
    assert validate_catalogue_field("CODE", "TRF-2026-001")["errors"] == []
    result = validate_catalogue_input(CatalogueFieldInput(rule_id="PF", value=1.01))
    assert result.errors


def test_invalid_numbers_and_blank_required_values():
    for rule in ("HUMIDITY", "PF", "NUM_NONNEG", "NUM_POSITIVE"):
        for value in ("NaN", "Infinity", "-Infinity", -1):
            assert validate_by_rule(rule, value)["errors"], (rule, value)
    assert validate_by_rule("TEXT_NAME", "   ", required=True)["errors"]
    assert validate_by_rule("TEXT_NAME", "Project Alpha")["errors"] == []


def test_numeric_types_and_date_format_match_browser():
    for rule in ("NUM_NONNEG", "NUM_POSITIVE", "HUMIDITY", "PF"):
        for value in (True, False, [], [1], {}):
            assert validate_by_rule(rule, value)["errors"], (rule, value)
    assert validate_by_rule("DATE_ACTUAL", "20240101")["errors"]
