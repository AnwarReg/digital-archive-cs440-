"""Turn each document's own handwriting example into a shared library of examples.

Examples already attached to documents move into the library and stay linked to their document.
"""

from alembic import op
import sqlalchemy as sa

revision = "d9b3e6a2c871"
down_revision = "b5e2d7a9c3f1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ocr_examples",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("image_key", sa.String(), nullable=False),
        sa.Column("source_document_id", sa.Integer(), sa.ForeignKey("documents.id", ondelete="SET NULL"), nullable=True),
        sa.Column("source_image_id", sa.Integer(), sa.ForeignKey("document_images.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_by", sa.String(), nullable=True),
        sa.Column("updated_by", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    # A page is in the library at most once; verifying it again updates it.
    op.create_index("uq_ocr_examples_source_image", "ocr_examples", ["source_image_id"], unique=True,
                    postgresql_where=sa.text("source_image_id IS NOT NULL"))
    op.add_column("documents", sa.Column(
        "ocr_example_id", sa.Integer(), sa.ForeignKey("ocr_examples.id", ondelete="SET NULL"), nullable=True))
    op.execute("""
        INSERT INTO ocr_examples (name, text, image_key, source_document_id, created_by, updated_by)
        SELECT reference || ' example', ocr_example_text, ocr_example_key, id, updated_by, updated_by
        FROM documents
        WHERE ocr_example_key IS NOT NULL AND btrim(coalesce(ocr_example_text, '')) <> ''
    """)
    op.execute("""
        UPDATE documents d SET ocr_example_id = e.id
        FROM ocr_examples e WHERE e.source_document_id = d.id AND e.image_key = d.ocr_example_key
    """)
    op.drop_column("documents", "ocr_example_text")
    op.drop_column("documents", "ocr_example_key")


def downgrade() -> None:
    op.add_column("documents", sa.Column("ocr_example_key", sa.String(), nullable=True))
    op.add_column("documents", sa.Column("ocr_example_text", sa.Text(), nullable=True))
    op.execute("""
        UPDATE documents d SET ocr_example_key = e.image_key, ocr_example_text = e.text
        FROM ocr_examples e WHERE e.id = d.ocr_example_id
    """)
    op.drop_column("documents", "ocr_example_id")
    op.drop_index("uq_ocr_examples_source_image", table_name="ocr_examples")
    op.drop_table("ocr_examples")
