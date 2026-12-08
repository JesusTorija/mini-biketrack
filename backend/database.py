import os
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker

# Obtiene la URL de la base de datos del entorno
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://hors_user:tu_password_segura@localhost:5432/hors_categorie_db")

# Motor de conexión de SQLAlchemy
engine = create_engine(DATABASE_URL)

# Fábrica de sesiones para las peticiones
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Base declarativa para que los modelos hereden de ella
Base = declarative_base()

# Dependencia para FastAPI (por si la necesitas más adelante en los endpoints)
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()