from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.schemas.monthly_budget import MonthlyBudgetUpsert
from app.services.monthly_budget import aggregate_monthly_budget_comparison


def test_monthly_budget_comparison_keeps_currency_totals_separate_and_finds_over_budget():
    budgets = [
        SimpleNamespace(
            id=11,
            category_id=7,
            category=SimpleNamespace(name="外食"),
            currency_code="TWD",
            budget_amount=Decimal("1000"),
            note="每月外食",
        ),
        SimpleNamespace(
            id=12,
            category_id=9,
            category=SimpleNamespace(name="交通"),
            currency_code="USD",
            budget_amount=Decimal("100"),
            note=None,
        ),
    ]
    actual_rows = [
        {
            "category_id": 7,
            "category_name": "外食",
            "category_type": "expense",
            "currency_code": "TWD",
            "total_amount": Decimal("1200"),
            "transaction_count": 4,
        },
        {
            "category_id": 8,
            "category_name": "日用品",
            "category_type": "expense",
            "currency_code": "TWD",
            "total_amount": Decimal("250"),
            "transaction_count": 2,
        },
        {
            "category_id": 9,
            "category_name": "交通",
            "category_type": "expense",
            "currency_code": "USD",
            "total_amount": Decimal("20"),
            "transaction_count": 1,
        },
        {
            "category_id": 10,
            "category_name": "薪資",
            "category_type": "income",
            "currency_code": "TWD",
            "total_amount": Decimal("50000"),
            "transaction_count": 1,
        },
    ]

    items, summaries = aggregate_monthly_budget_comparison(budgets, actual_rows)

    by_key = {(item["category_id"], item["currency_code"]): item for item in items}
    food = by_key[(7, "TWD")]
    assert food["budget_amount"] == Decimal("1000")
    assert food["actual_amount"] == Decimal("1200")
    assert food["remaining_amount"] == Decimal("-200")
    assert food["usage_percentage"] == Decimal("120.00")
    assert food["over_budget_amount"] == Decimal("200")
    assert food["transaction_count"] == 4

    unbudgeted = by_key[(8, "TWD")]
    assert unbudgeted["has_budget"] is False
    assert unbudgeted["budget_amount"] is None
    assert unbudgeted["usage_percentage"] is None
    assert unbudgeted["actual_amount"] == Decimal("250")

    transit = by_key[(9, "USD")]
    assert transit["budget_amount"] == Decimal("100")
    assert transit["actual_amount"] == Decimal("20")
    assert transit["remaining_amount"] == Decimal("80")
    assert transit["usage_percentage"] == Decimal("20.00")

    summary_by_currency = {row["currency_code"]: row for row in summaries}
    assert summary_by_currency["TWD"]["total_budget_amount"] == Decimal("1000")
    assert summary_by_currency["TWD"]["total_actual_amount"] == Decimal("1450")
    assert summary_by_currency["TWD"]["actual_for_budgeted_categories"] == Decimal("1200")
    assert summary_by_currency["TWD"]["remaining_budget_amount"] == Decimal("-200")
    assert summary_by_currency["TWD"]["over_budget_category_count"] == 1
    assert summary_by_currency["USD"]["total_budget_amount"] == Decimal("100")
    assert summary_by_currency["USD"]["total_actual_amount"] == Decimal("20")
    assert summary_by_currency["USD"]["remaining_budget_amount"] == Decimal("80")


def test_monthly_budget_upsert_normalizes_currency_and_note():
    request = MonthlyBudgetUpsert(
        category_id=5,
        year=2026,
        month=12,
        currency_code=" twd ",
        budget_amount="1234.5000",
        note="  每月預算  ",
    )
    assert request.currency_code == "TWD"
    assert request.note == "每月預算"
    assert request.budget_amount == Decimal("1234.5000")


@pytest.mark.parametrize(
    "currency,amount",
    [
        ("US", "10"),
        ("US1", "10"),
        ("USDT", "10"),
        ("TWD", "0"),
        ("TWD", "-1"),
    ],
)
def test_monthly_budget_upsert_rejects_invalid_currency_or_nonpositive_amount(currency, amount):
    with pytest.raises(ValueError):
        MonthlyBudgetUpsert(
            category_id=1,
            year=2026,
            month=1,
            currency_code=currency,
            budget_amount=amount,
        )


def test_monthly_budget_model_matches_new_alembic_revision():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    from app.database import Base
    from app.models.monthly_budget import MonthlyBudget

    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = scripts.get_revision("c8d0e2f4a6b8")

    assert revision is not None
    assert revision.down_revision == "b3c5d7e9f1a2"
    assert scripts.get_current_head() == "c8d0e2f4a6b8"
    assert "monthly_budgets" in Base.metadata.tables

    table = MonthlyBudget.__table__
    assert {
        "family_id", "category_id", "year", "month", "currency_code",
        "budget_amount", "created_by", "updated_by", "voided_at",
        "voided_by", "void_reason"
    } <= set(table.c.keys())
    assert "uq_monthly_budgets_active_period_category_currency" in {
        index.name for index in table.indexes
    }
    assert "ck_monthly_budgets_amount_positive" in {
        constraint.name for constraint in table.constraints
    }
