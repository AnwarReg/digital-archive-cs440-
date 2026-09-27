"""convert author and subject to authors and subjects arrays

Revision ID: 73359af5b682
Revises: 51b81a782cd7
Create Date: 2026-09-27 12:30:01.872971

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '73359af5b682'
down_revision: Union[str, Sequence[str], None] = '51b81a782cd7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add new array columns
    op.add_column('documents', sa.Column('authors', sa.ARRAY(sa.String()), server_default='{}', nullable=False))
    op.add_column('documents', sa.Column('subjects', sa.ARRAY(sa.String()), server_default='{}', nullable=False))
    
    # Migrate any existing data from old columns into the new arrays
    op.execute("UPDATE documents SET authors = ARRAY[author] WHERE author IS NOT NULL")
    op.execute("UPDATE documents SET subjects = ARRAY[subject] WHERE subject IS NOT NULL")
    
    # Drop old indexes and columns
    op.drop_index('ix_documents_author', table_name='documents')
    op.drop_index('ix_documents_subject', table_name='documents')
    op.drop_column('documents', 'author')
    op.drop_column('documents', 'subject')


def downgrade() -> None:
    op.add_column('documents', sa.Column('subject', sa.VARCHAR(), autoincrement=False, nullable=True))
    op.add_column('documents', sa.Column('author', sa.VARCHAR(), autoincrement=False, nullable=True))
    op.create_index('ix_documents_subject', 'documents', ['subject'], unique=False)
    op.create_index('ix_documents_author', 'documents', ['author'], unique=False)
    
    # Restore the first item if downgrading
    op.execute("UPDATE documents SET author = authors[1] WHERE array_length(authors, 1) > 0")
    op.execute("UPDATE documents SET subject = subjects[1] WHERE array_length(subjects, 1) > 0")
    
    op.drop_column('documents', 'subjects')
    op.drop_column('documents', 'authors')