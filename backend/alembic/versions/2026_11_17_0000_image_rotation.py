"""Remember physical page rotation without changing uploaded originals."""

from alembic import op
import sqlalchemy as sa


revision = "a6c71d92e4b0"
down_revision = "e932a17b6c4d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing derivatives are upright relative to their stored originals.
    op.add_column("document_images", sa.Column("rotation", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("document_images", sa.Column("split_source_rotation", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("document_images", "split_source_rotation")
    op.drop_column("document_images", "rotation")
