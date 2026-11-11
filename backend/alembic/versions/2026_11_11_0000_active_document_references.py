"""Allow a deleted document's reference to be reused."""

from alembic import op
import sqlalchemy as sa


revision = "e932a17b6c4d"
down_revision = "d8f4c2a91b70"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Keep deleted rows for recovery while reserving references only for visible documents.
    op.drop_constraint("uq_documents_reference", "documents", type_="unique")
    op.create_index(
        "uq_documents_active_reference", "documents", ["reference"], unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )


def downgrade() -> None:
    # Restoring the old rule requires removing any repeated references first.
    op.drop_index("uq_documents_active_reference", table_name="documents")
    op.create_unique_constraint("uq_documents_reference", "documents", ["reference"])
