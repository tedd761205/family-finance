
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    PrimaryKeyConstraint,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class MonthlyBudget(Base):
    """家庭每月支出分類預算；作廢後保留歷史紀錄。"""

    __tablename__ = "monthly_budgets"

    __table_args__ = (
        PrimaryKeyConstraint("id", name="pk_monthly_budgets"),
        UniqueConstraint("family_id", "id", name="uq_monthly_budgets_family_id_id"),
        Index(
            "ix_monthly_budgets_family_period",
            "family_id",
            "year",
            "month",
        ),
        Index(
            "ix_monthly_budgets_category_period",
            "family_id",
            "category_id",
            "year",
            "month",
        ),
        Index(
            "uq_monthly_budgets_active_period_category_currency",
            "family_id",
            "year",
            "month",
            "category_id",
            "currency_code",
            unique=True,
            postgresql_where=text("voided_at IS NULL"),
            sqlite_where=text("voided_at IS NULL"),
        ),
        CheckConstraint("year BETWEEN 2000 AND 2100", name="ck_monthly_budgets_year"),
        CheckConstraint("month BETWEEN 1 AND 12", name="ck_monthly_budgets_month"),
        CheckConstraint("budget_amount > 0", name="ck_monthly_budgets_amount_positive"),
        CheckConstraint(
            "length(currency_code) = 3 AND currency_code = upper(currency_code)",
            name="ck_monthly_budgets_currency_code",
        ),
        CheckConstraint(
            "(voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR "
            "(voided_at IS NOT NULL AND voided_by IS NOT NULL)",
            name="ck_monthly_budgets_void_metadata",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)

    family_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("families.id", ondelete="CASCADE", name="fk_monthly_budgets_family"),
        nullable=False,
    )
    category_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("categories.id", ondelete="RESTRICT", name="fk_monthly_budgets_category"),
        nullable=False,
    )

    year: Mapped[int] = mapped_column(nullable=False)
    month: Mapped[int] = mapped_column(nullable=False)
    currency_code: Mapped[str] = mapped_column(String(3), nullable=False)
    budget_amount: Mapped[Decimal] = mapped_column(Numeric(20, 4), nullable=False)
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)

    created_by: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="RESTRICT", name="fk_monthly_budgets_created_by"),
        nullable=False,
    )
    updated_by: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="SET NULL", name="fk_monthly_budgets_updated_by"),
        nullable=True,
    )
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="SET NULL", name="fk_monthly_budgets_voided_by"),
        nullable=True,
    )
    void_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    category = relationship("Category", lazy="joined")
