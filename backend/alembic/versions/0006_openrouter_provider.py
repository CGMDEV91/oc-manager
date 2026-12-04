"""openrouter provider

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-04 18:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None

OLD = sa.Enum('gemini', 'anthropic', 'openai', name='providerkind', native_enum=False)
NEW = sa.Enum('gemini', 'anthropic', 'openai', 'openrouter', name='providerkind', native_enum=False)


def upgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=OLD, type_=NEW, existing_nullable=False)


def downgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=NEW, type_=OLD, existing_nullable=False)
