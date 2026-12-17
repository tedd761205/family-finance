
"""
家庭記帳系統：家庭收支報表 API

功能：
1. 查詢家庭收支統計。
2. 支援指定日期區間。
3. 支援不同幣別分開統計。
4. 套用家庭權限。
5. 套用 own / family 資料範圍。
"""

import csv
import io
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi.responses import Response
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    status,
)
from sqlalchemy.orm import Session, aliased

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import (
    require_permission,
    require_data_scope,
)
from app.models.user import User
from app.models.bill import Bill
from app.models.bill_payment import BillPayment
from app.models.transaction import Transaction
from app.services.household_report import (
    calculate_household_summary,
)
from app.schemas.household_report import (
    HouseholdReportResponse,
)


router = APIRouter(
    prefix="/reports",
    tags=["Household Reports"],
)


def check_report_permission(
    db: Session,
    user_id: int,
    family_id: int,
):
    try:
        return require_permission(
            db=db,
            user_id=user_id,
            family_id=family_id,
            permission_code="reports.view",
        )
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        )


def check_report_scope(
    db: Session,
    roles: list,
    family_id: int,
):
    try:
        return require_data_scope(
            db=db,
            roles=roles,
            family_id=family_id,
            resource="transactions",
        )
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        )


@router.get(
    "/household-summary",
    response_model=HouseholdReportResponse,
    summary="查詢家庭收支統計",
)
def get_household_summary(
    family_id: int = Query(..., gt=0),
    start_date: datetime | None = Query(default=None),
    end_date: datetime | None = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # ----------------------------------------------------
    # 權限檢查
    # ----------------------------------------------------

    _, roles = check_report_permission(
        db=db,
        user_id=current_user.id,
        family_id=family_id,
    )

    scope = check_report_scope(
        db=db,
        roles=roles,
        family_id=family_id,
    )

    # ----------------------------------------------------
    # 日期驗證
    # ----------------------------------------------------

    if (
        start_date is not None
        and end_date is not None
        and start_date > end_date
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="開始日期不可晚於結束日期",
        )

    # ----------------------------------------------------
    # 取得統計資料
    # ----------------------------------------------------

    try:
        result = calculate_household_summary(
            db=db,
            family_id=family_id,
            start_date=start_date,
            end_date=end_date,
        )

        # ------------------------------------------------
        # own 資料範圍
        # ------------------------------------------------

        if scope == "own":
            query = db.query(Transaction).filter(
                Transaction.family_id == family_id,
                Transaction.created_by == current_user.id,
                Transaction.is_voided.is_(False),
            )

            if start_date is not None:
                query = query.filter(
                    Transaction.transaction_date >= start_date,
                )

            if end_date is not None:
                query = query.filter(
                    Transaction.transaction_date <= end_date,
                )

            own_transactions = query.all()

            # own 範圍需重新使用相同統計規則。
            from collections import defaultdict
            from decimal import Decimal

            income_by_currency = defaultdict(
                lambda: Decimal("0.0000")
            )
            expense_by_currency = defaultdict(
                lambda: Decimal("0.0000")
            )

            for transaction in own_transactions:

                if transaction.transaction_type == "opening_balance":
                    continue

                if transaction.credit_card_payment_id is not None:
                    continue

                amount = Decimal(transaction.amount)
                currency = transaction.currency_code

                if transaction.transfer_id is not None:
                    if (
                        transaction.related_transaction_id is None
                        and transaction.transaction_type == "expense"
                    ):
                        expense_by_currency[currency] += amount
                    continue

                if transaction.transaction_type == "income":
                    if (
                        transaction.account.account_type
                        == "credit_card"
                    ):
                        continue

                    income_by_currency[currency] += amount

                elif transaction.transaction_type == "expense":
                    expense_by_currency[currency] += amount

            currencies = sorted(
                set(income_by_currency)
                | set(expense_by_currency)
            )

            result = {
                "family_id": family_id,
                "total_income": [
                    {
                        "currency_code": currency,
                        "amount": income_by_currency[currency],
                    }
                    for currency in currencies
                ],
                "total_expense": [
                    {
                        "currency_code": currency,
                        "amount": expense_by_currency[currency],
                    }
                    for currency in currencies
                ],
                "net_amount": [
                    {
                        "currency_code": currency,
                        "amount": (
                            income_by_currency[currency]
                            - expense_by_currency[currency]
                        ),
                    }
                    for currency in currencies
                ],
                "transaction_count": len(own_transactions),
            }

        result["start_date"] = (
            start_date.isoformat()
            if start_date is not None
            else None
        )

        result["end_date"] = (
            end_date.isoformat()
            if end_date is not None
            else None
        )

        return result

    except HTTPException:
        raise

    except Exception:
        raise


# ------------------------------------------------------------
# 已實現匯兌損益（帳單退款備忘報表；不建立任何帳務分錄）
# ------------------------------------------------------------

_TAIPEI = ZoneInfo("Asia/Taipei")


def _local_payment_datetime(value: datetime) -> datetime:
    """Convert stored payment time to Taiwan local time for display/grouping."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=_TAIPEI)
    return value.astimezone(_TAIPEI)


def _fx_decimal_text(value: Decimal) -> str:
    return format(Decimal(value), ".4f")


def _query_realized_fx_rows(
    db: Session,
    *,
    family_id: int,
    start_date: date | None,
    end_date: date | None,
    created_by: int | None,
    account_id: int | None,
):
    """Read active, non-zero FX refund rows and their original payment/bill."""
    original_payment = aliased(BillPayment)
    query = (
        db.query(BillPayment, Bill, original_payment)
        .join(Bill, Bill.id == BillPayment.bill_id)
        .join(
            original_payment,
            original_payment.id == BillPayment.original_payment_id,
        )
        .filter(
            BillPayment.family_id == family_id,
            Bill.family_id == family_id,
            original_payment.family_id == family_id,
            BillPayment.payment_type == "refund",
            BillPayment.is_voided.is_(False),
            BillPayment.exchange_difference != Decimal("0"),
            original_payment.payment_type == "payment",
            original_payment.is_voided.is_(False),
        )
    )

    if created_by is not None:
        query = query.filter(BillPayment.created_by == created_by)
    if account_id is not None:
        query = query.filter(BillPayment.account_id == account_id)
    if start_date is not None:
        start_at = datetime.combine(start_date, time.min, tzinfo=_TAIPEI)
        query = query.filter(BillPayment.payment_date >= start_at)
    if end_date is not None:
        end_exclusive = datetime.combine(
            end_date + timedelta(days=1), time.min, tzinfo=_TAIPEI
        )
        query = query.filter(BillPayment.payment_date < end_exclusive)

    return query.order_by(
        BillPayment.payment_date.asc(), BillPayment.id.asc()
    ).all()


def _build_realized_fx_report(
    db: Session,
    *,
    family_id: int,
    start_date: date | None,
    end_date: date | None,
    created_by: int | None,
    account_id: int | None,
) -> dict:
    rows = _query_realized_fx_rows(
        db,
        family_id=family_id,
        start_date=start_date,
        end_date=end_date,
        created_by=created_by,
        account_id=account_id,
    )
    grouped: dict[tuple[str, int, str], dict] = {}

    refund_details = []
    for refund, bill, original_payment in rows:
        local_time = _local_payment_datetime(refund.payment_date)
        month = local_time.strftime("%Y-%m")
        currency = refund.account_currency_code
        difference = Decimal(refund.exchange_difference)
        key = (month, refund.account_id, currency)

        if key not in grouped:
            grouped[key] = {
                "month": month,
                "account_id": refund.account_id,
                "account_currency_code": currency,
                "gross_gain_amount": Decimal("0.0000"),
                "gross_loss_amount": Decimal("0.0000"),
                "net_amount": Decimal("0.0000"),
                "refund_count": 0,
            }

        summary = grouped[key]
        if difference > 0:
            summary["gross_gain_amount"] += difference
            result = "gain"
        else:
            summary["gross_loss_amount"] += abs(difference)
            result = "loss"
        summary["net_amount"] += difference
        summary["refund_count"] += 1

        refund_details.append({
            "refund_id": refund.id,
            "payment_date": local_time.isoformat(timespec="seconds"),
            "bill_id": bill.id,
            "bill_number": bill.bill_number,
            "bill_title": bill.title,
            "original_payment_id": original_payment.id,
            "refund_amount": _fx_decimal_text(refund.amount),
            "bill_currency_code": refund.currency_code,
            "account_id": refund.account_id,
            "account_amount": _fx_decimal_text(refund.account_amount),
            "account_currency_code": currency,
            "original_exchange_rate": format(
                Decimal(original_payment.exchange_rate), ".10f"
            ),
            "refund_exchange_rate": format(
                Decimal(refund.exchange_rate), ".10f"
            ),
            "exchange_difference": _fx_decimal_text(difference),
            "result": result,
        })

    summary_rows = []
    for key in sorted(grouped):
        item = grouped[key]
        summary_rows.append({
            **item,
            "gross_gain_amount": _fx_decimal_text(item["gross_gain_amount"]),
            "gross_loss_amount": _fx_decimal_text(item["gross_loss_amount"]),
            "net_amount": _fx_decimal_text(item["net_amount"]),
        })

    return {
        "success": True,
        "family_id": family_id,
        "start_date": start_date.isoformat() if start_date else None,
        "end_date": end_date.isoformat() if end_date else None,
        "account_id": account_id,
        "summary": summary_rows,
        "refunds": refund_details,
        "refund_count": len(refund_details),
    }


def _realized_fx_report_scope(
    db: Session,
    current_user: User,
    family_id: int,
) -> str:
    _, roles = check_report_permission(
        db=db, user_id=current_user.id, family_id=family_id
    )
    return check_report_scope(db=db, roles=roles, family_id=family_id)


def _validate_realized_fx_dates(
    start_date: date | None,
    end_date: date | None,
) -> None:
    if start_date is not None and end_date is not None and start_date > end_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="開始日期不可晚於結束日期",
        )


@router.get(
    "/realized-fx-summary",
    summary="查詢已實現匯兌損益",
)
def get_realized_fx_summary(
    family_id: int = Query(..., gt=0),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    account_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List active refund FX differences, grouped by month/account/currency."""
    scope = _realized_fx_report_scope(db, current_user, family_id)
    _validate_realized_fx_dates(start_date, end_date)

    return _build_realized_fx_report(
        db,
        family_id=family_id,
        start_date=start_date,
        end_date=end_date,
        created_by=current_user.id if scope == "own" else None,
        account_id=account_id,
    )


@router.get(
    "/realized-fx-summary.csv",
    summary="下載已實現匯兌損益 CSV",
)
def export_realized_fx_summary_csv(
    family_id: int = Query(..., gt=0),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    account_id: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export the complete matching result set; never rely on UI pagination."""
    scope = _realized_fx_report_scope(db, current_user, family_id)
    _validate_realized_fx_dates(start_date, end_date)

    report = _build_realized_fx_report(
        db,
        family_id=family_id,
        start_date=start_date,
        end_date=end_date,
        created_by=current_user.id if scope == "own" else None,
        account_id=account_id,
    )

    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow([
        "退款日期",
        "帳單編號",
        "帳單名稱",
        "退款紀錄編號",
        "原付款紀錄編號",
        "退款金額",
        "帳單幣別",
        "實際退款入帳金額",
        "帳戶幣別",
        "帳戶編號",
        "原付款匯率",
        "退款匯率",
        "匯兌損益",
        "結果",
    ])
    for item in report["refunds"]:
        writer.writerow([
            item["payment_date"],
            item["bill_number"] or "",
            item["bill_title"],
            item["refund_id"],
            item["original_payment_id"],
            item["refund_amount"],
            item["bill_currency_code"],
            item["account_amount"],
            item["account_currency_code"],
            item["account_id"],
            item["original_exchange_rate"],
            item["refund_exchange_rate"],
            item["exchange_difference"],
            "匯兌收益" if item["result"] == "gain" else "匯兌損失",
        ])

    filename = (
        "realized-fx-"
        + (start_date.isoformat() if start_date else "all")
        + "-"
        + (end_date.isoformat() if end_date else "all")
        + ".csv"
    )
    return Response(
        content="\ufeff" + output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
