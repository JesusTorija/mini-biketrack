import os
import secrets
from datetime import datetime, timezone
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy.orm import Session

from .database import get_db
from .models import User

SESSION_SECRET = os.getenv("SESSION_SECRET")
if not SESSION_SECRET or len(SESSION_SECRET) < 32:
    raise RuntimeError("SESSION_SECRET must be set and at least 32 characters long")

SESSION_TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", "2592000"))
APP_ENV = os.getenv("APP_ENV", "production")
SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "true" if APP_ENV != "development" else "false").lower() == "true"
OAUTH_STATE_TTL_SECONDS = int(os.getenv("OAUTH_STATE_TTL_SECONDS", "600"))

SESSION_COOKIE_NAME = "hc_session"
OAUTH_STATE_COOKIE_NAME = "hc_oauth_state"

_session_serializer = URLSafeTimedSerializer(SESSION_SECRET, salt="hc-session")
_state_serializer = URLSafeTimedSerializer(SESSION_SECRET, salt="hc-oauth-state")


class SessionTokenError(Exception):
    pass


def create_session_token(user_id: int) -> str:
    now = int(datetime.now(timezone.utc).timestamp())
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + SESSION_TTL_SECONDS,
        "jti": secrets.token_urlsafe(16),
    }
    return _session_serializer.dumps(payload)


def read_session_token(token: str, max_age: int = SESSION_TTL_SECONDS) -> dict:
    try:
        data = _session_serializer.loads(token, max_age=max_age)
    except (BadSignature, SignatureExpired):
        raise SessionTokenError("invalid or expired session token")
    if not isinstance(data, dict):
        raise SessionTokenError("malformed payload")
    sub = data.get("sub")
    try:
        user_id = int(sub)
    except (TypeError, ValueError):
        raise SessionTokenError("invalid subject")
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


def set_session_cookie(response: Response, user_id: int) -> None:
    token = create_session_token(user_id)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=SESSION_COOKIE_SECURE,
        samesite="lax",
    )


def get_current_user(
    session_token: Annotated[str | None, Cookie(alias=SESSION_COOKIE_NAME)] = None,
    db: Annotated[Session, Depends(get_db)] = None,
) -> User:
    if not session_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    try:
        claims = read_session_token(session_token)
    except SessionTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    user = db.get(User, claims["user_id"])
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    return user


def create_oauth_state() -> str:
    return secrets.token_urlsafe(32)


def set_oauth_state_cookie(response: Response, state: str) -> None:
    token = _state_serializer.dumps({"state": state})
    response.set_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        value=token,
        max_age=OAUTH_STATE_TTL_SECONDS,
        httponly=True,
        secure=SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def consume_oauth_state(request: Request, response: Response, state: str | None) -> None:
    cookie = request.cookies.get(OAUTH_STATE_COOKIE_NAME)
    if not cookie:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state missing")
    try:
        data = _state_serializer.loads(cookie, max_age=OAUTH_STATE_TTL_SECONDS)
    except (BadSignature, SignatureExpired):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state invalid")
    if not isinstance(data, dict) or data.get("state") != state:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state mismatch")
    if state is None or not secrets.compare_digest(str(data.get("state")), str(state)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state mismatch")
    response.delete_cookie(key=OAUTH_STATE_COOKIE_NAME, path="/", httponly=True, secure=SESSION_COOKIE_SECURE, samesite="lax")
