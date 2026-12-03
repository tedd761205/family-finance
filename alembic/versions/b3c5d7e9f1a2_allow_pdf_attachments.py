"""allow PDF files as secure family attachments

Revision ID: b3c5d7e9f1a2
Revises: a8c4e2f6b1d3
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "b3c5d7e9f1a2"
down_revision: Union[str, Sequence[str], None] = "a8c4e2f6b1d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint(
        "ck_attachments_allowed_content_type",
        "attachments",
        type_="check",
    )
    op.create_check_constraint(
        "ck_attachments_allowed_content_type",
        "attachments",
        "content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')",
    )


def downgrade() -> None:
    bind = op.get_bind()
    has_pdf_attachments = bind.execute(
        sa.text("SELECT EXISTS (SELECT 1 FROM attachments WHERE content_type='application/pdf')")
    ).scalar_one()
    if has_pdf_attachments:
        raise RuntimeError(
            "Cannot downgrade while PDF attachments exist; preserve or migrate these files first."
        )

    op.drop_constraint(
        "ck_attachments_allowed_content_type",
        "attachments",
        type_="check",
    )
    op.create_check_constraint(
        "ck_attachments_allowed_content_type",
        "attachments",
        "content_type IN ('image/jpeg', 'image/png', 'image/webp')",
    )
)
