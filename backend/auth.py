from fastapi import status
import logging

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse

from .config import settings
from .firebase_admin import (
    FirebaseAuthError,
    create_custom_token,
    firebase_uid_to_user_id,
    is_firebase_configured,
    verify_id_token,
)
from types import SimpleNamespace
from .firebase_admin import get_firestore_client
from .session import (
    get_current_user,
    set_session_cookie,
    clear_session_cookie,
    create_oauth_state,
    set_oauth_state_cookie,
    consume_oauth_state,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.get("/google/login")
def google_login():
    state = create_oauth_state()
    url = (
        f"https://accounts.google.com/o/oauth2/v2/auth?"
        f"client_id={settings.GOOGLE_CLIENT_ID}&redirect_uri={settings.GOOGLE_REDIRECT_URI}&"
        f"response_type=code&scope=openid email profile&state={state}"
    )
    redirect = RedirectResponse(url=url, status_code=303)
    set_oauth_state_cookie(redirect, state)
    return redirect


@router.get("/google/callback")
async def google_callback(code: str, state: str = None, request: Request = None, response: Response = None):
    redirect = RedirectResponse(url="/", status_code=303)
    consume_oauth_state(request, redirect, state)
    async with httpx.AsyncClient() as client:
        token_res = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": settings.GOOGLE_REDIRECT_URI,
                "grant_type": "authorization_code",
            },
        )
        if token_res.status_code != 200:
            raise HTTPException(status_code=400, detail="Fallo al autenticar con Google")
        token_data = token_res.json()
        access_token = token_data.get("access_token")
        user_res = await client.get(
            "https://www.googleapis.com/oauth2/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        user_info = user_res.json()
    email = user_info.get("email")
    provider_user_id = user_info.get("id")
    name = user_info.get("name")
    avatar_url = user_info.get("picture")
    if not email:
        raise HTTPException(status_code=400, detail="Google no proporcionó un email válido")
    user = _get_or_create_google_user(
        provider_user_id=str(provider_user_id),
        email=email,
        name=name,
        avatar_url=avatar_url,
        access_token=access_token,
    )
    set_session_cookie(redirect, user.id)
    return redirect


@router.get("/strava/login")
def strava_login(current_user: SimpleNamespace = Depends(get_current_user)):
    state = create_oauth_state()
    scopes = "read,activity:read"
    url = (
        f"https://www.strava.com/oauth/authorize?"
        f"client_id={settings.STRAVA_CLIENT_ID}&redirect_uri={settings.STRAVA_REDIRECT_URI}&"
        f"response_type=code&approval_prompt=auto&scope={scopes}&state={state}"
    )
    redirect = RedirectResponse(url=url, status_code=303)
    set_oauth_state_cookie(redirect, state, user_id=str(current_user.id))
    return redirect


@router.get("/strava/callback")
async def strava_callback(code: str, state: str = None, request: Request = None):
    redirect = RedirectResponse(url="/", status_code=303)
    oauth_user_id = consume_oauth_state(request, redirect, state)
    if not oauth_user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth user missing")
    async with httpx.AsyncClient() as client:
        token_res = await client.post(
            "https://www.strava.com/oauth/token",
            data={
                "client_id": settings.STRAVA_CLIENT_ID,
                "client_secret": settings.STRAVA_CLIENT_SECRET,
                "code": code,
                "grant_type": "authorization_code",
            },
        )
        if token_res.status_code != 200:
            raise HTTPException(status_code=400, detail="Fallo al autenticar con Strava")
        token_data = token_res.json()
        access_token = token_data.get("access_token")
        refresh_token = token_data.get("refresh_token")
        expires_at = None
        if token_data.get("expires_at"):
            from datetime import datetime
            expires_at = datetime.fromtimestamp(token_data.get("expires_at"))
        athlete = token_data.get("athlete", {})
        provider_user_id = str(athlete.get("id"))
    db = get_firestore_client()
    oauth_ref = db.collection("oauth_accounts").document(_oauth_doc_id("strava", provider_user_id))
    payload = {
        "user_id": oauth_user_id,
        "provider": "strava",
        "provider_user_id": provider_user_id,
        "access_token": token_data.get("access_token"),
    }
    if token_data.get("refresh_token"):
        payload["refresh_token"] = token_data.get("refresh_token")
    oauth_ref.set(payload, merge=True)
    return redirect



@router.get("/logout")
def logout():
    redirect = RedirectResponse(url="/", status_code=303)
    clear_session_cookie(redirect)
    redirect.headers["Cache-Control"] = "no-store"
    redirect.headers["Pragma"] = "no-cache"
    return redirect


@router.get("/me")
def get_me(current_user: SimpleNamespace = Depends(get_current_user)):
    return _public_user(current_user)


@router.get("/firebase-custom-token")
def firebase_custom_token(current_user: SimpleNamespace = Depends(get_current_user)):
    if not is_firebase_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Firebase no configurado",
        )
    try:
        token = create_custom_token(str(current_user.id))
    except FirebaseAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    return {"customToken": token, "uid": str(current_user.id)}


