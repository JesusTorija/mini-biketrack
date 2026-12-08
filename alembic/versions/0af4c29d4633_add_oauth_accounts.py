"""add oauth accounts

Revision ID: 0af4c29d4633
Revises: 4f9273141c8e
Create Date: 2026-10-29 18:02:00.841066

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0af4c29d4633'
down_revision: Union[str, Sequence[str], None] = '4f9273141c8e'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
