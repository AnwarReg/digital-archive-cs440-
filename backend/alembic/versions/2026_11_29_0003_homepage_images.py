"""Homepage pictures that editors can replace; only replaced pictures are stored."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "b5e2d7a9c3f1"
down_revision = "e8c4a1f6b230"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("site_config", sa.Column("home_images", postgresql.JSONB(), nullable=False, server_default="{}"))


def downgrade() -> None:
    op.drop_column("site_config", "home_images")
