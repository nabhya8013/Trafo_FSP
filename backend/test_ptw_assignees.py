"""PTW assignment directory is scoped to the issuer's tenant."""

from api_test_support import Member, make_tenant
from app.db import SessionLocal
from app.models import User


def test_ptw_assignees_are_active_eligible_members_of_the_same_tenant():
    tenant = make_tenant()
    admin = Member(tenant, "ADMIN")
    safety = Member(tenant, "SAFETY_OFFICER")
    engineer = Member(tenant, "MANUFACTURER_ENGINEER")
    inspector = Member(tenant, "QA_INSPECTOR")
    extra = Member(tenant, "SERVICE_MANAGER", ["THIRD_PARTY_INSPECTOR"])
    inactive = Member(tenant, "QA_INSPECTOR")
    outsider = Member(make_tenant(), "QA_INSPECTOR")
    with SessionLocal() as db:
        db.get(User, inactive.id).is_active = False
        db.commit()

    for issuer in (admin, safety):
        items = issuer.ok("GET", "ptw/assignees")["items"]
        assert {item["id"] for item in items} == {engineer.id, inspector.id, extra.id}
        assert all(set(item) == {"id", "fullName", "role"} for item in items)
        assert outsider.id not in {item["id"] for item in items}
    assert inspector.call("GET", "ptw/assignees").status_code == 403
    assert inspector.call("GET", "admin/users").status_code == 403
