"""model names follow the account: '<account> - <model>'

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-04 16:00:00
"""
from alembic import op
import sqlalchemy as sa

from app.services.model_names import compose, model_part, pretty

revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT m.id, m.display_name, m.upstream_model, a.display_name FROM model_aliases m "
                                "JOIN accounts a ON a.id = m.account_id")).fetchall()
    for pk, name, upstream, account in rows:
        if model_part(account, name) is None:
            conn.execute(sa.text("UPDATE model_aliases SET display_name = :n WHERE id = :id"),
                         {"n": compose(account, pretty(upstream))[:120], "id": pk})


def downgrade() -> None:
    pass  # names are data: nothing to undo
