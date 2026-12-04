"""notifications settings and quota limits

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-03 14:11:59.492553
"""
from alembic import op
import sqlalchemy as sa


revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('app_settings',
    sa.Column('key', sa.String(length=100), nullable=False),
    sa.Column('value', sa.JSON(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('key')
    )
    op.create_table('notifications',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('ts', sa.DateTime(timezone=True), nullable=False),
    sa.Column('kind', sa.Enum('quota_threshold', 'quota_exhausted', 'rate_limited', 'recovered', 'auth_failed', 'provider_error', 'account_created', 'model_created', 'upstream_model_discovered', name='notificationkind', native_enum=False), nullable=False),
    sa.Column('severity', sa.Enum('info', 'warning', 'error', name='severity', native_enum=False), nullable=False),
    sa.Column('account_id', sa.Integer(), nullable=True),
    sa.Column('alias_id', sa.String(length=80), nullable=True),
    sa.Column('title', sa.String(length=200), nullable=False),
    sa.Column('message', sa.String(length=1000), nullable=False),
    sa.Column('data', sa.JSON(), nullable=False),
    sa.Column('dedup_key', sa.String(length=200), nullable=True),
    sa.Column('read_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['account_id'], ['accounts.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('dedup_key')
    )
    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_notifications_account_id'), ['account_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_notifications_kind'), ['kind'], unique=False)
        batch_op.create_index(batch_op.f('ix_notifications_ts'), ['ts'], unique=False)

    with op.batch_alter_table('quota_states', schema=None) as batch_op:
        # limit_value held provider-reported limits (quotaValue): keep the data.
        batch_op.alter_column('limit_value', new_column_name='provider_limit', existing_type=sa.Integer(), existing_nullable=True)
        batch_op.add_column(sa.Column('configured_limit', sa.Integer(), nullable=True))



def downgrade() -> None:
    with op.batch_alter_table('quota_states', schema=None) as batch_op:
        batch_op.drop_column('configured_limit')
        batch_op.alter_column('provider_limit', new_column_name='limit_value', existing_type=sa.Integer(), existing_nullable=True)

    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_notifications_ts'))
        batch_op.drop_index(batch_op.f('ix_notifications_kind'))
        batch_op.drop_index(batch_op.f('ix_notifications_account_id'))

    op.drop_table('notifications')
    op.drop_table('app_settings')
