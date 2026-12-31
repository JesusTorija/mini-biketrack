from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, HTMLResponse
from fastapi.encoders import jsonable_encoder
from fastapi.staticfiles import StaticFiles
from fastapi.concurrency import run_in_threadpool
from contextlib import asynccontextmanager
from concurrent.futures import ThreadPoolExecutor
import tempfile
import os
import json
import logging
import uuid
import pandas as pd

from .config import settings
from .auth import router as auth_router
from .profiles import router as profiles_router
from .simulations import router as simulations_router
from .fit_parser import FITRouteAnalyzer
from .gpx_parser import GPXRouteAnalyzer
from .physics_engine import CyclingPhysicsSimulator
from .schemas import SimulationConfig
from .simulate_service import process_simulation

logger = logging.getLogger(__name__)

_simulation_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="sim-")


def _resolve_cors_origins() -> list[str]:
    origins = list(settings.CORS_ORIGINS)
    if origins == ["*"]:
        if settings.APP_ENV == "development":
            return ["http://localhost:8000", "http://127.0.0.1:8000"]
        return []
    return origins


class _LazyCORSMiddleware:
    """Envuelve CORSMiddleware para no construir Settings (ni leer CORS) al importar.

    El origen se resuelve en el primer request, momento en que la configuración
    puede construirse sin bloquear el arranque.
    """

    def __init__(self, app, resolver):
        self.app = app
        self.resolver = resolver
        self._inner = None

    def _build(self):
        if self._inner is None:
            self._inner = CORSMiddleware(
                self.app,
                allow_origins=self.resolver(),
                allow_credentials=True,
                allow_methods=["*"],
                allow_headers=["*"],
            )
        return self._inner

    async def __call__(self, scope, receive, send):
        await self._build()(scope, receive, send)


@asynccontextmanager
async def _lifespan(app: FastAPI):
    try:
        yield
    finally:
        _simulation_executor.shutdown(wait=True)


app = FastAPI(
    title="Hors Catégorie - Cycling Physics Engine API",
    version="2.0.0",
    lifespan=_lifespan,
)

# CORS se añade aquí (sin acceder a settings) y se resuelve en el primer request.
app.add_middleware(_LazyCORSMiddleware, resolver=_resolve_cors_origins)


@app.middleware("http")
async def add_security_headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response

app.include_router(auth_router)
app.include_router(simulations_router)
app.include_router(profiles_router)



# Definir la ruta absoluta de la carpeta frontend
base_dir = os.path.dirname(os.path.abspath(__file__))
frontend_dir = os.path.join(base_dir, "..", "frontend")
static_files_dir = os.path.join(frontend_dir, "static")  # <- Apuntamos a frontend/static
index_path = os.path.join(frontend_dir, "index.html")

# Montar los archivos estáticos correctamente
if os.path.exists(static_files_dir):
    app.mount("/static", StaticFiles(directory=static_files_dir), name="static")

@app.get("/health")
def health_check():
    return {"status": "ok", "engine": "Hors Catégorie Physics Core v2.0"}

@app.get("/health/ready")
def health_ready():
    try:
        from .firebase_admin import get_firestore_client
        get_firestore_client().collection("users").limit(1).get()
        return {"status": "ready"}
    except Exception:
        raise HTTPException(status_code=503, detail="Firestore no disponible")

@app.get("/api/config")
async def get_configuration():
    """
    Devuelve solo la configuración pública (sin secretos) desde config.json.
    """
    try:
        with open(settings.config_path, "r", encoding="utf-8") as f:
            full = json.load(f)
    except Exception:
        full = {}

    public_keys = (
        "cyclist",
        "environment",
        "simulation_limits",
        "power_strategy",
        "inertia",
        "smooth_radius_1",
        "smooth_radius_2",
    )
    public = {key: full[key] for key in public_keys if key in full}

    public["firebase_configured"] = bool(
        os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
        or (os.getenv("FIREBASE_CLIENT_EMAIL") and os.getenv("FIREBASE_PRIVATE_KEY"))
    )

    firebase_public = {}
    firebase = full.get("firebase")
    if isinstance(firebase, dict):
        nested = firebase.get("public")
        if isinstance(nested, dict):
            firebase_public = nested
        elif any(key in firebase for key in ("apiKey", "authDomain", "projectId", "appId")):
            firebase_public = firebase
    if not firebase_public:
        firebase_public = dict(getattr(settings, "firebase_public_config", {}) or {})
    if firebase_public:
        public["firebase"] = {"public": firebase_public}

    return public

