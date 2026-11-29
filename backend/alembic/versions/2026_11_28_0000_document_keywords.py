"""Keywords for each document, suggested with its summary after text recognition."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "c4e8a1f05b73"
down_revision = "e932a17b6c4d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("keywords", postgresql.ARRAY(sa.String()), nullable=False, server_default="{}"))


def downgrade() -> None:
    op.drop_column("documents", "keywords")
