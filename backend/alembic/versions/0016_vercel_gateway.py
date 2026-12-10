"""Vercel AI Gateway as a provider (0.23.0)

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-10 22:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None

BEFORE = ('gemini', 'anthropic', 'openai', 'openrouter', 'groq', 'cerebras', 'mistral', 'nvidia',
          'cohere', 'zai', 'huggingface', 'ollama', 'llm7', 'kilo', 'pollinations', 'cloudflare')
OLD = sa.Enum(*BEFORE, name='providerkind', native_enum=False)
NEW = sa.Enum(*BEFORE, 'vercel', name='providerkind', native_enum=False)


def upgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=OLD, type_=NEW, existing_nullable=False)


def downgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=NEW, type_=OLD, existing_nullable=False)
