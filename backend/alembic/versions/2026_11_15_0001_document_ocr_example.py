"""Optional OCR notes and an example of the handwriting, added when a document is created."""

from alembic import op
import sqlalchemy as sa

revision = "a7d4c9e2f1b3"
down_revision = "c4e8a1f05b73"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("ocr_notes", sa.Text(), nullable=True))
    op.add_column("documents", sa.Column("ocr_example_key", sa.String(), nullable=True))
    op.add_column("documents", sa.Column("ocr_example_text", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("documents", "ocr_example_text")
    op.drop_column("documents", "ocr_example_key")
    op.drop_column("documents", "ocr_notes")
