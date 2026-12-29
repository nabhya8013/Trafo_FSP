from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/transformer_fsp"
    app_env: str = "development"
    session_cookie: str = "transformer_fsp_session"
    # Use "none" only when the frontend and API are hosted on different sites.
    # Cookies with SameSite=None must also be Secure, enforced in the login route.
    session_cookie_samesite: str = "lax"
    session_ttl_hours: int = 24
    frontend_origins: str = "http://localhost:8000,http://127.0.0.1:8000"
    max_attachment_bytes: int = 25 * 1024 * 1024
    max_request_bytes: int = 26 * 1024 * 1024
    allowed_attachment_mime_types: str = "application/pdf,image/jpeg,image/png,image/webp,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    upload_dir: str = "./data/attachments"
    clamd_host: str = ""
    clamd_port: int = 3310
    clamd_timeout_seconds: float = 30
    smtp_host: str = ""
    smtp_port: int = 1025
    smtp_from: str = "no-reply@transformer-fsp.local"
    auth_token_ttl_minutes: int = 30

    @property
    def sqlalchemy_database_url(self) -> str:
        """Render provides a standard Postgres URL; this app uses psycopg 3."""
        if self.database_url.startswith("postgres://"):
            return "postgresql+psycopg://" + self.database_url[len("postgres://"):]
        if self.database_url.startswith("postgresql://"):
            return "postgresql+psycopg://" + self.database_url[len("postgresql://"):]
        return self.database_url

    @property
    def origins(self) -> list[str]:
        return [x.strip() for x in self.frontend_origins.split(",") if x.strip()]

    @property
    def allowed_mime_types(self) -> set[str]:
        return {x.strip().lower() for x in self.allowed_attachment_mime_types.split(",") if x.strip()}

@lru_cache
def get_settings() -> Settings:
    return Settings()
