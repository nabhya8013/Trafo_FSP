"""Shared authorization and record-release policy.

Keeping policy decisions here gives routes a narrow seam and keeps the test
surface independent from HTTP serialization.
"""

GRANTABLE_ROLES = frozenset({
    "VIEWER", "FIELD_ENGINEER", "QA_INSPECTOR", "MANUFACTURER_ENGINEER",
    "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD", "SAFETY_OFFICER",
    "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR",
})

RELEASE_STATUSES = frozenset({"PASSED", "RELEASED", "ISSUED", "APPROVED", "COMPLETE", "COMPLETED"})
PROJECT_WRITE_ROLES = ("ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD")
TRANSFORMER_WRITE_ROLES = ("ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER")
RECORD_WRITE_ROLES = tuple(sorted((GRANTABLE_ROLES | {"ADMIN"}) - {"VIEWER"}))


def has_role(primary: str, extra_roles: list[str] | None, allowed: set[str] | frozenset[str]) -> bool:
    """Return whether a membership satisfies a role predicate."""
    return primary in allowed or bool(set(extra_roles or []) & (allowed - {"ADMIN"}))


def requires_release_gate(status: str) -> bool:
    return status.upper() in RELEASE_STATUSES


# Role groups copied from PERMS in js/auth.js (same names, checked by
# test_registry_contract.py). FIELD_ENGINEER is added in _roles(): it is a
# server-only role with the reach of MANUFACTURER_ENGINEER.
UI_PERMS = {
    "manageProjects": {"ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "PLANT_HEAD"},
    "manageTransformers": {"ADMIN", "PROJECT_MANAGER", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"},
    "createWorkOrder": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"},
    "approveWorkOrder": {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"},
    "updateStep": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"},
    "accessTesting": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"},
    "addTestRecord": {"ADMIN", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"},
    "manageHealthIndex": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"},
    "manageOilOps": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"},
    "manageDefects": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"},
    "manageQuality": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"},
    "accessSignatures": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "CUSTOMER_REP", "THIRD_PARTY_INSPECTOR", "PROJECT_MANAGER", "PLANT_HEAD"},
    "issuePTW": {"ADMIN", "SAFETY_OFFICER"},
    "manageLOTO": {"ADMIN", "SAFETY_OFFICER", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"},
    "manageSafety": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "SAFETY_OFFICER"},
    "accessSafety": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "SAFETY_OFFICER"},
    "manageOperations": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"},
    "accessOperations": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "SAFETY_OFFICER"},
    "manageAssets": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"},
    "manageProcurement": {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"},
    "manageCosts": {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD"},
    "accessAssets": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"},
    "manageReports": {"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "THIRD_PARTY_INSPECTOR"},
    "manageDispatchData": {"ADMIN", "SERVICE_MANAGER", "QA_INSPECTOR"},
    "gateOverride": {"ADMIN", "PLANT_HEAD"},
}
ALL_ROLES = GRANTABLE_ROLES | {"ADMIN"}


def _roles(*groups: str | set[str]) -> frozenset[str]:
    """Union of UI permission names and literal role sets."""
    allowed = set().union(*(UI_PERMS[g] if isinstance(g, str) else g for g in groups))
    return frozenset(allowed | ({"FIELD_ENGINEER"} if "MANUFACTURER_ENGINEER" in allowed else set()))


# Who may write each record type: the check on the saving action in the view
# or, where the view has none, the permission on its route. Literal sets are
# role lists written in the view itself.
_CONTACT_AND_DOCUMENT_AUTHORS = {"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD", "MANUFACTURER_ENGINEER",
                                 "QA_INSPECTOR", "SAFETY_OFFICER", "THIRD_PARTY_INSPECTOR"}
RECORD_TYPE_WRITERS: dict[str, frozenset[str]] = {
    # Work execution
    "workOrders": _roles("createWorkOrder", "approveWorkOrder"),
    "commissioning": _roles("updateStep"),
    # Adding or overriding an environmental gate also blocks or frees its step.
    "commissioningSteps": _roles("updateStep", "accessSafety", "gateOverride"),
    "checklistItems": _roles("updateStep"),
    "envGates": _roles("accessSafety", "gateOverride"),
    "milestones": _roles("manageProjects"),
    # Transport, receipt and erection
    "factoryDispatchData": _roles("manageDispatchData"),
    "transportationLogs": _roles("manageOperations"),
    "receiptInspections": _roles({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR"}),
    "foundationChecks": _roles("accessTesting"),
    "tankChecks": _roles("accessTesting"),
    "tpReadinessChecks": _roles("accessTesting"),
    "erectionDeviceChecks": _roles("accessTesting"),
    "erectionLogs": _roles("manageTransformers"),
    # PLANT_HEAD records the reviewed result override.
    "vacuumLogs": _roles({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER", "QA_INSPECTOR", "PLANT_HEAD"}),
    # Tests and diagnostics
    "test": _roles("addTestRecord", {"SERVICE_MANAGER"}),
    "dga": _roles("accessTesting"),
    "post_commissioning": _roles("accessTesting"),
    "postCommLogs": _roles("accessTesting"),
    "preCommTests": _roles("accessTesting"),
    "commissioningChecklists": _roles("accessTesting"),
    "postChargingChecks": _roles("addTestRecord"),
    "dielectricTests": _roles("addTestRecord", {"SERVICE_MANAGER"}),
    "pdTests": _roles("addTestRecord", {"SERVICE_MANAGER"}),
    "bushingTests": _roles("accessTesting"),
    "cableTests": _roles("accessTesting"),
    "relayTests": _roles("accessTesting"),
    "thermalRecords": _roles("accessTesting"),
    "noiseVibRecords": _roles("accessTesting"),
    "meterReadings": _roles("accessTesting"),
    "loadReadings": _roles({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"}),
    "oltcLog": _roles("accessTesting"),
    "oltcSettings": _roles("accessTesting"),
    "insulationAssessments": _roles("accessTesting"),
    "loadingCalculations": _roles("accessTesting"),
    "efficiencyCalcs": _roles("accessTesting"),
    "shortCircuitRecords": _roles("manageProjects"),
    # Prepared under accessTesting; status changes and approval need manageProjects.
    "protectionSettings": _roles("accessTesting", "manageProjects"),
    "healthSnapshots": _roles("manageHealthIndex"),
    "failureReports": _roles("manageHealthIndex"),
    "performanceTests": _roles("manageReports"),
    # Oil
    "oilLog": _roles("manageOilOps"),
    "oil_quality": _roles("manageOilOps"),
    "oilTreatmentLogs": _roles("manageOilOps"),
    # Quality and sign-off
    "defect": _roles("manageDefects"),
    "deviations": _roles("manageDefects"),
    "punchItems": _roles("manageQuality"),
    "signatures": _roles("accessSignatures"),
    "complaints": ALL_ROLES,
    "documents": _roles(_CONTACT_AND_DOCUMENT_AUTHORS),
    "handoverReports": _roles({"ADMIN", "SERVICE_MANAGER", "MANUFACTURER_ENGINEER"}),
    # The customer accepts or rejects an issued certificate.
    "workCertificates": _roles({"ADMIN", "SERVICE_MANAGER", "PLANT_HEAD", "CUSTOMER_REP"}),
    # Safety
    "permit_to_work": _roles("issuePTW"),
    "loto": _roles("manageLOTO"),
    "incident": _roles("accessSafety"),
    "riskAssessments": _roles("accessSafety"),
    # PLANT_HEAD is an approver in record_validation.APPROVAL_ROLES.
    "chargingClearances": _roles("accessSafety", {"PLANT_HEAD"}),
    "hotWorkPermits": _roles("manageSafety"),
    "toolboxTalks": _roles("manageSafety"),
    "attendanceRecords": _roles("manageSafety"),
    "visitors": _roles("manageSafety"),
    "trainingCourses": _roles({"ADMIN", "SERVICE_MANAGER", "SAFETY_OFFICER"}),
    "trainingRecords": _roles({"ADMIN", "SERVICE_MANAGER", "SAFETY_OFFICER"}),
    # Site operations
    "dailyReports": _roles("manageOperations"),
    "shiftHandovers": _roles("manageOperations"),
    "substationBays": _roles("manageOperations"),
    "weatherLogs": _roles("accessOperations"),
    "alarmEvents": _roles("accessOperations"),
    "alarmConfigs": _roles("accessOperations"),
    "photoLog": _roles("accessOperations"),
    "contacts": _roles(_CONTACT_AND_DOCUMENT_AUTHORS),
    # Assets and commercial
    "instruments": _roles("accessAssets"),
    "siteEquipment": _roles("manageAssets"),
    "equipmentLog": _roles("manageAssets"),
    "materialCatalog": _roles("manageAssets"),
    "materialIssues": _roles("manageAssets"),
    "spareParts": _roles("manageAssets"),
    "sparePartsTransactions": _roles("manageAssets"),
    "tandpItems": _roles("manageAssets"),
    "warrantyClaims": _roles("manageAssets"),
    # The procurement and budget screens show PLANT_HEAD the data without edit controls.
    "procurementOrders": _roles({"ADMIN", "SERVICE_MANAGER"}),
    "costBudgets": _roles({"ADMIN", "SERVICE_MANAGER"}),
    "costActuals": _roles("manageCosts"),
}

# Types not listed here are readable by every member of the tenant.
RECORD_TYPE_READERS: dict[str, frozenset[str]] = {
    "costBudgets": _roles("manageCosts"),
    "costActuals": _roles("manageCosts"),
    "procurementOrders": _roles("manageProcurement"),
    # Internal staff need to know dispatch data exists for the vacuum and step gates.
    "factoryDispatchData": ALL_ROLES - {"CUSTOMER_REP", "THIRD_PARTY_INSPECTOR", "VIEWER"},
}


def can_write_type(primary: str, extra_roles: list[str] | None, record_type: str) -> bool:
    """Whether a membership may create or change this record type."""
    return has_role(primary, extra_roles, RECORD_TYPE_WRITERS.get(record_type, frozenset()))


def can_read_type(primary: str, extra_roles: list[str] | None, record_type: str) -> bool:
    """Whether a membership may read this type. Unknown types are refused."""
    if record_type in {"project", "transformer"}:
        return True
    if record_type not in RECORD_TYPE_WRITERS:
        return False
    return has_role(primary, extra_roles, RECORD_TYPE_READERS.get(record_type, ALL_ROLES))
