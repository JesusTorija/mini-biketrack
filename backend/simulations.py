"""CRUD de simulaciones guardadas en Firestore."""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .firebase_admin import firebase_uid_to_user_id, verify_id_token
from .session import get_current_user
from .simulate_service import process_simulation

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/simulations", tags=["simulations"])

COLLECTION = "simulations"


class SimulationCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    routeName: str | None = None
    routeStoragePath: str | None = None
    routeSha256: str | None = None
    distanceKm: float | None = None
    elevationGainM: float | None = None
    timeSeconds: float | None = None
    avgSpeedKmh: float | None = None
    tss: float | None = None
    summary: dict[str, Any] | None = None
    config: dict[str, Any] | None = None
    resultSummary: dict[str, Any] | None = None
    schemaVersion: int = 1


class SimulationPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    routeName: str | None = None
    routeStoragePath: str | None = None
    distanceKm: float | None = None
    elevationGainM: float | None = None
    timeSeconds: float | None = None
    avgSpeedKmh: float | None = None
    tss: float | None = None
    summary: dict[str, Any] | None = None
    config: dict[str, Any] | None = None
    resultSummary: dict[str, Any] | None = None
    schemaVersion: int | None = None


def _firestore():
    from firebase_admin import firestore as fb_firestore

    return fb_firestore.client()


def _uid_from_request(
    authorization: str | None = Header(default=None),
) -> str:
    # Intentar Bearer Firebase ID token
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            claims = verify_id_token(token)
        except Exception:
            raise HTTPException(status_code=401, detail="No autenticado")
        uid = claims.get("uid")
        if uid is None:
            raise HTTPException(status_code=401, detail="No autenticado")
        return str(uid)
    # Fallback: sesión firmada (cookie) -> uid = str(user.id)
    # get_current_user es dependencia; manejado aparte
    raise HTTPException(status_code=401, detail="No autenticado")


def _resolve_uid(request_user_id: int | None, authorization: str | None) -> str:
    if authorization and authorization.lower().startswith("bearer "):
        return _uid_from_request(authorization)
    if request_user_id is not None:
        return str(request_user_id)
    raise HTTPException(status_code=401, detail="No autenticado")


@router.get("")
def list_simulations(
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    coll = db.collection("users").document(uid).collection(COLLECTION)
    docs = coll.order_by("updatedAt", direction="DESCENDING").limit(50).stream()
    items = []
    for d in docs:
        data = d.to_dict() or {}
        data["id"] = d.id
        items.append(data)
    return {"simulations": items}


@router.post("", status_code=201)
def create_simulation(
    payload: SimulationCreate,
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    now = datetime.now(timezone.utc)
    data = payload.model_dump(exclude_none=True)
    data["createdAt"] = now
    data["updatedAt"] = now
    ref = db.collection("users").document(uid).collection(COLLECTION).document()
    ref.set(data)
    data["id"] = ref.id
    return data


@router.get("/{sim_id}")
async def get_simulation(
    sim_id: str,
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    doc = db.collection("users").document(uid).collection(COLLECTION).document(sim_id).get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="No encontrado")
    data = doc.to_dict() or {}
    data["id"] = doc.id

    route_storage_path = data.get("routeStoragePath")
    config = data.get("config")

    if route_storage_path and config and os.path.exists(route_storage_path):
        try:
            with open(route_storage_path, "rb") as route_file:
                route_bytes = route_file.read()
        except OSError:
            route_bytes = None

        if route_bytes is not None:
            filename = os.path.basename(route_storage_path) or "route"
            smooth_radius_1 = (config or {}).get("smooth_radius_1", 500.0)
            try:
                result = await run_in_threadpool(
                    process_simulation,
                    route_bytes,
                    filename,
                    config,
                    smooth_radius_1,
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except Exception as exc:
                logger.exception("Error recalculando simulación %s", sim_id)
                raise HTTPException(status_code=500, detail="Error al recalcular la simulación") from exc

            sim = result.get("simulation", {}) or {}
            summary = result.get("summary") or data.get("summary") or {}
            data.update(
                {
                    "success": True,
                    "filename": result.get("filename", filename),
                    "routeName": data.get("routeName") or filename,
                    "summary": summary,
                    "simulation": sim,
                    "real_telemetry_metrics": result.get("real_telemetry_metrics"),
                    "points": result.get("points"),
                    "telemetry_records": result.get("telemetry_records"),
                }
            )
            return data

    # Sin ruta almacenada o archivo ya no disponible: devolver los datos
    # almacenados tal cual (compatibilidad con simulaciones guardadas antes)
    # en lugar de fallar o renderizar un dashboard vacío.
    data.setdefault("recalculationUnavailable", True)
    return data


@router.get("/{sim_id}/route")
def download_simulation_route(
    sim_id: str,
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    doc = db.collection("users").document(uid).collection(COLLECTION).document(sim_id).get()
    if not doc.exists:
        raise HTTPException(status_code=404, detail="No encontrado")
    data = doc.to_dict() or {}

    route_storage_path = data.get("routeStoragePath")
    if not route_storage_path or not os.path.exists(route_storage_path):
        raise HTTPException(status_code=404, detail="Archivo de ruta no disponible")

    filename = os.path.basename(route_storage_path) or "route"
    return FileResponse(path=route_storage_path, filename=filename, media_type="application/octet-stream")


@router.patch("/{sim_id}")
def patch_simulation(
    sim_id: str,
    payload: SimulationPatch,
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    ref = db.collection("users").document(uid).collection(COLLECTION).document(sim_id)
    if not ref.get().exists:
        raise HTTPException(status_code=404, detail="No encontrado")
    updates = payload.model_dump(exclude_none=True)
    updates["updatedAt"] = datetime.now(timezone.utc)
    ref.update(updates)
    data = ref.get().to_dict() or {}
    data["id"] = ref.id
    return data


@router.delete("/{sim_id}", status_code=204)
def delete_simulation(
    sim_id: str,
    authorization: str | None = Header(default=None),
    user=Depends(get_current_user),
):
    uid = _resolve_uid(getattr(user, "id", None), authorization)
    db = _firestore()
    ref = db.collection("users").document(uid).collection(COLLECTION).document(sim_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="No encontrado")
    data = snap.to_dict() or {}
    ref.delete()

    route_sha = (data.get("routeSha256") or "").strip().lower()
    route_path = (data.get("routeStoragePath") or "").strip()

    if route_sha or route_path:
        still_used = False
        for doc in db.collection_group(COLLECTION).stream():
            other = doc.to_dict() or {}
            if route_sha and (other.get("routeSha256") or "").strip().lower() == route_sha:
                still_used = True
                break
            if route_path and (other.get("routeStoragePath") or "").strip() == route_path:
                still_used = True
                break

        if not still_used:
            candidates = []
            if route_sha and all(c in "0123456789abcdef" for c in route_sha):
                routes_root = Path("/var/lib/mini-biketrack/routes")
                candidates.extend(routes_root.glob(f"{route_sha}*"))
            if route_path.startswith("/routes/"):
                legacy = Path("/routes") / Path(route_path).name
                if legacy.parent == Path("/routes"):
                    candidates.append(legacy)
            for file_path in candidates:
                try:
                    if file_path.is_file():
                        file_path.unlink()
                except OSError:
                    pass
    return None
