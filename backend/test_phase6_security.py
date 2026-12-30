"""API security regressions on disposable tenants."""
from fastapi.testclient import TestClient

from phase6_support import isolated_case, site

def account(site):
    from uuid import uuid4

    email = f"security-{uuid4().hex}@example.com"
    response = site.admin.post("/api/v1/admin/users", json={
        "email": email, "display_name": "Security test", "role": "VIEWER"})
    assert response.status_code == 201
    data = response.json()
    return email, data["temporary_password"], data["user"]["id"]


def login(email, password):
    from app.main import app

    client = TestClient(app)
    response = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return client


def reset_token(email):
    from app.main import app, _dev_mailbox

    with TestClient(app) as client:
        response = client.post("/api/v1/auth/password/reset/request", json={"email": email})
    assert response.status_code == 200
    return next(m["body"].split()[-1] for m in reversed(_dev_mailbox) if m["to"] == email)


@isolated_case
def test_foreign_resources_and_sync_are_not_accessible(site, request):
    for admin, own_project, foreign_project, foreign_transformer in (
        (site.admin, site.project_id, site.foreign_project_id, site.foreign_transformer_id),
        (site.foreign_admin, site.foreign_project_id, site.project_id, site.transformer_id),
    ):
        assert admin.get(f"/api/v1/transformers/{foreign_transformer}").status_code == 404
        assert admin.patch(f"/api/v1/transformers/{foreign_transformer}",
                           json={"tag": "changed"}).status_code == 404
        assert admin.get(f"/api/v1/projects/{foreign_project}").status_code == 404
        control = admin.post("/api/v1/transformers", json={"project_id": own_project, "tag": "Control"})
        assert control.status_code == 200, control.text
        control_id = control.json()["id"]
        operation = {"operation_id": "control-" + control_id, "device_id": "security",
                     "entity_type": "transformer", "entity_id": control_id,
                         "kind": "update", "base_version": 1, "data": {"tag": "changed"}}
        accepted = admin.post("/api/v1/sync/push", json={"operations": [operation]})
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["results"][0]["status"] == "accepted", accepted.text
        response = admin.post("/api/v1/sync/push", json={"operations": [{
            "operation_id": "foreign-" + foreign_transformer, "device_id": "security",
            "entity_type": "transformer", "entity_id": foreign_transformer,
            "kind": "update", "data": {"tag": "changed"}}]})
        assert response.status_code == 200
        result = response.json()["results"][0]
        assert result["status"] == "rejected" and result["error"]["code"] == "UNKNOWN_ENTITY", response.text
        assert "data" not in result
        response = admin.get("/api/v1/attachments", params={
            "owner_type": "transformer", "owner_id": foreign_transformer})
        assert response.status_code == 404


@isolated_case
def test_csrf_and_creator_delete_boundary(site, request):
    manager = site.client("PROJECT_MANAGER")
    refused = manager.delete(f"/api/v1/projects/{site.project_id}")
    assert (refused.status_code, refused.json()["detail"]["code"]) == (403, "NOT_OWNER")
    refused = site.admin.patch(f"/api/v1/projects/{site.project_id}", json={},
                               headers={"X-CSRF-Token": ""})
    assert (refused.status_code, refused.json()["detail"]["code"]) == (403, "CSRF_REQUIRED")
    assert site.admin.get(f"/api/v1/projects/{site.project_id}").status_code == 200


@isolated_case
def test_customer_cannot_access_other_tenant_or_administer_users(site, request):
    customer = site.client("CUSTOMER_REP")
    assert customer.get(f"/api/v1/transformers/{site.transformer_id}").status_code == 200
    assert customer.get(f"/api/v1/transformers/{site.foreign_transformer_id}").status_code == 404
    assert customer.get("/api/v1/admin/users").status_code == 403
    assert customer.post("/api/v1/admin/users", json={
        "email": "forbidden@example.com", "display_name": "Forbidden", "role": "VIEWER"
    }).status_code == 403


@isolated_case
def test_password_change_revokes_other_sessions_and_reset_tokens(site, request):
    from app.main import app

    email, password, _ = account(site)
    with login(email, password) as current, login(email, password) as other:
        token = reset_token(email)
        response = current.post("/api/v1/auth/password", json={
            "current_password": password, "new_password": "New-test-password-123!"})
        assert response.status_code == 200
        assert current.get("/api/v1/auth/me").status_code == 200
        assert other.get("/api/v1/auth/me").status_code == 401
        assert TestClient(app).post("/api/v1/auth/password/reset", json={
            "token": token, "new_password": "Another-test-password-123!"}).status_code == 400


@isolated_case
def test_admin_reset_invalidates_prior_reset_token_and_sessions(site, request):
    from app.main import app

    email, password, user_id = account(site)
    with login(email, password) as previous:
        token = reset_token(email)
        response = site.admin.post(f"/api/v1/admin/users/{user_id}/reset-password")
        assert response.status_code == 200
        assert previous.get("/api/v1/auth/me").status_code == 401
        assert TestClient(app).post("/api/v1/auth/password/reset", json={
            "token": token, "new_password": "Another-test-password-123!"}).status_code == 400
        with login(email, response.json()["temporary_password"]) as replacement:
            assert replacement.get("/api/v1/auth/me").status_code == 200


@isolated_case
def test_using_reset_token_invalidates_sibling_tokens(site, request):
    from app.db import SessionLocal
    from app.models import User
    from app.main import app, issue_auth_token
    from sqlalchemy import select

    email, password, _ = account(site)
    first = reset_token(email)
    # Simulate another outstanding token issued before the first was used.
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        second = issue_auth_token(db, user, "password_reset")
        db.commit()
    with login(email, password) as previous:
        with TestClient(app) as client:
            assert client.post("/api/v1/auth/password/reset", json={
                "token": first, "new_password": "New-test-password-123!"}).status_code == 200
            assert previous.get("/api/v1/auth/me").status_code == 401
            assert client.post("/api/v1/auth/password/reset", json={
                "token": second, "new_password": "Another-test-password-123!"}).status_code == 400
