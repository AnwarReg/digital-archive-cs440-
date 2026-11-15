"""Track active crops and reversible page splits without changing existing media."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "d8f4c2a91b70"
down_revision = "1b39c0e8a4f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing pages remain full images; null edit fields preserve their current behavior.
    op.add_column("document_images", sa.Column("crop_box", JSONB(), nullable=True))
    op.add_column("document_images", sa.Column("crop_base_box", JSONB(), nullable=True))
    op.add_column("document_images", sa.Column("split_id", sa.String(), nullable=True))
    op.add_column("document_images", sa.Column("split_side", sa.String(), nullable=True))
    op.add_column("document_images", sa.Column("split_source_filename", sa.String(), nullable=True))
    op.add_column("document_images", sa.Column("split_source_page_label", sa.String(), nullable=True))
    op.add_column("document_images", sa.Column("split_source_box", JSONB(), nullable=True))
    op.create_index("ix_document_images_split_id", "document_images", ["split_id"])


def downgrade() -> None:
    op.drop_index("ix_document_images_split_id", table_name="document_images")
    for name in ("split_source_box", "split_source_page_label", "split_source_filename", "split_side", "split_id", "crop_base_box", "crop_box"):
        op.drop_column("document_images", name)
