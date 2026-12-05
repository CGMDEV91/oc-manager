"""the store also installs skills and agents

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-05 23:50:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0010'
down_revision = '0009'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("store_installs") as batch:
        batch.add_column(sa.Column("kind", sa.String(10), nullable=False, server_default="mcp"))


def downgrade() -> None:
    with op.batch_alter_table("store_installs") as batch:
        batch.drop_column("kind")
