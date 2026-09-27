"""remove description and require reference

Revision ID: 982a17bc34e1
Revises: 73359af5b682
Create Date: 2026-09-27 12:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '982a17bc34e1'
down_revision: Union[str, Sequence[str], None] = '73359af5b682'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # If any existing row has NULL reference, set a fallback before enforcing NOT NULL
    op.execute("UPDATE documents SET reference = 'DOC-' || id WHERE reference IS NULL")
    op.alter_column('documents', 'reference', existing_type=sa.String(), nullable=False)
    op.drop_column('documents', 'description')


def downgrade() -> None:
    op.add_column('documents', sa.Column('description', sa.String(), nullable=True))
    op.alter_column('documents', 'reference', existing_type=sa.String(), nullable=True)
