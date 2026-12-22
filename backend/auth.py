import os
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from .database import get_db
from .models import User, OAuthAccount
from .session import (
    get_current_user,
    set_session_cookie,
    clear_session_cookie,
    create_oauth_state,
    set_oauth_state_cookie,
    consume_oauth_state,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])

GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")

STRAVA_CLIENT_ID = os.getenv("STRAVA_CLIENT_ID")
STRAVA_CLIENT_SECRET = os.getenv("STRAVA_CLIENT_SECRET")
STRAVA_REDIRECT_URI = os.getenv("STRAVA_REDIRECT_URI", "http://localhost:8000/auth/strava/callback")


@router.get("/google/login")
def google_login():
    state = create_oauth_state()
    url = (
        f"https://accounts.google.com/o/oauth2/v2/auth?"
        f"client_id={GOOGLE_CLIENT_ID}&redirect_uri={GOOGLE_REDIRECT_URI}&"
        f"response_type=code&scope=openid email profile&state={state}"
    )
    redirect = RedirectResponse(url=url, status_code=303)
    set_oauth_state_cookie(redirect, state)
    return redirect


@router.get("/google/callback")
async def google_callback(code: str, state: str = None, request: Request = None, response: Response = None, db: Session = Depends(get_db)):
    redirect = RedirectResponse(url="/", status_code=303)
    consume_oauth_state(request, redirect, state)
    async with httpx.AsyncClient() as client:
        token_res = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "redirect_uri": GOOGLE_REDIRECT_URI,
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
        db=db,
        provider_user_id=str(provider_user_id),
        email=email,
        name=name,
        avatar_url=avatar_url,
        access_token=access_token,
    )
    set_session_cookie(redirect, user.id)
    return redirect


@router.get("/strava/login")
def strava_login(current_user: User = Depends(get_current_user)):
    state = create_oauth_state()
    scopes = "read,activity:read"
    url = (
        f"https://www.strava.com/oauth/authorize?"
        f"client_id={STRAVA_CLIENT_ID}&redirect_uri={STRAVA_REDIRECT_URI}&"
        f"response_type=code&approval_prompt=auto&scope={scopes}&state={state}"
    )
    redirect = RedirectResponse(url=url, status_code=303)
    set_oauth_state_cookie(redirect, state)
    return redirect


@router.get("/strava/callback")
async def strava_callback(code: str, state: str = None, request: Request = None, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    redirect = RedirectResponse(url="/", status_code=303)
    consume_oauth_state(request, redirect, state)
    async with httpx.AsyncClient() as client:
        token_res = await client.post(
            "https://www.strava.com/oauth/token",
            data={
                "client_id": STRAVA_CLIENT_ID,
                "client_secret": STRAVA_CLIENT_SECRET,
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
    oauth_acc = db.query(OAuthAccount).filter_by(provider="strava", provider_user_id=provider_user_id).first()
    if not oauth_acc:
        oauth_acc = OAuthAccount(
            user_id=current_user.id,
            provider="strava",
            provider_user_id=provider_user_id,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=expires_at,
        )
        db.add(oauth_acc)
    else:
        oauth_acc.user_id = current_user.id
        oauth_acc.access_token = access_token
        oauth_acc.refresh_token = refresh_token
        oauth_acc.expires_at = expires_at
    db.commit()
    return redirect


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    oauth_accounts = db.query(OAuthAccount).filter_by(user_id=current_user.id).all()
    connected_providers = [acc.provider for acc in oauth_accounts]
    return {
        "id": current_user.id,
        "name": current_user.name,
        "email": current_user.email,
        "avatar_url": current_user.avatar_url,
        "connected_providers": connected_providers,
    }


@router.delete("/connections/{provider}")
def disconnect_provider(provider: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if provider == "google":
        raise HTTPException(status_code=400, detail="No puedes desconectar la cuenta principal de Google")
    oauth_acc = db.query(OAuthAccount).filter_by(user_id=current_user.id, provider=provider).first()
    if not oauth_acc:
        raise HTTPException(status_code=404, detail="El servicio no está conectado")
    db.delete(oauth_acc)
    db.commit()
    return {"message": f"Servicio {provider} desconectado correctamente"}


@router.get("/logout")
def logout():
    redirect = RedirectResponse(url="/", status_code=303)
    clear_session_cookie(redirect)
    redirect.headers["Cache-Control"] = "no-store"
    redirect.headers["Pragma"] = "no-cache"
    return redirect


def _get_or_create_google_user(db, provider_user_id, email, name, avatar_url, access_token):
    oauth_acc = db.query(OAuthAccount).filter_by(provider="google", provider_user_id=provider_user_id).first()
    if oauth_acc:
        oauth_acc.access_token = access_token
        db.commit()
        return oauth_acc.user
    user = db.query(User).filter_by(email=email).first()
    if not user:
        user = User(email=email, name=name, avatar_url=avatar_url)
        db.add(user)
        db.commit()
        db.refresh(user)
    new_oauth = OAuthAccount(
        user_id=user.id,
        provider="google",
        provider_user_id=provider_user_id,
        access_token=access_token,
    )
    db.add(new_oauth)
    db.commit()
    return user
