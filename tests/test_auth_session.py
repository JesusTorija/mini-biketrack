import os
import subprocess
import sys
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlparse

os.environ.setdefault("SESSION_SECRET", "test-secret-value-at-least-32-characters-long")
os.environ.setdefault("DATABASE_URL", "sqlite://")

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.session import create_session_token, read_session_token, SessionTokenError, set_session_cookie, clear_session_cookie, SESSION_TTL_SECONDS
from backend import auth, models

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base.metadata.create_all(bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


app = FastAPI()
app.include_router(auth.router)
app.dependency_overrides[get_db] = override_get_db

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
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield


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
    db = TestingSessionLocal()
    user = models.User(email="a@b.com", name="A", is_active=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_session_token(user.id)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 200
    data = r.json()
    assert data["id"] == user.id
    assert set(data.keys()) == {"id", "name", "email", "avatar_url", "connected_providers"}
    db.close()


def test_token_sub_999999_401():
    token = create_session_token(999999)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 401


def test_inactive_user_401():
    db = TestingSessionLocal()
    user = models.User(email="i@b.com", name="I", is_active=False)
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_session_token(user.id)
    r = client.get("/auth/me", cookies={"hc_session": token})
    assert r.status_code == 401
    db.close()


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
    db = TestingSessionLocal()
    user = models.User(email="a@b.com", name="A", is_active=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_session_token(user.id)
    r = client.get("/auth/google/callback?code=x&state=incorrecto", cookies={"hc_session": token, "hc_oauth_state": "something"}, follow_redirects=False)
    assert r.status_code in (400, 422)
    db.close()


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
