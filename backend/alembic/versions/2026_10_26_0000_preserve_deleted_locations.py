"""Preserve recoverable soft-deleted locations.

Keep this revision identifier for databases that already applied the earlier
branch revision. No records or photo files are removed. Previously purged data
requires a paired database/media backup to restore; downgrade cannot recreate it.
"""
revision = "7ba2e806c491"
down_revision = "4ad81d30c5a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
