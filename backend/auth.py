import os
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from datetime import datetime

from .database import get_db
from .models import User, OAuthAccount

router = APIRouter(prefix="/auth", tags=["Authentication"])

# --- CONFIGURACIÓN GOOGLE ---
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")

# --- CONFIGURACIÓN STRAVA ---
STRAVA_CLIENT_ID = os.getenv("STRAVA_CLIENT_ID")
STRAVA_CLIENT_SECRET = os.getenv("STRAVA_CLIENT_SECRET")
STRAVA_REDIRECT_URI = os.getenv("STRAVA_REDIRECT_URI", "http://localhost:8000/auth/strava/callback")


@router.get("/{provider}/login")
def oauth_login(provider: str, request: Request):
    """
    Gestiona el acceso:
    - Google: Inicio de sesión principal.
    - Strava: Conexión de servicio auxiliar (requiere sesión activa previa).
    """
    if provider == "google":
        url = (
            f"https://accounts.google.com/o/oauth2/v2/auth?"
            f"client_id={GOOGLE_CLIENT_ID}&redirect_uri={GOOGLE_REDIRECT_URI}&"
            f"response_type=code&scope=openid email profile"
        )
    elif provider == "strava":
        # Validar que el usuario ya esté logueado antes de permitir conectar Strava
        user_id = request.cookies.get("user_id")
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, 
                detail="Debes iniciar sesión con Google antes de conectar Strava"
            )
        
        scopes = "read,activity:read"
        url = (
            f"https://www.strava.com/oauth/authorize?"
            f"client_id={STRAVA_CLIENT_ID}&redirect_uri={STRAVA_REDIRECT_URI}&"
            f"response_type=code&approval_prompt=auto&scope={scopes}"
        )
    else:
        raise HTTPException(status_code=400, detail="Proveedor no soportado")
    
    return RedirectResponse(url)


@router.get("/google/callback")
async def google_callback(code: str, db: Session = Depends(get_db)):
    """Callback principal para el inicio de sesión con Google OAuth."""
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

    redirect = RedirectResponse(url="/", status_code=303)
    redirect.set_cookie(key="user_id", value=str(user.id), httponly=True, max_age=86400 * 30, samesite="lax")
    return redirect


@router.get("/strava/callback")
async def strava_callback(code: str, request: Request, db: Session = Depends(get_db)):
    """Callback de Strava: vincula la cuenta de Strava al usuario que tiene la sesión activa."""
    current_user_id = request.cookies.get("user_id")
    if not current_user_id:
        raise HTTPException(status_code=401, detail="Sesión no encontrada. Inicia sesión con Google primero.")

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
        expires_at = datetime.fromtimestamp(token_data.get("expires_at")) if token_data.get("expires_at") else None
        
        athlete = token_data.get("athlete", {})
        provider_user_id = str(athlete.get("id"))

    # Buscar si esta cuenta de Strava ya estaba registrada previamente
    oauth_acc = db.query(OAuthAccount).filter_by(provider="strava", provider_user_id=provider_user_id).first()

    if not oauth_acc:
        oauth_acc = OAuthAccount(
            user_id=int(current_user_id),
            provider="strava",
            provider_user_id=provider_user_id,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=expires_at,
        )
        db.add(oauth_acc)
    else:
        # Actualizar tokens y asegurar que apunta al usuario actual logueado
        oauth_acc.user_id = int(current_user_id)
        oauth_acc.access_token = access_token
        oauth_acc.refresh_token = refresh_token
        oauth_acc.expires_at = expires_at

    db.commit()

    return RedirectResponse(url="/", status_code=303)


# --- ENDPOINT DE VERIFICACIÓN DE SESIÓN (ME) ---
@router.get("/me")
def get_current_user(request: Request, db: Session = Depends(get_db)):
    """Devuelve los datos del usuario logado y sus servicios OAuth conectados."""
    user_id = request.cookies.get("user_id")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autenticado")
    
    user = db.query(User).filter(User.id == int(user_id)).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario no encontrado")
    
    # Consultar qué proveedores tiene vinculados en la tabla oauth_accounts
    oauth_accounts = db.query(OAuthAccount).filter_by(user_id=user.id).all()
    connected_providers = [acc.provider for acc in oauth_accounts]
    
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "avatar_url": user.avatar_url,
        "connected_providers": connected_providers,  # Ej: ['google', 'strava']
    }

@router.delete("/connections/{provider}")
def disconnect_provider(provider: str, request: Request, db: Session = Depends(get_db)):
    """Desvincula un servicio auxiliar (ej. strava) de la cuenta del usuario."""
    user_id = request.cookies.get("user_id")
    if not user_id:
        raise HTTPException(status_code=401, detail="No autenticado")
    
    # No permitimos desvincular Google si es el login principal (opcional de seguridad)
    if provider == "google":
        raise HTTPException(status_code=400, detail="No puedes desconectar la cuenta principal de Google")

    # Buscar y eliminar la cuenta OAuth asociada
    oauth_acc = db.query(OAuthAccount).filter_by(user_id=int(user_id), provider=provider).first()
    if not oauth_acc:
        raise HTTPException(status_code=404, detail="El servicio no está conectado")

    db.delete(oauth_acc)
    db.commit()
    
    return {"message": f"Servicio {provider} desconectado correctamente"}


# --- ENDPOINT DE CIERRE DE SESIÓN (LOGOUT) ---
@router.get("/logout")
def logout():
    """Elimina la cookie de sesión y redirige al usuario a la portada."""
    redirect = RedirectResponse(url="/", status_code=303)
    redirect.delete_cookie(key="user_id")
    return redirect


def _get_or_create_google_user(
    db: Session,
    provider_user_id: str,
    email: str,
    name: str,
    avatar_url: str,
    access_token: str,
):
    """Función auxiliar exclusiva para gestionar el alta/actualización del usuario por Google."""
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