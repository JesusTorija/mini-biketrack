from types import SimpleNamespace
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import backend.auth as auth_module
import backend.session as session_module
from backend.auth import router as auth_router
from backend.firebase_admin import FirebaseAuthError
from backend.session import SESSION_COOKIE_NAME, create_session_token

SESSION_SECRET = "test-session-secret-at-least-32-characters"


class _FakeSnap:
    def __init__(self, doc_id: str, data: dict | None, ref=None):
        self.id = doc_id
        self._data = dict(data) if data is not None else None
        self.reference = ref

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> dict:
        return dict(self._data) if self._data is not None else {}


class _FakeDocRef:
    def __init__(self, collection: "_FakeCollection", doc_id: str):
        self._col = collection
        self.id = doc_id

    def get(self) -> _FakeSnap:
        return _FakeSnap(self.id, self._col._docs.get(self.id), self)

    def set(self, data: dict, merge: bool = False) -> None:
        if merge and self.id in self._col._docs:
            merged = dict(self._col._docs[self.id])
            merged.update(data)
            self._col._docs[self.id] = merged
        else:
            self._col._docs[self.id] = dict(data)

    def delete(self) -> None:
        self._col._docs.pop(self.id, None)


class _FakeQuery:
    def __init__(self, collection: "_FakeCollection", filters=None, limit_n=None):
        self._col = collection
        self._filters = list(filters or [])
        self._limit = limit_n

    def where(self, field: str, op: str, value) -> "_FakeQuery":
        return _FakeQuery(self._col, self._filters + [(field, op, value)], self._limit)

    def limit(self, n: int) -> "_FakeQuery":
        return _FakeQuery(self._col, self._filters, n)

    def get(self):
        results = []
        for doc_id, data in list(self._col._docs.items()):
            ok = True
            for field, op, value in self._filters:
                if op == "==" and data.get(field) != value:
                    ok = False
                    break
            if ok:
                results.append(_FakeSnap(doc_id, data, _FakeDocRef(self._col, doc_id)))
                if self._limit is not None and len(results) >= self._limit:
                    break
        return results


class _FakeCollection:
    def __init__(self):
        self._docs: dict[str, dict] = {}
        self._seq = 0

    def document(self, doc_id: str | None = None) -> _FakeDocRef:
        if doc_id is None:
            self._seq += 1
            doc_id = f"user-{self._seq}"
        return _FakeDocRef(self, str(doc_id))

    def where(self, field: str, op: str, value) -> _FakeQuery:
        return _FakeQuery(self).where(field, op, value)


class _FakeFirestoreClient:
    def __init__(self):
        self._cols: dict[str, _FakeCollection] = {}

    def collection(self, name: str) -> _FakeCollection:
        if name not in self._cols:
            self._cols[name] = _FakeCollection()
        return self._cols[name]


@pytest.fixture()
def db_session():
    return _FakeFirestoreClient()


@pytest.fixture()
def client(db_session, monkeypatch):
    monkeypatch.setenv("SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    monkeypatch.setattr(auth_module, "is_firebase_configured", lambda: True)
    monkeypatch.setattr(session_module, "get_firestore_client", lambda: db_session)
    monkeypatch.setattr(auth_module, "get_firestore_client", lambda: db_session)

    app = FastAPI()
    app.include_router(auth_router)

    with TestClient(app, follow_redirects=False) as test_client:
        yield test_client


def _create_user(db_session, email="ana@example.com", is_active=True, user_id="1"):
    doc = {
        "email": email,
        "name": "Ana",
        "avatar_url": None,
        "is_active": is_active,
    }
    db_session.collection("users").document(str(user_id)).set(doc)
    return SimpleNamespace(id=str(user_id), **doc)


def _session_cookie(user_id):
    return {SESSION_COOKIE_NAME: create_session_token(str(user_id))}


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