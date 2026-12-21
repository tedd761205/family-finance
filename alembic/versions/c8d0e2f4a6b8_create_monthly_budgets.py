"""create monthly family expense budgets

Revision ID: c8d0e2f4a6b8
Revises: b3c5d7e9f1a2
Create Date: 2026-12-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c8d0e2f4a6b8"
down_revision: Union[str, Sequence[str], None] = "b3c5d7e9f1a2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "monthly_budgets",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("family_id", sa.BigInteger(), nullable=False),
        sa.Column("category_id", sa.BigInteger(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("currency_code", sa.String(length=3), nullable=False),
        sa.Column("budget_amount", sa.Numeric(20, 4), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("updated_by", sa.BigInteger(), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("voided_by", sa.BigInteger(), nullable=True),
        sa.Column("void_reason", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_monthly_budgets"),
        sa.UniqueConstraint("family_id", "id", name="uq_monthly_budgets_family_id_id"),
        sa.ForeignKeyConstraint(
            ["family_id"], ["families.id"],
            ondelete="CASCADE",
            name="fk_monthly_budgets_family",
        ),
        sa.ForeignKeyConstraint(
            ["category_id"], ["categories.id"],
            ondelete="RESTRICT",
            name="fk_monthly_budgets_category",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"],
            ondelete="RESTRICT",
            name="fk_monthly_budgets_created_by",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["users.id"],
            ondelete="SET NULL",
            name="fk_monthly_budgets_updated_by",
        ),
        sa.ForeignKeyConstraint(
            ["voided_by"], ["users.id"],
            ondelete="SET NULL",
            name="fk_monthly_budgets_voided_by",
        ),
        sa.CheckConstraint("year BETWEEN 2000 AND 2100", name="ck_monthly_budgets_year"),
        sa.CheckConstraint("month BETWEEN 1 AND 12", name="ck_monthly_budgets_month"),
        sa.CheckConstraint("budget_amount > 0", name="ck_monthly_budgets_amount_positive"),
        sa.CheckConstraint(
            "length(currency_code) = 3 AND currency_code = upper(currency_code)",
            name="ck_monthly_budgets_currency_code",
        ),
        sa.CheckConstraint(
            "(voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR "
            "(voided_at IS NOT NULL AND voided_by IS NOT NULL)",
            name="ck_monthly_budgets_void_metadata",
        ),
    )
    op.create_index(
        "ix_monthly_budgets_family_period",
        "monthly_budgets",
        ["family_id", "year", "month"],
    )
    op.create_index(
        "ix_monthly_budgets_category_period",
        "monthly_budgets",
        ["family_id", "category_id", "year", "month"],
    )
    op.create_index(
        "uq_monthly_budgets_active_period_category_currency",
        "monthly_budgets",
        ["family_id", "year", "month", "category_id", "currency_code"],
        unique=True,
        postgresql_where=sa.text("voided_at IS NULL"),
        sqlite_where=sa.text("voided_at IS NULL"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    has_records = bind.execute(
        sa.text("SELECT EXISTS (SELECT 1 FROM monthly_budgets)")
    ).scalar_one()
    if has_records:
        raise RuntimeError(
            "Cannot downgrade while monthly budget history exists; "
            "export and back up monthly budgets before removing the table."
        )
    op.drop_index("uq_monthly_budgets_active_period_category_currency", table_name="monthly_budgets")
    op.drop_index("ix_monthly_budgets_category_period", table_name="monthly_budgets")
    op.drop_index("ix_monthly_budgets_family_period", table_name="monthly_budgets")
    op.drop_table("monthly_budgets")
