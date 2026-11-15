"""Preserve editor transcript corrections through later OCR jobs."""

from alembic import op
import sqlalchemy as sa

revision = "c123a1b2c3d4"
down_revision = "b847c1e0a88d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("document_images", sa.Column("ocr_corrected", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("document_images", "ocr_corrected")
