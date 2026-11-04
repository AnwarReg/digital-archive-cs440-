"""Treat cleared OCR lines as missing when choosing an OCR job."""

from alembic import op

revision = "1b39c0e8a4f2"
down_revision = "e4a72b91c310"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Older JSONB bindings stored Python None as JSON `null`, which the
    # `ocr_lines IS NULL` job selector could not see.
    op.execute("UPDATE document_images SET ocr_lines = NULL WHERE ocr_lines = 'null'::jsonb")


def downgrade() -> None:
    pass
