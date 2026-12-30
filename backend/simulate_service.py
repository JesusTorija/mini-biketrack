import json
import logging
import os
import tempfile

import pandas as pd

from .fit_parser import FITRouteAnalyzer
from .gpx_parser import GPXRouteAnalyzer
from .physics_engine import CyclingPhysicsSimulator
from .route_storage import save_route_deduplicated
from .schemas import SimulationConfig

if not logging.getLogger().handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)


def process_simulation(
    file_bytes: bytes,
    filename: str,
    config_dict: dict,
    smooth_radius_1: float = 50.0,
) -> dict:
    """
    Ejecuta el pipeline completo de forma síncrona:
    1. Valida extensión (.gpx/.fit) y config_dict (SimulationConfig).
    2. Escribe archivo temporal.
    3. Parsea (GPX/FIT) → summary + segments (+ telemetry_records si FIT).
    4. Simula con CyclingPhysicsSimulator.
    5. Enriquece: time_accumulated, formatted, NP/TSS simulados, métricas reales si hay telemetry.
    6. Limpia temporal.
    7. Devuelve dict con shape idéntico al actual JSONResponse.success=True.

    Lanza:
    - ValueError: extensión inválida, config inválida, parseo fallido.
    - RuntimeError: error interno inesperado (se loguea y se relanza).
    """
    ext = filename.split(".")[-1].lower() if "." in filename else ""
    if ext not in ("gpx", "fit"):
        raise ValueError("Formato no soportado. Solo se admiten archivos .fit o .gpx")

    route_sha256, route_storage_path, route_created = save_route_deduplicated(file_bytes, ext)
    logger.info(
        "Route stored sha256=%s created=%s path=%s",
        route_sha256,
        route_created,
        route_storage_path,
    )

    try:
        sim_config = SimulationConfig(**config_dict)
    except Exception as exc:
        raise ValueError(f"Error validando la configuración: {exc}") from exc

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}") as tmp:
            tmp.write(file_bytes)
            tmp_path = tmp.name

        if ext == "fit":
            analyzer = FITRouteAnalyzer(tmp_path, smooth_distance_m=smooth_radius_1)
        else:
            analyzer = GPXRouteAnalyzer(tmp_path, smooth_distance_m=smooth_radius_1)

        summary = analyzer.get_summary()
        segments = analyzer.get_segments()

        config_data = sim_config.model_dump()
        ftp = config_data["cyclist"]["ftp_watts"]
        if not config_data["cyclist"].get("target_power_watts"):
            if_factor = config_data["cyclist"]["intensity_factor"]
            config_data["cyclist"]["target_power_watts"] = ftp * if_factor

        simulator = CyclingPhysicsSimulator(segments, config_data)
        simulation_result = simulator.run_simulation()

        df_sim = pd.DataFrame(simulation_result["segments_simulation"])
        if not df_sim.empty:
            df_sim["time_accumulated_sec"] = df_sim["time_seconds"].cumsum()

            def sec_to_str(sec_val):
                h = int(sec_val // 3600)
                m = int((sec_val % 3600) // 60)
                s = int(sec_val % 60)
                return f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"

            df_sim["time_formatted"] = df_sim["time_accumulated_sec"].apply(sec_to_str)

            total_seconds = simulation_result["total_time_seconds"]
            avg_power = df_sim["power_watts"].mean() if "power_watts" in df_sim else 0.0

            if len(df_sim) > 0 and total_seconds > 0:
                window_np = max(1, len(df_sim) // 30)
                rolling_power = df_sim["power_watts"].rolling(window=window_np, min_periods=1).mean()
                np_watts = float((rolling_power ** 4).mean() ** 0.25)
            else:
                np_watts = avg_power

            if ftp > 0 and total_seconds > 0:
                if_science = np_watts / ftp
                tss_science = (total_seconds * np_watts * if_science) / (ftp * 3600.0) * 100.0
            else:
                tss_science = 0.0

            simulation_result["normalized_power_watts"] = round(np_watts, 1)
            simulation_result["tss"] = round(tss_science, 1)
            simulation_result["segments_simulation"] = df_sim.to_dict(orient="records")

        telemetry_data = []
        real_metrics = None

        if hasattr(analyzer, "telemetry_records") and analyzer.telemetry_records:
            df_tel = pd.DataFrame(analyzer.telemetry_records)

            if not df_tel.empty:
                dists = [0.0]
                for i in range(1, len(df_tel)):
                    lat1, lon1 = df_tel.loc[i - 1, "latitude"], df_tel.loc[i - 1, "longitude"]
                    lat2, lon2 = df_tel.loc[i, "latitude"], df_tel.loc[i, "longitude"]
                    dists.append(dists[-1] + analyzer._haversine_distance(lat1, lon1, lat2, lon2) / 1000.0)
                df_tel["distance_accumulated_km"] = dists

                if "time" in df_tel.columns:
                    df_tel["time"] = df_tel["time"].astype(str)

                real_avg_speed = float(df_tel["real_speed_kmh"].mean()) if "real_speed_kmh" in df_tel else 0.0
                real_avg_power = float(df_tel["real_power_watts"].mean()) if "real_power_watts" in df_tel else 0.0

                real_total_kj = 0.0
                total_seconds_real = 0.0
                real_formatted_time = "--:--:--"
                tss_real = 0.0

                if "real_power_watts" in df_tel and "time" in df_tel:
                    try:
                        times = pd.to_datetime(df_tel["time"])
                        time_diffs = times.diff().dt.total_seconds().fillna(1.0)
                        time_diffs = time_diffs.apply(lambda x: x if 0 < x < 10 else 1.0)
                        real_total_kj = float((df_tel["real_power_watts"] * time_diffs).sum() / 1000.0)

                        t_start = times.iloc[0]
                        t_end = times.iloc[-1]
                        total_seconds_real = (t_end - t_start).total_seconds()
                        if total_seconds_real > 0:
                            h = int(total_seconds_real // 3600)
                            m = int((total_seconds_real % 3600) // 60)
                            s = int(total_seconds_real % 60)
                            real_formatted_time = f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"

                        rolling_np_real = df_tel["real_power_watts"].rolling(window=30, min_periods=1).mean()
                        np_real = float((rolling_np_real ** 4).mean() ** 0.25)
                        if ftp > 0 and total_seconds_real > 0:
                            if_real = np_real / ftp
                            tss_real = (total_seconds_real * np_real * if_real) / (ftp * 3600.0) * 100.0
                    except Exception:
                        real_total_kj = float(df_tel["real_power_watts"].sum() / 1000.0)

                real_metrics = {
                    "average_speed_kmh": round(real_avg_speed, 2),
                    "average_power_watts": round(real_avg_power, 1),
                    "total_energy_kj": round(real_total_kj, 1),
                    "formatted_time": real_formatted_time,
                    "tss": round(tss_real, 1),
                }

                telemetry_data = df_tel.to_dict(orient="records")

        return {
            "success": True,
            "filename": filename,
            "summary": summary,
            "simulation": simulation_result,
            "real_telemetry_metrics": real_metrics,
            "points": analyzer.points,
            "telemetry_records": telemetry_data,
        }

    except ValueError:
        raise
    except Exception as exc:
        logger.exception("Error en process_simulation")
        raise RuntimeError("Error durante el procesamiento") from exc
    finally:
        if tmp_path is not None and os.path.exists(tmp_path):
            os.remove(tmp_path)
