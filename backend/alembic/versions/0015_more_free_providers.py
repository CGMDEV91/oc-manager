"""more free providers (0.21.0): Cohere, Z.ai, Hugging Face, Ollama Cloud, LLM7, Kilo, Pollinations, Cloudflare

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-10 18:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0015'
down_revision = '0014'
branch_labels = None
depends_on = None

BEFORE = ('gemini', 'anthropic', 'openai', 'openrouter', 'groq', 'cerebras', 'mistral', 'nvidia')
OLD = sa.Enum(*BEFORE, name='providerkind', native_enum=False)
NEW = sa.Enum(*BEFORE, 'cohere', 'zai', 'huggingface', 'ollama', 'llm7', 'kilo', 'pollinations', 'cloudflare',
              name='providerkind', native_enum=False)


def upgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=OLD, type_=NEW, existing_nullable=False)


def downgrade() -> None:
    with op.batch_alter_table('accounts', schema=None) as batch_op:
        batch_op.alter_column('provider', existing_type=NEW, type_=OLD, existing_nullable=False)
