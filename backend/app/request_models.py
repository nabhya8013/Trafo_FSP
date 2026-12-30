from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field

from .record_fields import readable_json


JsonObject = Annotated[dict, AfterValidator(readable_json)]
class Credentials(BaseModel):
    email: str
    password: str
    otp: str | None = Field(default=None, min_length=6, max_length=6)
class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)
class AccountDeactivate(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
class MfaEnroll(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    otp: str | None = Field(default=None, max_length=16)
class MfaDisable(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    otp: str = Field(max_length=16)
class MfaVerify(BaseModel):
    otp: str = Field(max_length=16)
class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
class PasswordReset(BaseModel):
    token: str = Field(min_length=20, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)
class EmailVerification(BaseModel):
    token: str = Field(min_length=20, max_length=256)
class ManagedUserInput(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    display_name: str = Field(min_length=1, max_length=200)
    role: str = Field(default="VIEWER", pattern="^(VIEWER|FIELD_ENGINEER|QA_INSPECTOR|MANUFACTURER_ENGINEER|PROJECT_MANAGER|SERVICE_MANAGER|PLANT_HEAD|SAFETY_OFFICER|CUSTOMER_REP|THIRD_PARTY_INSPECTOR)$")
class ManagedUserRoleInput(BaseModel):
    role: str = Field(pattern="^(VIEWER|FIELD_ENGINEER|QA_INSPECTOR|MANUFACTURER_ENGINEER|PROJECT_MANAGER|SERVICE_MANAGER|PLANT_HEAD|SAFETY_OFFICER|CUSTOMER_REP|THIRD_PARTY_INSPECTOR)$")
class ManagedUserExtraRolesInput(BaseModel):
    role: str = Field(pattern="^(VIEWER|FIELD_ENGINEER|QA_INSPECTOR|MANUFACTURER_ENGINEER|PROJECT_MANAGER|SERVICE_MANAGER|PLANT_HEAD|SAFETY_OFFICER|CUSTOMER_REP|THIRD_PARTY_INSPECTOR)$")
    roles: list[str] = Field(max_length=10)
class ManagedUserAssignmentInput(BaseModel):
    transformer_id: str | None = Field(max_length=36)
class ProjectInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    status: str = "ACTIVE"
    payload: JsonObject = {}
    override_confirmations: int = Field(default=0, ge=0, le=2)
    override_reason: str | None = Field(default=None, max_length=500)
class ProjectPatch(BaseModel):
    name: str | None = None
    status: str | None = None
    payload: JsonObject | None = None
    base_version: int | None = None
    override_confirmations: int = Field(default=0, ge=0, le=2)
    override_reason: str | None = Field(default=None, max_length=500)
class TransformerInput(BaseModel):
    tag: str = Field(min_length=1, max_length=120)
    project_id: str | None = None
    status: str = "PLANNED"
    payload: JsonObject = {}
    override_confirmations: int = Field(default=0, ge=0, le=2)
    override_reason: str | None = Field(default=None, max_length=500)
class TransformerPatch(BaseModel):
    tag: str | None = None
    project_id: str | None = None
    status: str | None = None
    payload: JsonObject | None = None
    base_version: int | None = None
    override_confirmations: int = Field(default=0, ge=0, le=2)
    override_reason: str | None = Field(default=None, max_length=500)
class RecordInput(BaseModel):
    id: str | None = Field(default=None, max_length=36)
    record_type: str
    transformer_id: str | None = None
    project_id: str | None = None
    status: str | None = None
    payload: JsonObject = {}
class RecordPatch(BaseModel):
    status: str | None = None
    payload: JsonObject | None = None
    transformer_id: str | None = None
    project_id: str | None = None
    base_version: int = Field(ge=1)
class DeleteInput(BaseModel):
    base_version: int | None = Field(default=None, ge=1)
class SyncItem(BaseModel):
    operation_id: str = Field(min_length=1, max_length=120)
    device_id: str = Field(min_length=1, max_length=120)
    entity_type: str = Field(min_length=1, max_length=80)
    entity_id: str = Field(min_length=1, max_length=36)
    kind: str = Field(default="update", pattern="^(create|update|delete)$")
    base_version: int | None = Field(default=None, ge=1)
    data: JsonObject = {}
class SyncBatch(BaseModel):
    operations: list[SyncItem] = Field(max_length=50)

