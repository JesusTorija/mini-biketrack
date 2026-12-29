import os
import subprocess
import sys
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlparse

os.environ.setdefault("SESSION_SECRET", "test-secret-value-at-least-32-characters-long")

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import auth, session as session_module
from backend.session import (
    SESSION_TTL_SECONDS,
    SessionTokenError,
    clear_session_cookie,
    create_session_token,
    read_session_token,
    set_session_cookie,
)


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

    def where(self, field: str, op: str, value) -> "_FakeQuery":
        return _FakeQuery(self).where(field, op, value)


class _FakeFirestoreClient:
    def __init__(self):
        self._cols: dict[str, _FakeCollection] = {}

    def collection(self, name: str) -> _FakeCollection:
        if name not in self._cols:
            self._cols[name] = _FakeCollection()
        return self._cols[name]


_FAKE_DB = _FakeFirestoreClient()
session_module.get_firestore_client = lambda: _FAKE_DB
auth.get_firestore_client = lambda: _FAKE_DB

app = FastAPI()
app.include_router(auth.router)

client = TestClient(app)

REPO_ROOT = Path(__file__).resolve().parents[1]


def _google_state_login():
    with TestClient(app) as c:
        r = c.get("/auth/google/login", follow_redirects=False)
        assert r.status_code == 303
        jar = SimpleCookie()
        jar.load(r.headers.get("set-cookie", ""))
        state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
        return jar["hc_oauth_state"].value, state


def _session_cookie_header(app_env):
    code = (
        "from fastapi.responses import Response\n"
        "from backend.session import set_session_cookie\n"
        "resp = Response()\n"
        "set_session_cookie(resp, 1)\n"
        "print(resp.headers['set-cookie'])\n"
    )
    env = os.environ.copy()
    env.pop("SESSION_COOKIE_SECURE", None)
    env.update(
        {
            "APP_ENV": app_env,
            "SESSION_SECRET": "test-secret-value-at-least-32-characters-long",
            "DATABASE_URL": "sqlite://",
        }
    )
    env["PYTHONPATH"] = str(REPO_ROOT) + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


@pytest.fixture(autouse=True)
def clean_db():
    _FAKE_DB._cols.clear()
    yield
    _FAKE_DB._cols.clear()

def test_me_no_cookie_401():
    r = client.get("/auth/me")
    assert r.status_code == 401


def test_me_old_user_id_cookie_401():
    r = client.get("/auth/me", cookies={"user_id": "1"})
    assert r.status_code == 401


def test_me_garbage_hc_session_401():
    r = client.get("/auth/me", cookies={"hc_session": "garbage"})
    assert r.status_code == 401


def test_me_valid_token_200():
    user_id = "101"
    _FAKE_DB.collection("users").document(user_id).set(
        {"email": "a@b.com", "name": "A", "avatar_url": None, "is_active": True}
    )
    token = create_session_token(user_id)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 200
    data = r.json()
    assert data["id"] == user_id
    assert set(data.keys()) == {"id", "name", "email", "avatar_url", "providers"}


def test_token_sub_999999_401():
    token = create_session_token(999999)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 401


def test_inactive_user_401():
    user_id = "user-i"
    _FAKE_DB.collection("users").document(user_id).set(
        {"email": "i@b.com", "name": "I", "avatar_url": None, "is_active": False}
    )
    token = create_session_token(user_id)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 401


def test_read_session_token_negative_max_age():
    token = create_session_token(1)
    with pytest.raises(SessionTokenError):
        read_session_token(token, max_age=-1)


def test_set_clear_cookie_flags():
    from fastapi.responses import Response
    resp = Response()
    set_session_cookie(resp, 1)
    sc = resp.headers.get("set-cookie", "")
    assert "HttpOnly" in sc
    assert "SameSite=lax" in sc or "samesite=lax" in sc.lower()
    assert "Path=/" in sc
    assert f"Max-Age={SESSION_TTL_SECONDS}" in sc
    resp2 = Response()
    clear_session_cookie(resp2)
    sc2 = resp2.headers.get("set-cookie", "")
    assert "Max-Age=0" in sc2 or "expires" in sc2.lower()


def test_google_login_sets_state_and_redirects():
    r = client.get("/auth/google/login", follow_redirects=False)
    assert r.status_code == 303
    assert "state=" in r.headers.get("location", "")
    assert "hc_oauth_state" in r.headers.get("set-cookie", "")


def test_google_callback_wrong_state_400():
    user_id = "user-a"
    _FAKE_DB.collection("users").document(user_id).set(
        {"email": "a@b.com", "name": "A", "avatar_url": None, "is_active": True}
    )
    token = create_session_token(user_id)
    r = client.get("/auth/google/callback?code=x&state=incorrecto", cookies={"hc_session": token, "hc_oauth_state": "something"}, follow_redirects=False)
    assert r.status_code in (400, 422)


def test_google_callback_sin_cookie_state_400():
    with TestClient(app) as c:
        r = c.get("/auth/google/callback?code=x", follow_redirects=False)
    assert r.status_code == 400


def test_google_callback_cookie_valida_state_distinto_400():
    state_cookie, state = _google_state_login()
    with TestClient(app) as c:
        r = c.get(
            "/auth/google/callback",
            params={"code": "x", "state": f"{state}-otro"},
            cookies={"hc_oauth_state": state_cookie},
            follow_redirects=False,
        )
    assert r.status_code == 400


@pytest.mark.parametrize(
    ("app_env", "expected_secure"),
    [("production", True), ("staging", True), ("development", False)],
)
def test_session_cookie_secure_segun_app_env(app_env, expected_secure):
    header = _session_cookie_header(app_env)
    assert ("Secure" in header) is expected_secure
    assert "HttpOnly" in header
    assert "samesite=lax" in header.lower()


def test_logout_cache_control_no_store():
    r = client.get("/auth/logout", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers.get("cache-control", "").lower() == "no-store"
    cleared = r.headers.get("set-cookie", "")
    assert "hc_session" in cleared
    assert "Max-Age=0" in cleared
