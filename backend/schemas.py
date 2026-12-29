import json
from functools import lru_cache
from pydantic import BaseModel, Field
from typing import Optional

from .config import settings


@lru_cache(maxsize=1)
def load_default_config() -> dict:
    """Leer config.json bajo demanda (primera vez que se usa un default), no en import."""
    config_path = settings.config_path
    default_config = {}
    if config_path.exists():
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                default_config = json.load(f)
        except Exception:
            default_config = {}
    return default_config


def _block(name: str) -> dict:
    return load_default_config().get(name, {})


def _get(block: str, key: str, default, cast=float):
    return cast(_block(block).get(key, default))


class CyclistConfig(BaseModel):
    weight_kg: float = Field(default_factory=lambda: _get("cyclist", "weight_kg", 59.0), ge=30, le=200, description="Peso del ciclista en kg")
    bike_weight_kg: float = Field(default_factory=lambda: _get("cyclist", "bike_weight_kg", 8.0), ge=5, le=30, description="Peso de la bicicleta en kg")
    ftp_watts: int = Field(default_factory=lambda: _get("cyclist", "ftp_watts", 185, cast=int), ge=50, le=500, description="FTP en vatios")
    intensity_factor: float = Field(default_factory=lambda: _get("cyclist", "intensity_factor", 0.88), ge=0.5, le=1.5, description="Factor de Intensidad (IF)")
    target_power_watts: Optional[float] = None
    cda_seated: float = Field(default_factory=lambda: _get("cyclist", "cda_seated", 0.25), ge=0.10, le=0.60, description="CdA posición sentado")
    cda_standing: float = Field(default_factory=lambda: _get("cyclist", "cda_standing", 0.40), ge=0.20, le=1.00, description="CdA posición de pie")
    rolling_resistance_cr: float = Field(default_factory=lambda: _get("cyclist", "rolling_resistance_cr", 0.004), ge=0, le=0.010, description="Coeficiente de rodadura Cr. Límite inferior 0 (solicitado); Cr realista > 0 sin cambiar la física.")
    drivetrain_loss_percent: float = Field(default_factory=lambda: _get("cyclist", "drivetrain_loss_percent", 2.5), description="Pérdida de transmisión en %")
    w_prime_kj: float = Field(default_factory=lambda: _get("cyclist", "w_prime_kj", 20.0), ge=5, le=100, description="Capacidad W' en kJ")
    fatigue_rate_per_1000kj: float = Field(default_factory=lambda: _get("cyclist", "fatigue_rate_per_1000kj", 1.5), ge=0, le=10, description="Tasa de fatiga % por cada 1.000 kJ")


class EnvironmentConfig(BaseModel):
    air_density: float = Field(default_factory=lambda: _get("environment", "air_density", 1.225), description="Densidad del aire kg/m³")
    wind_speed_ms: float = Field(default_factory=lambda: _get("environment", "wind_speed_ms", 0.0), description="Velocidad del viento en m/s")


class LimitsConfig(BaseModel):
    min_speed_ms: float = Field(default_factory=lambda: _get("simulation_limits", "min_speed_ms", 1.0))
    max_descent_speed_kmh: float = Field(default_factory=lambda: _get("simulation_limits", "max_descent_speed_kmh", 75.0), ge=10, le=150)
    descent_braking_factor: float = Field(default_factory=lambda: _get("simulation_limits", "descent_braking_factor", 0.85), ge=0.1, le=1.0)
    braking_speed_threshold_kmh: float = Field(default_factory=lambda: _get("simulation_limits", "braking_speed_threshold_kmh", 45.0), ge=10, le=80)
    technical_descent_gradient: float = Field(default_factory=lambda: _get("simulation_limits", "technical_descent_gradient", -8.0))
    technical_descent_damping: float = Field(default_factory=lambda: _get("simulation_limits", "technical_descent_damping", 0.75), ge=0, le=1)
    standing_speed_threshold_kmh: float = Field(default_factory=lambda: _get("simulation_limits", "standing_speed_threshold_kmh", 15.0))
    gravity_assist_cap_kmh: float = Field(default_factory=lambda: _get("simulation_limits", "gravity_assist_cap_kmh", 85.0))


class PowerStrategyConfig(BaseModel):
    climb_gradient_threshold: float = Field(default_factory=lambda: _get("power_strategy", "climb_gradient_threshold", 4.0), ge=-10, le=30)
    climb_power_multiplier: float = Field(default_factory=lambda: _get("power_strategy", "climb_power_multiplier", 1.15))
    climb_excess_gradient_factor: float = Field(default_factory=lambda: _get("power_strategy", "climb_excess_gradient_factor", 0.03))
    descent_gradient_threshold: float = Field(default_factory=lambda: _get("power_strategy", "descent_gradient_threshold", -4.5), ge=-30, le=-1)
    descent_power_watts: float = Field(default_factory=lambda: _get("power_strategy", "descent_power_watts", 20.0), ge=0, le=500)
    false_flat_gradient_limit: float = Field(default_factory=lambda: _get("power_strategy", "false_flat_gradient_limit", 0.0))
    false_flat_power_factor: float = Field(default_factory=lambda: _get("power_strategy", "false_flat_power_factor", 0.75), ge=0.1, le=1.5)
    exhausted_power_multiplier: float = Field(default_factory=lambda: _get("power_strategy", "exhausted_power_multiplier", 0.90), ge=0.5, le=1.2)


class InertiaConfig(BaseModel):
    previous_speed_weight: float = Field(default_factory=lambda: _get("inertia", "previous_speed_weight", 0.75))
    current_speed_weight: float = Field(default_factory=lambda: _get("inertia", "current_speed_weight", 0.25))
    previous_power_weight: float = Field(default_factory=lambda: _get("inertia", "previous_power_weight", 0.8))
    current_power_weight: float = Field(default_factory=lambda: _get("inertia", "current_power_weight", 0.2))


class SimulationConfig(BaseModel):
    cyclist: CyclistConfig = Field(default_factory=CyclistConfig)
    smoothing_method: str = Field(default="sql_double_ma")
    smooth_radius_1: float = Field(default=500.0, ge=0, le=5000)
    smooth_radius_2: float = Field(default=250.0, ge=0, le=5000)
    environment: EnvironmentConfig = Field(default_factory=EnvironmentConfig)
    simulation_limits: LimitsConfig = Field(default_factory=LimitsConfig)
    power_strategy: PowerStrategyConfig = Field(default_factory=PowerStrategyConfig)
    inertia: InertiaConfig = Field(default_factory=InertiaConfig)