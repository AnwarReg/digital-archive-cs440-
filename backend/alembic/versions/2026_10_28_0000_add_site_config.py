"""Add site_config table for public/private archive toggle."""

from alembic import op
import sqlalchemy as sa

revision = "c3f2d1e0b9a8"
down_revision = "b847c1e0a88d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "site_config",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("public_read", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("updated_by", sa.String(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_site_config"),
    )


def downgrade() -> None:
    op.drop_table("site_config")
