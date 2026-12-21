
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy.orm import Session, joinedload

from app.models.monthly_budget import MonthlyBudget
from app.services.category_report import calculate_category_summary


ZERO = Decimal("0.0000")
PERCENT = Decimal("0.01")


def aggregate_monthly_budget_comparison(budgets, actual_rows):
    """Combine budget rows and categorized expense rows without mixing currencies."""
    grouped = {}

    for budget in budgets:
        currency = str(budget.currency_code)
        key = (int(budget.category_id), currency)
        category = getattr(budget, "category", None)
        row = grouped.setdefault(
            key,
            {
                "budget_id": int(budget.id),
                "category_id": int(budget.category_id),
                "category_name": getattr(category, "name", None) or "已停用分類",
                "currency_code": currency,
                "budget_amount": Decimal(str(budget.budget_amount)),
                "actual_amount": ZERO,
                "transaction_count": 0,
                "has_budget": True,
                "note": budget.note,
            },
        )
        row["budget_amount"] = Decimal(str(budget.budget_amount))
        row["budget_id"] = int(budget.id)
        row["note"] = budget.note

    for item in actual_rows or []:
        if item.get("category_type") != "expense":
            continue
        currency = str(item.get("currency_code") or "")
        if not currency:
            continue
        category_id = item.get("category_id")
        key = (int(category_id) if category_id is not None else 0, currency)
        row = grouped.setdefault(
            key,
            {
                "budget_id": None,
                "category_id": category_id,
                "category_name": item.get("category_name") or "未分類",
                "currency_code": currency,
                "budget_amount": None,
                "actual_amount": ZERO,
                "transaction_count": 0,
                "has_budget": False,
                "note": None,
            },
        )
        row["actual_amount"] += Decimal(str(item.get("total_amount") or 0))
        row["transaction_count"] += int(item.get("transaction_count") or 0)
        if item.get("category_name"):
            row["category_name"] = item["category_name"]

    items = []
    by_currency = defaultdict(
        lambda: {
            "total_budget_amount": ZERO,
            "total_actual_amount": ZERO,
            "actual_for_budgeted_categories": ZERO,
            "remaining_budget_amount": ZERO,
            "over_budget_category_count": 0,
            "budgeted_category_count": 0,
            "unbudgeted_category_count": 0,
        }
    )

    for row in grouped.values():
        currency = row["currency_code"]
        actual = row["actual_amount"]
        summary = by_currency[currency]
        summary["total_actual_amount"] += actual

        if row["has_budget"]:
            budget = row["budget_amount"]
            remaining = budget - actual
            usage = (
                (actual / budget * Decimal("100")).quantize(PERCENT, rounding=ROUND_HALF_UP)
                if budget > 0
                else None
            )
            over_budget = max(ZERO, actual - budget)
            row["remaining_amount"] = remaining
            row["usage_percentage"] = usage
            row["over_budget_amount"] = over_budget
            summary["total_budget_amount"] += budget
            summary["actual_for_budgeted_categories"] += actual
            summary["budgeted_category_count"] += 1
            summary["remaining_budget_amount"] += remaining
            if over_budget > ZERO:
                summary["over_budget_category_count"] += 1
        else:
            row["remaining_amount"] = None
            row["usage_percentage"] = None
            row["over_budget_amount"] = ZERO
            summary["unbudgeted_category_count"] += 1

        items.append(row)

    items.sort(
        key=lambda item: (
            item["currency_code"],
            not item["has_budget"],
            -item["actual_amount"],
            item["category_name"],
        )
    )

    summaries = [
        {"currency_code": currency, **values}
        for currency, values in sorted(by_currency.items())
    ]
    return items, summaries


def calculate_monthly_budget_report(
    db: Session,
    *,
    family_id: int,
    year: int,
    month: int,
    transaction_created_by: int | None = None,
    budget_created_by: int | None = None,
) -> dict:
    """Return budget-versus-actual expenses for one Taiwan-local calendar month."""
    if family_id <= 0:
        raise ValueError("family_id 必須大於 0")
    if year < 2000 or year > 2100:
        raise ValueError("年份必須介於 2000 至 2100")
    if month < 1 or month > 12:
        raise ValueError("月份必須介於 1 至 12")

    budget_query = (
        db.query(MonthlyBudget)
        .options(joinedload(MonthlyBudget.category))
        .filter(
            MonthlyBudget.family_id == family_id,
            MonthlyBudget.year == year,
            MonthlyBudget.month == month,
            MonthlyBudget.voided_at.is_(None),
        )
    )
    if budget_created_by is not None:
        budget_query = budget_query.filter(
            MonthlyBudget.created_by == budget_created_by
        )
    budgets = budget_query.order_by(
        MonthlyBudget.currency_code.asc(),
        MonthlyBudget.category_id.asc(),
    ).all()

    from calendar import monthrange
    from datetime import date

    start_date = date(year, month, 1)
    end_date = date(year, month, monthrange(year, month)[1])
    actual_report = calculate_category_summary(
        db=db,
        family_id=family_id,
        start_date=start_date,
        end_date=end_date,
        transaction_type="expense",
        created_by=transaction_created_by,
    )
    items, currency_summaries = aggregate_monthly_budget_comparison(
        budgets,
        actual_report.get("categories") or [],
    )

    return {
        "family_id": family_id,
        "year": year,
        "month": month,
        "items": items,
        "currency_summaries": currency_summaries,
    }
