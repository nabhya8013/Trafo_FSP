"""Rejected deviation recovery through both direct and sync writes."""
from test_approval_integrity import api, world, ok, refused, NOW  # noqa: F401


def test_rejected_deviation_reopens_for_fresh_independent_review(api):  # noqa: F811
    row = ok(api.create("me", "deviations", "OPEN", {"description": "Torque", "reportedById": "@me"}))
    row = ok(api.update("me", row, "PENDING_APPROVAL", submittedBy="@me", submittedAt=NOW))
    row = ok(api.update("sm", row, "REJECTED", rejectedBy="@me", rejectedAt=NOW,
                        rejectionRemarks="Evidence missing"))
    refused(api.update("sm", row, "OPEN"))
    refused(api.update("qa", row, "OPEN"))
    refused(api.update("me", row, description="Changed while locked"))
    refused(api.update("me", row, "PENDING_APPROVAL"))
    refused(api.update("me", row, "OPEN", description="Changed while reopening"))
    row = ok(api.update("me", row, "OPEN"))
    assert row["payload"]["rejectionRemarks"] == "Evidence missing"
    row = ok(api.update("me", row, description="Torque corrected"))
    row = ok(api.update("me", row, "PENDING_APPROVAL", submittedBy="@me", submittedAt=NOW))
    refused(api.update("me", row, "APPROVED", approvedBy="@me", approvedAt=NOW))
    row = ok(api.update("sm", row, "APPROVED", approvedBy="@me", approvedAt=NOW))
    refused(api.update("admin", row, "OPEN"))


def test_admin_can_reopen_but_cannot_erase_rejection(api):  # noqa: F811
    row = ok(api.create("me", "deviations", "OPEN", {"description": "Finding"}))
    row = ok(api.update("me", row, "PENDING_APPROVAL", submittedBy="@me", submittedAt=NOW))
    row = ok(api.update("sm", row, "REJECTED", rejectedBy="@me", rejectedAt=NOW, rejectionRemarks="Review"))
    refused(api.update("admin", row, "OPEN", rejectionRemarks=None))
    ok(api.update("admin", row, "OPEN"))
