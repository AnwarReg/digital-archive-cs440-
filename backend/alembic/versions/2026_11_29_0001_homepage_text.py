"""Homepage text that editors can change; only changed pieces are stored."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "f2a6c8d4e1b9"
down_revision = "c4e8a1f05b73"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("site_config", sa.Column("home_text", postgresql.JSONB(), nullable=False, server_default="{}"))
    op.add_column("site_config", sa.Column("home_updated_by", sa.String(), nullable=True))
    op.add_column("site_config", sa.Column("home_updated_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("site_config", "home_updated_at")
    op.drop_column("site_config", "home_updated_by")
    op.drop_column("site_config", "home_text")
