import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import backend.auth as auth_module
from backend.auth import router as auth_router
from backend.database import Base, get_db
from backend.firebase_admin import FirebaseAuthError
from backend.models import User
from backend.session import SESSION_COOKIE_NAME, create_session_token

SESSION_SECRET = "test-session-secret-at-least-32-characters"


@pytest.fixture()
def db_session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture()
def client(db_session, monkeypatch):
    monkeypatch.setenv("SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setattr(auth_module, "is_firebase_configured", lambda: True)

    def override_get_db():
        yield db_session

    app = FastAPI()
    app.include_router(auth_router)
    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app, follow_redirects=False) as test_client:
        yield test_client


def _create_user(db_session, email="ana@example.com", is_active=True):
    user = User(email=email, name="Ana", is_active=is_active)
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def _session_cookie(user_id):
    return {SESSION_COOKIE_NAME: create_session_token(user_id)}


def test_custom_token_requires_authentication(client):
    response = client.get("/auth/firebase-custom-token")
    assert response.status_code == 401


def test_custom_token_returns_token_for_session(client, db_session, monkeypatch):
    user = _create_user(db_session)
    monkeypatch.setattr(auth_module, "create_custom_token", lambda uid: f"custom-{uid}")

    response = client.get("/auth/firebase-custom-token", cookies=_session_cookie(user.id))

    assert response.status_code == 200
    assert response.json() == {"customToken": "custom-1", "uid": "1"}


def test_custom_token_when_firebase_not_configured(client, db_session, monkeypatch):
    user = _create_user(db_session)
    monkeypatch.setattr(auth_module, "is_firebase_configured", lambda: False)

    response = client.get("/auth/firebase-custom-token", cookies=_session_cookie(user.id))

    assert response.status_code == 503


def test_custom_token_when_creation_fails(client, db_session, monkeypatch):
    user = _create_user(db_session)

    def fail_create(uid):
        raise FirebaseAuthError("credentials unavailable")

    monkeypatch.setattr(auth_module, "create_custom_token", fail_create)

    response = client.get("/auth/firebase-custom-token", cookies=_session_cookie(user.id))

    assert response.status_code == 503


def test_custom_token_is_not_logged(client, db_session, monkeypatch, caplog):
    user = _create_user(db_session)
    secret_token = "custom-token-secret-value"
    monkeypatch.setattr(auth_module, "create_custom_token", lambda uid: secret_token)

    with caplog.at_level("DEBUG"):
        response = client.get("/auth/firebase-custom-token", cookies=_session_cookie(user.id))

    assert response.status_code == 200
    assert secret_token not in caplog.text


def test_firebase_verify_sets_session_cookie(client, db_session, monkeypatch):
    user = _create_user(db_session)
    monkeypatch.setattr(auth_module, "verify_id_token", lambda token: {"uid": str(user.id)})

    response = client.post(
        "/auth/firebase-verify",
        headers={"Authorization": "Bearer firebase-id-token"},
    )

    assert response.status_code == 200
    assert response.json()["id"] == user.id
    assert SESSION_COOKIE_NAME in response.cookies

    me = client.get("/auth/me")
    assert me.status_code == 200
    assert me.json()["id"] == user.id


def test_firebase_verify_rejects_unknown_uid(client, db_session, monkeypatch):
    _create_user(db_session)
    monkeypatch.setattr(auth_module, "verify_id_token", lambda token: {"uid": "999999"})

    response = client.post(
        "/auth/firebase-verify",
        headers={"Authorization": "Bearer firebase-id-token"},
    )

    assert response.status_code == 401


def test_firebase_verify_rejects_inactive_user(client, db_session, monkeypatch):
    user = _create_user(db_session, is_active=False)
    monkeypatch.setattr(auth_module, "verify_id_token", lambda token: {"uid": str(user.id)})

    response = client.post(
        "/auth/firebase-verify",
        headers={"Authorization": "Bearer firebase-id-token"},
    )

    assert response.status_code == 401


def test_firebase_verify_rejects_invalid_token(client, db_session, monkeypatch):
    _create_user(db_session)

    def invalid_token(token):
        raise FirebaseAuthError("invalid token")

    monkeypatch.setattr(auth_module, "verify_id_token", invalid_token)

    response = client.post(
        "/auth/firebase-verify",
        headers={"Authorization": "Bearer firebase-id-token"},
    )

    assert response.status_code == 401


def test_firebase_verify_requires_bearer_token(client, db_session):
    _create_user(db_session)

    response = client.post("/auth/firebase-verify")

    assert response.status_code == 401


def test_logout_after_firebase_verify_clears_session(client, db_session, monkeypatch):
    user = _create_user(db_session)
    monkeypatch.setattr(auth_module, "verify_id_token", lambda token: {"uid": str(user.id)})

    verified = client.post(
        "/auth/firebase-verify",
        headers={"Authorization": "Bearer firebase-id-token"},
    )
    assert verified.status_code == 200
    assert client.get("/auth/me").status_code == 200

    logout = client.get("/auth/logout")

    assert logout.status_code == 303
    assert client.get("/auth/me").status_code == 401


def test_firebase_public_config_from_settings(monkeypatch):
    from backend.config import Settings

    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setenv("FIREBASE_API_KEY", "public-api-key")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "test-project")

    settings = Settings()

    assert settings.firebase_public_config["apiKey"] == "public-api-key"
    assert settings.firebase_public_config["projectId"] == "test-project"