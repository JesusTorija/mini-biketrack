import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.config import settings
from backend.simulate_service import process_simulation

REPO_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def alpes_gpx_bytes() -> bytes:
    return (REPO_ROOT / "tracks" / "alpes.gpx").read_bytes()


@pytest.fixture(autouse=True)
def disable_auto_create_tables():
    settings.AUTO_CREATE_TABLES = False
    yield
    settings.AUTO_CREATE_TABLES = True


@pytest.fixture
def valid_config_dict() -> dict:
    return {}


def test_process_simulation_gpx_success(alpes_gpx_bytes, valid_config_dict):
    result = process_simulation(alpes_gpx_bytes, "alpes.gpx", valid_config_dict)
    assert result["success"] is True
    assert result["filename"] == "alpes.gpx"
    assert "summary" in result
    assert "simulation" in result
    assert "points" in result
    assert "telemetry_records" in result
    sim = result["simulation"]
    assert "normalized_power_watts" in sim
    assert "tss" in sim
    assert "total_time_seconds" in sim
    assert "segments_simulation" in sim
    assert sim["normalized_power_watts"] > 0
    assert sim["tss"] >= 0


def test_process_simulation_invalid_ext(alpes_gpx_bytes, valid_config_dict):
    with pytest.raises(ValueError, match="Formato no soportado"):
        process_simulation(alpes_gpx_bytes, "bad.txt", valid_config_dict)


def test_process_simulation_invalid_config(alpes_gpx_bytes):
    with pytest.raises(ValueError, match="Error validando la configuración"):
        process_simulation(
            alpes_gpx_bytes, "alpes.gpx", {"cyclist": {"ftp_watts": "not_a_number"}}
        )


def test_endpoint_upload_limit_413(alpes_gpx_bytes, valid_config_dict):
    original = settings.MAX_UPLOAD_MB
    settings.MAX_UPLOAD_MB = 1
    try:
        big_file = b"x" * (2 * 1024 * 1024)
        with TestClient(main.app) as client:
            r = client.post(
                "/api/v1/simulate",
                files={"file": ("big.fit", big_file, "application/octet-stream")},
                data={"config_json": json.dumps(valid_config_dict)},
            )
        assert r.status_code == 413
    finally:
        settings.MAX_UPLOAD_MB = original


def test_endpoint_concurrent_requests(alpes_gpx_bytes, valid_config_dict):
    def post_once():
        with TestClient(main.app) as client:
            with open(REPO_ROOT / "tracks" / "alpes.gpx", "rb") as f:
                r = client.post(
                    "/api/v1/simulate",
                    files={"file": ("alpes.gpx", f, "application/gpx+xml")},
                    data={"config_json": json.dumps(valid_config_dict)},
                )
            return r.status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [executor.submit(post_once) for _ in range(2)]
        results = [f.result(timeout=30) for f in futures]

    assert all(s == 200 for s in results)


def test_endpoint_security_headers(alpes_gpx_bytes, valid_config_dict):
    with TestClient(main.app) as client:
        with open(REPO_ROOT / "tracks" / "alpes.gpx", "rb") as f:
            r = client.post(
                "/api/v1/simulate",
                files={"file": ("alpes.gpx", f, "application/gpx+xml")},
                data={"config_json": json.dumps(valid_config_dict)},
            )
    assert r.status_code == 200
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("X-Frame-Options") == "DENY"
    assert r.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"


def test_endpoint_valid_200(alpes_gpx_bytes, valid_config_dict):
    with TestClient(main.app) as client:
        with open(REPO_ROOT / "tracks" / "alpes.gpx", "rb") as f:
            r = client.post(
                "/api/v1/simulate",
                files={"file": ("alpes.gpx", f, "application/gpx+xml")},
                data={"config_json": json.dumps(valid_config_dict)},
            )
    assert r.status_code == 200
    data = r.json()
    assert data["success"] is True
    assert data["filename"] == "alpes.gpx"
    assert "simulation" in data
    assert "summary" in data
    assert "points" in data
    assert "telemetry_records" in data
