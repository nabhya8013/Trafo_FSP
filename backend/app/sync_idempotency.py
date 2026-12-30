"""Claim a sync operation in the caller's transaction."""

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .models import SyncOperation, uid


def claim_sync_operation(
    db: Session,
    tenant_id: str,
    device_id: str,
    operation_id: str,
    request_hash: str,
) -> tuple[SyncOperation | None, SyncOperation | None]:
    """Return (claim, None) for a new key or (None, previous) for a replay.

    The caller must replace the claim's result with the final result and
    `_request_hash` before committing. No transaction is committed here.
    """
    dialect = db.get_bind(mapper=SyncOperation).dialect.name
    if dialect == "postgresql":
        insert = postgres_insert
    elif dialect == "sqlite":
        insert = sqlite_insert
    else:
        raise NotImplementedError(f"Unsupported sync database dialect: {dialect}")

    statement = (
        insert(SyncOperation)
        .values(
            id=uid(),
            tenant_id=tenant_id,
            device_id=device_id,
            operation_id=operation_id,
            result={"_request_hash": request_hash},
        )
        .on_conflict_do_nothing(index_elements=["tenant_id", "device_id", "operation_id"])
        .returning(SyncOperation)
    )
    claim = db.execute(statement).scalar_one_or_none()
    if claim is not None:
        return claim, None

    previous = db.scalar(
        select(SyncOperation).where(
            SyncOperation.tenant_id == tenant_id,
            SyncOperation.device_id == device_id,
            SyncOperation.operation_id == operation_id,
        )
    )
    if previous is None:
        # A conflicting row must be visible at READ COMMITTED. Do not execute
        # the operation if the database isolation or policy hides it.
        raise RuntimeError("Conflicting sync operation is not visible")
    return None, previous
