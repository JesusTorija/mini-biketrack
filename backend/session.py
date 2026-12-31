import os
import secrets
from datetime import datetime, timezone
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from types import SimpleNamespace
from .firebase_admin import get_firestore_client

SESSION_COOKIE_NAME = "hc_session"
OAUTH_STATE_COOKIE_NAME = "hc_oauth_state"

SESSION_TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", "2592000"))
OAUTH_STATE_TTL_SECONDS = int(os.getenv("OAUTH_STATE_TTL_SECONDS", "600"))

_serializer_secret = None
_session_serializer = None
_state_serializer = None


class SessionTokenError(Exception):
    pass


def _load_secret() -> str:
    value = os.getenv("SESSION_SECRET")
    if not value or len(value) < 32:
        raise RuntimeError("SESSION_SECRET must be set and at least 32 characters long")
    return value


def _serializers():
    global _serializer_secret, _session_serializer, _state_serializer
    secret = _load_secret()
    if _session_serializer is None or _serializer_secret != secret:
        _session_serializer = URLSafeTimedSerializer(secret, salt="hc-session")
        _state_serializer = URLSafeTimedSerializer(secret, salt="hc-oauth-state")
        _serializer_secret = secret
    return _session_serializer, _state_serializer


def _cookie_secure() -> bool:
    app_env = os.getenv("APP_ENV", "production")
    return os.getenv("SESSION_COOKIE_SECURE", "true" if app_env != "development" else "false").lower() == "true"


def create_session_token(user_id: int | str) -> str:
    now = int(datetime.now(timezone.utc).timestamp())
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + SESSION_TTL_SECONDS,
        "jti": secrets.token_urlsafe(16),
    }
    return _serializers()[0].dumps(payload)


def read_session_token(token: str, max_age: int | None = None) -> dict:
    if max_age is None:
        max_age = SESSION_TTL_SECONDS
    try:
        data = _serializers()[0].loads(token, max_age=max_age)
    except (BadSignature, SignatureExpired):
        raise SessionTokenError("invalid or expired session token")
    if not isinstance(data, dict):
        raise SessionTokenError("malformed payload")
    sub = data.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        raise SessionTokenError("invalid subject")
    user_id = sub.strip()
    jti = data.get("jti")
    if not jti:
        raise SessionTokenError("missing jti")
    exp = data.get("exp")
    iat = data.get("iat")
    now = int(datetime.now(timezone.utc).timestamp())
    if not isinstance(exp, int) or exp <= now:
        raise SessionTokenError("expired token")
    if not isinstance(iat, int):
        raise SessionTokenError("invalid iat")
    return {"user_id": user_id, "jti": str(jti), "iat": iat, "exp": exp}


def set_session_cookie(response: Response, user_id: int | str) -> None:
    token = create_session_token(user_id)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=_cookie_secure(),
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=_cookie_secure(),
        samesite="lax",
    )


def get_current_user(
    session_token: Annotated[str | None, Cookie(alias=SESSION_COOKIE_NAME)] = None,
) -> SimpleNamespace:
    if not session_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    try:
        claims = read_session_token(session_token)
    except SessionTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    user_id = str(claims.get("sub") or claims.get("user_id") or "").strip()
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    snap = get_firestore_client().collection("users").document(user_id).get()
    if not snap.exists:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    data = snap.to_dict() or {}
    if not data.get("is_active", True):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    return SimpleNamespace(
        id=snap.id,
        email=data.get("email"),
        name=data.get("name"),
        avatar_url=data.get("avatar_url"),
        is_active=data.get("is_active", True),
    )

def create_oauth_state() -> str:
    return secrets.token_urlsafe(32)


def set_oauth_state_cookie(response: Response, state: str, user_id: str | None = None) -> None:
    payload = {"state": state}
    if user_id is not None:
        payload["user_id"] = str(user_id)
    token = _serializers()[1].dumps(payload)
    response.set_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        value=token,
        max_age=OAUTH_STATE_TTL_SECONDS,
        httponly=True,
        secure=_cookie_secure(),
        samesite="lax",
        path="/",
    )


def consume_oauth_state(request: Request, response: Response, state: str | None) -> str | None:
    cookie = request.cookies.get(OAUTH_STATE_COOKIE_NAME)
    if not cookie:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state missing")
    try:
        data = _serializers()[1].loads(cookie, max_age=OAUTH_STATE_TTL_SECONDS)
    except (BadSignature, SignatureExpired):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state invalid")
    if not isinstance(data, dict) or data.get("state") != state:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state mismatch")
    if state is None or not secrets.compare_digest(str(data.get("state")), str(state)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state mismatch")
    response.delete_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=_cookie_secure(),
        samesite="lax",
    )
    user_id = data.get("user_id")
    return str(user_id) if user_id is not None else None
