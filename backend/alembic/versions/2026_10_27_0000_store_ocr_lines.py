"""Store positioned OCR lines so searchable PDFs can be rebuilt."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "b847c1e0a88d"
down_revision = "7ba2e806c491"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("document_images", sa.Column("ocr_lines", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("document_images", "ocr_lines")
