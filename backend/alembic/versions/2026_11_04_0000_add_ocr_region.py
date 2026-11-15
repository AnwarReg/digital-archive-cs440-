"""Save editor-selected OCR crop and split for each scanned image."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "e4a72b91c310"
down_revision = "c3f2d1e0b9a8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("document_images", sa.Column("ocr_region", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("document_images", "ocr_region")
