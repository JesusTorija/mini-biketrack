import os
import sys
from os.path import abspath, dirname

# Carga automática del archivo .env local si existe (para desarrollo en VS Code)
from dotenv import load_dotenv
load_dotenv()

# --- SOLUCIÓN DE RUTAS ---
# Añadir explícitamente la raíz del proyecto (C:\bbs) al path de Python
current_dir = dirname(abspath(__file__))  # Esto apunta a C:\bbs\alembic
root_dir = dirname(current_dir)           # Esto apunta a C:\bbs
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)
# -------------------------

from alembic import context
from sqlalchemy import engine_from_config, pool

# 1. Importa tus modelos y Base de SQLAlchemy
from backend.database import Base  # Ajusta la ruta según la estructura de tu proyecto
import backend.models  # Importa tus modelos para que Alembic detecte los cambios (--autogenerate)

target_metadata = Base.metadata

# 2. Inyectar la URL de conexión dinámicamente desde variables de entorno
config = context.config

# Busca la variable DATABASE_URL (tanto del .env local como del entorno de Docker/Hetzner)
database_url = os.getenv("DATABASE_URL")

if database_url:
    # Sobrescribe la opción 'sqlalchemy.url' definida en alembic.ini
    config.set_main_option("sqlalchemy.url", database_url)

