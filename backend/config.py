"""Centralized application configuration loaded from environment and .env."""

import json
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BASE_DIR / ".env"


def _env_str(name: str, default: str | None = None) -> str | None:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    return value


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    try:
        return int(value.strip())
    except ValueError as exc:
        raise RuntimeError(f"{name} must be an integer, got: {value!r}") from exc


def _env_list(name: str, default: list[str]) -> list[str]:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    stripped = value.strip()
    if stripped.startswith("["):
        try:
            parsed = json.loads(stripped)
        except json.JSONDecodeError:
            pass
        else:
            if isinstance(parsed, list) and all(isinstance(item, str) for item in parsed):
                return parsed
    return [item.strip() for item in stripped.split(",") if item.strip()]


class Settings:
    def __init__(self) -> None:
        load_dotenv(dotenv_path=ENV_FILE, override=False)

        database_url = _env_str("DATABASE_URL")
        session_secret = _env_str("SESSION_SECRET")

        missing = [name for name, value in (("DATABASE_URL", database_url), ("SESSION_SECRET", session_secret)) if not value]
        if missing:
            raise RuntimeError(
                "Faltan variables de entorno requeridas: " + ", ".join(missing)
            )
        if len(session_secret or "") < 32:
            raise RuntimeError("SESSION_SECRET must be at least 32 characters long")

        self.DATABASE_URL: str = database_url or ""
        self.SESSION_SECRET: str = session_secret or ""
        self.APP_ENV: str = (_env_str("APP_ENV", "production") or "production").strip().lower()
        self.AUTO_CREATE_TABLES: bool = _env_bool("AUTO_CREATE_TABLES", self.APP_ENV != "production")
        self.SESSION_COOKIE_SECURE: bool = _env_bool(
            "SESSION_COOKIE_SECURE",
            self.APP_ENV != "development",
        )
        self.SESSION_TTL_SECONDS: int = _env_int("SESSION_TTL_SECONDS", 2592000)
        self.OAUTH_STATE_TTL_SECONDS: int = _env_int("OAUTH_STATE_TTL_SECONDS", 600)
        self.MAX_UPLOAD_MB: int = _env_int("MAX_UPLOAD_MB", 25)
        self.CORS_ORIGINS: list[str] = _env_list("CORS_ORIGINS", ["*"])
        self.SIMULATION_MAX_WORKERS: int = _env_int("SIMULATION_MAX_WORKERS", 2)

        config_value = _env_str("CONFIG_PATH") or _env_str("CONFIG_FILE")
        if config_value:
            configured = Path(config_value)
            self.CONFIG_PATH: Path = configured if configured.is_absolute() else (BASE_DIR / configured).resolve()
        else:
            self.CONFIG_PATH: Path = (BASE_DIR / "config.json").resolve()

        self.GOOGLE_CLIENT_ID: str | None = _env_str("GOOGLE_CLIENT_ID")
        self.GOOGLE_CLIENT_SECRET: str | None = _env_str("GOOGLE_CLIENT_SECRET")
        self.GOOGLE_REDIRECT_URI: str = _env_str(
            "GOOGLE_REDIRECT_URI",
            "http://localhost:8000/auth/google/callback",
        ) or "http://localhost:8000/auth/google/callback"
        self.STRAVA_CLIENT_ID: str | None = _env_str("STRAVA_CLIENT_ID")
        self.STRAVA_CLIENT_SECRET: str | None = _env_str("STRAVA_CLIENT_SECRET")
        self.STRAVA_REDIRECT_URI: str = _env_str(
            "STRAVA_REDIRECT_URI",
            "http://localhost:8000/auth/strava/callback",
        ) or "http://localhost:8000/auth/strava/callback"

    @property
    def database_url(self) -> str:
        return self.DATABASE_URL

    @property
    def auto_create_tables(self) -> bool:
        return self.AUTO_CREATE_TABLES

    @property
    def config_path(self) -> Path:
        return self.CONFIG_PATH

    @property
    def firebase_public_config(self) -> dict[str, str]:
        return {
            key: value
            for key, value in {
                "apiKey": _env_str("FIREBASE_API_KEY"),
                "authDomain": _env_str("FIREBASE_AUTH_DOMAIN"),
                "projectId": _env_str("FIREBASE_PROJECT_ID"),
                "storageBucket": _env_str("FIREBASE_STORAGE_BUCKET"),
                "messagingSenderId": _env_str("FIREBASE_MESSAGING_SENDER_ID"),
                "appId": _env_str("FIREBASE_APP_ID"),
            }.items()
            if value
        }


class _LazySettings:
    def __init__(self) -> None:
        self._settings: Settings | None = None

    def _ensure(self) -> Settings:
        if self._settings is None:
            self._settings = Settings()
        return self._settings

    def __getattr__(self, name: str):
        return getattr(self._ensure(), name)


settings = _LazySettings()