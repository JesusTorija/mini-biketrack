import hashlib
import os
from pathlib import Path

DEFAULT_ROUTES_DIR = "/var/lib/mini-biketrack/routes"


def get_routes_dir() -> Path:
    configured = os.getenv("ROUTES_STORAGE_DIR", DEFAULT_ROUTES_DIR).strip()
    return Path(configured or DEFAULT_ROUTES_DIR)


def save_route_deduplicated(file_bytes: bytes, ext: str) -> tuple[str, Path, bool]:
    """
    Guarda el archivo en <routes_dir>/<sha256>.<ext> de forma atómica si no existe.
    Devuelve (sha256_hex, ruta_final, created).
    """
    digest = hashlib.sha256(file_bytes).hexdigest()
    clean_ext = ext.lower().lstrip(".")
    routes_dir = get_routes_dir()
    routes_dir.mkdir(parents=True, exist_ok=True)

    target_path = routes_dir / f"{digest}.{clean_ext}"
    if target_path.exists():
        return digest, target_path, False

    tmp_path = routes_dir / f".{digest}.{os.getpid()}.tmp"
    tmp_path.write_bytes(file_bytes)
    os.replace(tmp_path, target_path)
    return digest, target_path, True