@app.post("/api/v1/simulate")
async def simulate_route(
    file: UploadFile = File(...),
    config_json: str = Form(...),
):
    filename = file.filename or ""
    ext = filename.split(".")[-1].lower() if "." in filename else ""
    if ext not in ["gpx", "fit"]:
        raise HTTPException(
            status_code=400,
            detail="Formato no soportado. Solo se admiten archivos .fit o .gpx",
        )

    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    file_bytes = await file.read()
    if len(file_bytes) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Archivo demasiado grande. Máximo {settings.MAX_UPLOAD_MB} MB",
        )

    header = file_bytes[:16]
    is_fit_header = len(header) >= 12 and header[8:12] == b".FIT"
    if ext == "gpx":
        if is_fit_header:
            raise HTTPException(
                status_code=422,
                detail="El archivo tiene extensión .gpx pero contiene un binario .FIT",
            )
        stripped = file_bytes.lstrip(b"\xef\xbb\xbf \t\r\n")
        if not stripped.startswith(b"<"):
            raise HTTPException(
                status_code=422,
                detail="El archivo .gpx no parece un XML válido",
            )

    # Persistir una copia de la ruta subida para poder recalcular la simulación al abrirla
    # desde las simulaciones guardadas (routeStoragePath + config).
    storage_path = None
    try:
        storage_dir = settings.ROUTE_STORAGE_DIR
        os.makedirs(storage_dir, exist_ok=True)
        safe_name = os.path.basename(filename) or "route"
        storage_name = f"{uuid.uuid4().hex}_{safe_name}"
        storage_path = os.path.join(storage_dir, storage_name)
        with open(storage_path, "wb") as storage_file:
            storage_file.write(file_bytes)
    except Exception as storage_exc:
        logger.warning("No se pudo almacenar la ruta para recálculo posterior: %s", storage_exc)

    try:
        config_dict = json.loads(config_json)
    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Error validando la configuración: {str(exc)}",
        ) from exc

    try:
        smooth_radius_1 = (
            settings.simulation_limits.get("smooth_radius_1", 50.0)
            if hasattr(settings, "simulation_limits")
            else 50.0
        )
    except Exception:
        smooth_radius_1 = 50.0

    try:
        result = await run_in_threadpool(
            process_simulation,
            file_bytes,
            filename,
            config_dict,
            smooth_radius_1,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    result["routeStoragePath"] = storage_path
    return JSONResponse(content=jsonable_encoder(result))

@app.get("/", response_class=HTMLResponse)
async def serve_index():
    """
    Sirve la interfaz principal en HTML usando rutas absolutas.
    """
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse(content=f"<h1>Error: No se encontró el archivo en {index_path}</h1>", status_code=404)

# Definir la ruta de la carpeta tracks (en la raíz del proyecto)
tracks_dir = os.path.join(base_dir, "..", "tracks")

if os.path.exists(tracks_dir):
    app.mount("/tracks", StaticFiles(directory=tracks_dir), name="tracks")

@app.get("/api/v1/examples")
def list_examples():
    """Devuelve la lista de archivos de ejemplo disponibles en la carpeta tracks."""
    if os.path.exists(tracks_dir):
        files = [f for f in os.listdir(tracks_dir) if f.lower().endswith(('.gpx', '.fit'))]
        return {"examples": files}
    return {"examples": []}
