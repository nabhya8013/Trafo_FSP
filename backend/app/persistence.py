"""Shared persistence serialization and audit events."""

from uuid import uuid4

from .models import AuditEvent


def dump(obj):
    out = {}
    for c in obj.__table__.columns:
        value = getattr(obj, c.name)
        out[c.name] = value.isoformat() if hasattr(value, "isoformat") else value
    return out


def audit(db, ident, action, entity_type, entity_id=None, details=None):
    db.add(AuditEvent(tenant_id=ident["tenant"].id, actor_id=ident["user"].id,
                      action=action, entity_type=entity_type, entity_id=entity_id,
                      details=details or {}, request_id=str(uuid4())))
