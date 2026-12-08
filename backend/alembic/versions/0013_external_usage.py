"""tokens of models outside this app: OpenCode's own providers next to the Claude subscription

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-08 12:00:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_index("ix_subscription_usage_session", "subscription_usage")
    op.drop_index("ix_subscription_usage_ts", "subscription_usage")
    op.rename_table("subscription_usage", "external_usage")
    with op.batch_alter_table("external_usage") as batch:
        batch.add_column(sa.Column("client", sa.String(20), nullable=False, server_default="claude-code"))
        batch.add_column(sa.Column("provider", sa.String(64), nullable=False, server_default="claude-subscription"))
    op.create_index("ix_external_usage_ts", "external_usage", ["ts"])
    op.create_index("ix_external_usage_session", "external_usage", ["session"])


def downgrade() -> None:
    op.drop_index("ix_external_usage_session", "external_usage")
    op.drop_index("ix_external_usage_ts", "external_usage")
    with op.batch_alter_table("external_usage") as batch:
        batch.drop_column("provider")
        batch.drop_column("client")
    op.rename_table("external_usage", "subscription_usage")
    op.create_index("ix_subscription_usage_ts", "subscription_usage", ["ts"])
    op.create_index("ix_subscription_usage_session", "subscription_usage", ["session"])
