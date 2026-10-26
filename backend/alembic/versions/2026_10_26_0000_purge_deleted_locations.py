"""Permanently remove legacy deleted places to release their names."""
from alembic import op

revision = "7ba2e806c491"
down_revision = "4ad81d30c5a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # FK cascades remove photo records and document associations.
    op.execute("DELETE FROM locations WHERE deleted_at IS NOT NULL")


def downgrade() -> None:
    # Deleted records cannot be reconstructed.
    pass
