"""own bundles of agents and skills, global or per project

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-06 21:00:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0011'
down_revision = '0010'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("store_installs") as batch:
        batch.add_column(sa.Column("general", sa.Boolean(), nullable=False, server_default="1"))
    op.create_table(
        "bundles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("description", sa.String(500), nullable=False, server_default=""),
        sa.Column("scope", sa.String(10), nullable=False, server_default="global"),
        sa.Column("targets", sa.JSON(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("installed", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "bundle_projects",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("bundle_id", sa.Integer(), sa.ForeignKey("bundles.id"), nullable=False, index=True),
        sa.Column("path", sa.String(500), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="ok"),
        sa.Column("problems", sa.JSON(), nullable=False),
        sa.Column("written", sa.JSON(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("bundle_projects")
    op.drop_table("bundles")
    with op.batch_alter_table("store_installs") as batch:
        batch.drop_column("general")
