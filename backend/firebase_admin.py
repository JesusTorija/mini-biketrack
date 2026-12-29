"""Lazy Firebase Admin SDK integration used by the backend authentication routes."""

from __future__ import annotations

import inspect
import logging
import os
from typing import Any

logger = logging.getLogger(__name__)


class FirebaseAuthError(Exception):
    """Raised when Firebase credentials are missing or a token is invalid."""


_app = None


def _load_credentials():
    from google.oauth2 import service_account

    cred_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
    if cred_path:
        return service_account.Credentials.from_service_account_file(cred_path)

    email = os.getenv("FIREBASE_CLIENT_EMAIL")
    private_key = os.getenv("FIREBASE_PRIVATE_KEY", "").replace("\\n", "\n")
    if email and private_key:
        project_id = os.getenv("FIREBASE_PROJECT_ID") or os.getenv("GOOGLE_CLOUD_PROJECT")
        return service_account.Credentials.from_service_account_info(
            {
                "type": "service_account",
                "project_id": project_id,
                "private_key_id": os.getenv("FIREBASE_PRIVATE_KEY_ID", ""),
                "client_email": email,
                "private_key": private_key,
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        )
    return None


def is_firebase_configured() -> bool:
    if _app is not None:
        return True
    if os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
        return True
    return bool(os.getenv("FIREBASE_CLIENT_EMAIL") and os.getenv("FIREBASE_PRIVATE_KEY"))



def get_firestore_client():
    _ensure_app()
    from firebase_admin import firestore as fb_firestore
    return fb_firestore.client()

def _ensure_app():
    global _app
    if _app is not None:
        return _app

    try:
        import firebase_admin
        from firebase_admin import credentials as fb_credentials

        creds = _load_credentials()
        if creds is None:
            raise FirebaseAuthError("Firebase Admin credentials are not configured")

        init_params = inspect.signature(firebase_admin.initialize_app).parameters
        init_kwargs = {"credential": creds} if "credential" in init_params else {"credentials": creds}

        project_id = (
            getattr(creds, "project_id", None)
            or os.getenv("FIREBASE_PROJECT_ID")
            or os.getenv("GOOGLE_CLOUD_PROJECT")
        )
        if project_id:
            init_kwargs["options"] = {"projectId": project_id}

        _app = firebase_admin.initialize_app(**init_kwargs)
        return _app
    except FirebaseAuthError:
        logger.error("Firebase Admin credentials are not configured")
        raise
    except Exception as exc:
        logger.error("Firebase Admin SDK initialization failed")
        raise FirebaseAuthError("Firebase Admin SDK is not available") from exc


def create_custom_token(uid: str) -> str:
    from firebase_admin import auth as fb_auth

    app = _ensure_app()
    token = fb_auth.create_custom_token(uid, app=app)
    if isinstance(token, (bytes, bytearray)):
        return token.decode("utf-8")
    return str(token)


def verify_id_token(id_token: str) -> dict[str, Any]:
    from firebase_admin import auth as fb_auth

    app = _ensure_app()
    try:
        claims = fb_auth.verify_id_token(id_token, app=app)
    except Exception as exc:
        raise FirebaseAuthError("Invalid Firebase ID token") from exc
    if not isinstance(claims, dict):
        raise FirebaseAuthError("Invalid Firebase ID token")
    return claims


def firebase_uid_to_user_id(uid: Any) -> int | None:
    try:
        return int(uid)
    except (TypeError, ValueError):
        return None