"""purge accounts deleted before deletion removed their data

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-04 18:30:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    ids = [r[0] for r in conn.execute(sa.text("SELECT id FROM accounts WHERE deleted_at IS NOT NULL"))]
    for table in ("usage_events", "notifications", "quota_states", "model_aliases"):
        for pk in ids:
            conn.execute(sa.text(f"DELETE FROM {table} WHERE account_id = :id"), {"id": pk})
    for pk in ids:
        conn.execute(sa.text("DELETE FROM accounts WHERE id = :id"), {"id": pk})


def downgrade() -> None:
    pass  # deleted data cannot come back
