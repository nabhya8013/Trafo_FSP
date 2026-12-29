from uuid import uuid4

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select, text
from sqlalchemy.orm import Session as DBSession

from .config import get_settings
from .db import get_db
from .models import Session, Tenant, TenantMembership, User, utcnow
from .policy import has_role

settings = get_settings()

def fail(status, code, message, details=None):
    raise HTTPException(status, {"code": code, "message": message, "details": details or {}, "request_id": str(uuid4())})
def auth(request: Request, db: DBSession = Depends(get_db)):
    sid = request.cookies.get(settings.session_cookie)
    s = db.get(Session, sid) if sid else None
    expires = s.expires_at.replace(tzinfo=utcnow().tzinfo) if s and s.expires_at.tzinfo is None else (s.expires_at if s else None)
    if not s or s.revoked_at or expires <= utcnow(): fail(401, "AUTH_REQUIRED", "Login required")
    user, tenant = db.get(User, s.user_id), db.get(Tenant, s.tenant_id)
    membership = db.scalar(select(TenantMembership).where(TenantMembership.user_id == s.user_id, TenantMembership.tenant_id == s.tenant_id))
    if not user or not user.is_active or not tenant or not membership: fail(401, "INVALID_SESSION", "Session is no longer valid")
    if db.bind and db.bind.dialect.name == "postgresql":
        db.execute(text("SELECT set_config('app.tenant_id', :tenant_id, true)"), {"tenant_id": tenant.id})
    # A token of another session means the browser's cookie was replaced: the app
    # would store this account's data under the account it still shows.
    if request.headers.get("X-CSRF-Token", s.csrf_token) != s.csrf_token: fail(403, "CSRF_REQUIRED", "Missing or invalid CSRF token")
    return {"session": s, "user": user, "tenant": tenant, "membership": membership}
def write_auth(request: Request, ident=Depends(auth)):
    if request.method in {"POST", "PATCH", "PUT", "DELETE"} and request.headers.get("X-CSRF-Token") != ident["session"].csrf_token: fail(403, "CSRF_REQUIRED", "Missing or invalid CSRF token")
    return ident
def role(*roles):
    def dep(ident=Depends(write_auth)):
        membership = ident["membership"]
        # Only the primary administrator role can administer accounts.
        allowed = has_role(membership.role, membership.extra_roles, set(roles))
        if not allowed: fail(403, "FORBIDDEN", "Insufficient permission")
        return ident
    return dep

