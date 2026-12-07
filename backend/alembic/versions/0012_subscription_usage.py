"""tokens of the user's own Claude Code on their subscription

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-08 10:00:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0012'
down_revision = '0011'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "subscription_usage",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("session", sa.String(100), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("output_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cached_tokens", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_subscription_usage_ts", "subscription_usage", ["ts"])
    op.create_index("ix_subscription_usage_session", "subscription_usage", ["session"])


def downgrade() -> None:
    op.drop_index("ix_subscription_usage_session", "subscription_usage")
    op.drop_index("ix_subscription_usage_ts", "subscription_usage")
    op.drop_table("subscription_usage")