@router.post("/firebase-verify")
async def firebase_verify(request: Request):
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado",
        )
    id_token = auth_header.split(" ", 1)[1].strip()
    if not id_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado",
        )
    try:
        claims = verify_id_token(id_token)
    except FirebaseAuthError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido",
        )

    user_id = firebase_uid_to_user_id(claims.get("uid"))
    db = get_firestore_client()
    snap = db.collection("users").document(str(user_id)).get() if user_id is not None else None
    if not snap or not snap.exists:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado",
        )
    user = _user_from_doc(snap.id, snap.to_dict())
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado",
        )

    response = JSONResponse(_public_user(user))
    set_session_cookie(response, user.id)
    return response


@router.post("/disconnect/{provider}")
def disconnect_provider(
    provider: str,
    current_user: SimpleNamespace = Depends(get_current_user),
):
    db = get_firestore_client()
    snaps = (
        db.collection("oauth_accounts")
        .where("user_id", "==", str(current_user.id))
        .where("provider", "==", provider)
        .get()
    )
    for snap in snaps:
        snap.reference.delete()
    return {"disconnected": provider}


def _oauth_doc_id(provider: str, provider_user_id: str) -> str:
    return f"{provider}_{provider_user_id}"


def _user_from_doc(doc_id: str, data: dict | None) -> SimpleNamespace:
    d = data or {}
    return SimpleNamespace(
        id=doc_id,
        email=d.get("email"),
        name=d.get("name"),
        avatar_url=d.get("avatar_url"),
        is_active=d.get("is_active", True),
    )


def _public_user(user: SimpleNamespace) -> dict:
    db = get_firestore_client()
    snaps = (
        db.collection("oauth_accounts")
        .where("user_id", "==", str(user.id))
        .get()
    )
    providers = [
        (s.to_dict() or {}).get("provider")
        for s in snaps
        if (s.to_dict() or {}).get("provider")
    ]
    return {
        "id": str(user.id),
        "name": user.name,
        "email": user.email,
        "avatar_url": user.avatar_url,
        "providers": sorted(set(providers)),
    }


def _get_or_create_google_user(provider_user_id, email, name, avatar_url, access_token):
    db = get_firestore_client()
    oauth_id = _oauth_doc_id("google", str(provider_user_id))
    oauth_ref = db.collection("oauth_accounts").document(oauth_id)
    oauth_snap = oauth_ref.get()

    if oauth_snap.exists:
        oauth_data = oauth_snap.to_dict() or {}
        oauth_ref.set({"access_token": access_token}, merge=True)
        user_id = str(oauth_data.get("user_id", ""))
        if user_id:
            user_snap = db.collection("users").document(user_id).get()
            if user_snap.exists:
                return _user_from_doc(user_snap.id, user_snap.to_dict())

    user_doc_id = None
    user_data = None
    if email:
        matches = db.collection("users").where("email", "==", email).limit(1).get()
        if matches:
            user_doc_id = matches[0].id
            user_data = matches[0].to_dict() or {}

    if user_doc_id is None:
        user_ref = db.collection("users").document()
        user_doc_id = user_ref.id
        user_data = {
            "email": email,
            "name": name,
            "avatar_url": avatar_url,
            "is_active": True,
        }
        user_ref.set(user_data)

    oauth_ref.set(
        {
            "user_id": user_doc_id,
            "provider": "google",
            "provider_user_id": str(provider_user_id),
            "access_token": access_token,
        },
        merge=True,
    )
    return _user_from_doc(user_doc_id, user_data)
