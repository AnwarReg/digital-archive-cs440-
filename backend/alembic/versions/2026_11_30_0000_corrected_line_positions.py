"""Keep where each corrected transcript line was written on the scan.

Revision ID: c4f8a2d6b913
Revises: d9b3e6a2c871
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "c4f8a2d6b913"
down_revision = "d9b3e6a2c871"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("document_images", sa.Column("ocr_corrected_lines", postgresql.JSONB(none_as_null=True), nullable=True))


def downgrade() -> None:
    op.drop_column("document_images", "ocr_corrected_lines")
