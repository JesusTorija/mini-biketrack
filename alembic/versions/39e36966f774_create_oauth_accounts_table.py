"""create oauth_accounts table

Revision ID: 39e36966f774
Revises: 0af4c29d4633
Create Date: 2026-10-29 18:04:15.842087

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '39e36966f774'
down_revision: Union[str, Sequence[str], None] = '0af4c29d4633'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
