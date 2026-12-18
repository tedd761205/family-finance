import csv
import io
from uuid import uuid4

import pytest


@pytest.fixture
def bill_payment_client(monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session
    from main import app
    from app.database import engine, get_db

    monkeypatch.setenv("JWT_SECRET_KEY", "g01-05-payment-test-secret-key-32-bytes")

    def override_get_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.pop(get_db, None)


@pytest.fixture(scope="session", autouse=True)
def ensure_bill_payment_schema():
    from app.database import Base, engine
    from app import models  # noqa: F401
    Base.metadata.create_all(bind=engine)


def seed_permissions():
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.permission import Permission
    from app.permission_catalog import PERMISSION_CATALOG

    with Session(engine) as db:
        existing = {item.code for item in db.query(Permission).all()}
        for item in PERMISSION_CATALOG:
            if item["code"] not in existing:
                db.add(Permission(**item))
        db.commit()


def setup_family_and_account(client, suffix):
    seed_permissions()
    email = f"g0105-{suffix}@example.com"
    password = "G01-05-payment-test-password-123!"
    registered = client.post("/auth/register", json={
        "email": email, "password": password, "display_name": "G-01-05 付款測試",
    })
    assert registered.status_code == 201, registered.text
    login = client.post("/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    family = client.post("/families", headers=headers, json={
        "name": f"G-01-05 付款測試家庭 {suffix}", "currency": "TWD",
    })
    assert family.status_code == 201, family.text
    family_id = family.json()["family_id"]

    account = client.post(f"/accounts?family_id={family_id}", headers=headers, json={
        "name": "測試銀行帳戶", "account_type": "bank", "currency_code": "TWD",
    })
    assert account.status_code == 201, account.text
    return headers, family_id, account.json()["id"]


def create_test_bill(client, headers, family_id, number="BILL-001", amount="1000.0000", currency_code="TWD"):
    response = client.post(f"/bills?family_id={family_id}", headers=headers, json={
        "bill_number": number, "title": "測試水電費", "bill_date": "2026-11-01",
        "due_date": "2026-11-30", "original_amount": amount,
        "tax_amount": "0", "discount_amount": "0", "currency_code": currency_code,
    })
    assert response.status_code == 201, response.text
    return response.json()


def payment_payload(bill_id, account_id, amount, currency_code="TWD", exchange_rate=None):
    payload = {
        "bill_id": bill_id, "account_id": account_id, "amount": amount,
        "currency_code": currency_code, "payment_date": "2026-11-18T10:00:00+08:00",
        "description": "測試帳單付款",
    }
    if exchange_rate is not None:
        payload["exchange_rate"] = exchange_rate
    return payload


def refund_payload(account_id, amount, currency_code="TWD", exchange_rate=None):
    payload = {
        "account_id": account_id, "amount": amount, "currency_code": currency_code,
        "payment_date": "2026-11-19T10:00:00+08:00", "description": "測試退款",
    }
    if exchange_rate is not None:
        payload["exchange_rate"] = exchange_rate
    return payload


def test_partial_payments_refunds_and_bill_balance_are_atomic(bill_payment_client):
    from sqlalchemy import select, func
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.audit_log import AuditLog
    from app.models.bill_payment import BillPayment
    from app.models.transaction import Transaction
    from app.models.account import Account
    from app.services.account_balance import calculate_account_balance
    from decimal import Decimal

    suffix = uuid4().hex
    headers, family_id, account_id = setup_family_and_account(bill_payment_client, suffix)
    bill = create_test_bill(bill_payment_client, headers, family_id)
    bill_id = bill["id"]

    first = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill_id, account_id, "400.0000"),
    )
    assert first.status_code == 201, first.text
    assert first.json()["payment_type"] == "payment"
    assert first.json()["account_amount"] == "400.0000"
    assert first.json()["account_currency_code"] == "TWD"
    assert first.json()["exchange_rate"] == "1.0000000000"
    assert first.json()["exchange_difference"] == "0.0000"

    partial = bill_payment_client.get(
        f"/bills/{bill_id}?family_id={family_id}", headers=headers,
    )
    assert partial.status_code == 200
    assert partial.json()["paid_amount"] == "400.0000"
    assert partial.json()["remaining_amount"] == "600.0000"
    assert partial.json()["status"] == "partially_paid"

    second = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill_id, account_id, "600.0000"),
    )
    assert second.status_code == 201, second.text
    paid = bill_payment_client.get(
        f"/bills/{bill_id}?family_id={family_id}", headers=headers,
    )
    assert paid.json()["paid_amount"] == "1000.0000"
    assert paid.json()["remaining_amount"] == "0.0000"
    assert paid.json()["status"] == "paid"

    overpayment = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill_id, account_id, "0.0001"),
    )
    assert overpayment.status_code == 409

    refund = bill_payment_client.post(
        f"/bill-payments/{first.json()['id']}/refund?family_id={family_id}",
        headers=headers, json=refund_payload(account_id, "150.0000"),
    )
    assert refund.status_code == 201, refund.text
    assert refund.json()["payment_type"] == "refund"
    assert refund.json()["original_payment_id"] == first.json()["id"]

    after_refund = bill_payment_client.get(
        f"/bills/{bill_id}?family_id={family_id}", headers=headers,
    )
    assert after_refund.json()["paid_amount"] == "850.0000"
    assert after_refund.json()["remaining_amount"] == "150.0000"
    assert after_refund.json()["status"] == "partially_paid"

    excess_refund = bill_payment_client.post(
        f"/bill-payments/{first.json()['id']}/refund?family_id={family_id}",
        headers=headers, json=refund_payload(account_id, "300.0000"),
    )
    assert excess_refund.status_code == 409

    payment_txn = bill_payment_client.get(
        f"/bill-payments/{first.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert payment_txn.status_code == 200
    txn_id = payment_txn.json()["transactions"][0]["id"]
    forbidden_edit = bill_payment_client.patch(
        f"/transactions/{txn_id}?family_id={family_id}", headers=headers,
        json={"description": "不允許直接修改"},
    )
    assert forbidden_edit.status_code == 400

    with Session(engine) as db:
        records = db.scalars(select(BillPayment).where(BillPayment.bill_id == bill_id)).all()
        assert len(records) == 3
        transactions = db.scalars(select(Transaction).where(
            Transaction.family_id == family_id,
            Transaction.bill_payment_id.is_not(None),
        )).all()
        assert len(transactions) == 3
        assert sorted(item.transaction_type for item in transactions) == ["expense", "expense", "income"]
        assert all(not item.is_voided for item in transactions)
        account = db.get(Account, account_id)
        balance = calculate_account_balance(db, account)
        assert balance["total_expense"] == Decimal("1000.0000")
        assert balance["total_income"] == Decimal("150.0000")
        assert balance["balance"] == Decimal("-850.0000")
        audit_count = db.scalar(select(func.count(AuditLog.id)).where(
            AuditLog.family_id == family_id,
            AuditLog.entity_type == "bill_payment",
        ))
        assert audit_count == 3

    cannot_void_original = bill_payment_client.delete(
        f"/bill-payments/{first.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert cannot_void_original.status_code == 409

    void_refund = bill_payment_client.delete(
        f"/bill-payments/{refund.json()['id']}?family_id={family_id}&reason=refund-correction",
        headers=headers,
    )
    assert void_refund.status_code == 200, void_refund.text

    void_first_payment = bill_payment_client.delete(
        f"/bill-payments/{first.json()['id']}?family_id={family_id}&reason=payment-correction",
        headers=headers,
    )
    assert void_first_payment.status_code == 200, void_first_payment.text

    final_bill = bill_payment_client.get(
        f"/bills/{bill_id}?family_id={family_id}", headers=headers,
    )
    assert final_bill.json()["paid_amount"] == "600.0000"
    assert final_bill.json()["remaining_amount"] == "400.0000"
    with Session(engine) as db:
        account = db.get(Account, account_id)
        balance = calculate_account_balance(db, account)
        assert balance["balance"] == Decimal("-600.0000")


def test_bill_cannot_be_reduced_below_net_paid_or_voided_with_balance(bill_payment_client):
    suffix = uuid4().hex
    headers, family_id, account_id = setup_family_and_account(bill_payment_client, suffix)
    bill = create_test_bill(bill_payment_client, headers, family_id, "BILL-002", "500.0000")
    payment = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill["id"], account_id, "300.0000"),
    )
    assert payment.status_code == 201, payment.text

    reduce_total = bill_payment_client.patch(
        f"/bills/{bill['id']}?family_id={family_id}", headers=headers,
        json={"original_amount": "200.0000"},
    )
    assert reduce_total.status_code == 409

    void_bill = bill_payment_client.delete(
        f"/bills/{bill['id']}?family_id={family_id}", headers=headers,
    )
    assert void_bill.status_code == 409


def test_payment_rejects_foreign_family_account(bill_payment_client):
    suffix = uuid4().hex
    headers_a, family_a, _ = setup_family_and_account(bill_payment_client, f"{suffix}-a")
    headers_b, family_b, account_b = setup_family_and_account(bill_payment_client, f"{suffix}-b")
    bill = create_test_bill(bill_payment_client, headers_a, family_a, "BILL-FOREIGN")
    response = bill_payment_client.post(
        f"/bill-payments?family_id={family_a}", headers=headers_a,
        json=payment_payload(bill["id"], account_b, "100.0000"),
    )
    assert response.status_code == 404

def test_cross_currency_bill_payment_and_partial_refunds_preserve_actual_rates(bill_payment_client):
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.transaction import Transaction
    from decimal import Decimal

    suffix = uuid4().hex
    headers, family_id, twd_account_id = setup_family_and_account(bill_payment_client, suffix)
    usd_account = bill_payment_client.post(
        f"/accounts?family_id={family_id}", headers=headers,
        json={"name": "美元帳戶", "account_type": "bank", "currency_code": "USD"},
    )
    assert usd_account.status_code == 201, usd_account.text
    usd_account_id = usd_account.json()["id"]

    # The ledger test uses opening balances dated before the bill activity.
    # Opening balances must stay in account balances/details but remain out
    # of household income/expense reports.
    for account_id, amount, description in [
        (twd_account_id, "10000.0000", "台幣帳戶期初餘額"),
        (usd_account_id, "200.0000", "美元帳戶期初餘額"),
    ]:
        opening = bill_payment_client.post(
            f"/transactions?family_id={family_id}",
            headers=headers,
            json={
                "account_id": account_id,
                "transaction_type": "opening_balance",
                "amount": amount,
                "currency_code": "TWD" if account_id == twd_account_id else "USD",
                "transaction_date": "2026-11-01T00:00:00+08:00",
                "description": description,
            },
        )
        assert opening.status_code == 201, opening.text
    bill = create_test_bill(
        bill_payment_client, headers, family_id,
        number="BILL-USD-" + suffix[:8], amount="100.0000", currency_code="USD",
    )

    missing_rate = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill["id"], twd_account_id, "100.0000", "USD"),
    )
    assert missing_rate.status_code == 422
    assert "實際付款匯率" in missing_rate.json()["detail"]

    payment = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}", headers=headers,
        json=payment_payload(bill["id"], twd_account_id, "100.0000", "USD", "32.1000000000"),
    )
    assert payment.status_code == 201, payment.text
    payment_data = payment.json()
    assert payment_data["amount"] == "100.0000"
    assert payment_data["currency_code"] == "USD"
    assert payment_data["account_amount"] == "3210.0000"
    assert payment_data["account_currency_code"] == "TWD"
    assert payment_data["exchange_rate"] == "32.1000000000"
    assert payment_data["exchange_difference"] == "0.0000"

    bill_after_payment = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}", headers=headers,
    )
    assert bill_after_payment.json()["paid_amount"] == "100.0000"
    assert bill_after_payment.json()["currency_code"] == "USD"

    payment_detail = bill_payment_client.get(
        f"/bill-payments/{payment_data['id']}?family_id={family_id}", headers=headers,
    )
    assert payment_detail.status_code == 200
    transaction = payment_detail.json()["transactions"][0]
    assert Decimal(str(transaction["amount"])) == Decimal("3210.0000")
    assert transaction["currency_code"] == "TWD"

    wrong_refund_currency_account = bill_payment_client.post(
        f"/bill-payments/{payment_data['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(usd_account_id, "20.0000", "USD", "1.0000000000"),
    )
    assert wrong_refund_currency_account.status_code == 422
    assert "退款帳戶幣別" in wrong_refund_currency_account.json()["detail"]

    first_refund = bill_payment_client.post(
        f"/bill-payments/{payment_data['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(twd_account_id, "20.0000", "USD", "31.8000000000"),
    )
    assert first_refund.status_code == 201, first_refund.text
    refund_data = first_refund.json()
    assert refund_data["amount"] == "20.0000"
    assert refund_data["currency_code"] == "USD"
    assert refund_data["account_amount"] == "636.0000"
    assert refund_data["account_currency_code"] == "TWD"
    assert refund_data["exchange_rate"] == "31.8000000000"
    assert refund_data["exchange_difference"] == "-6.0000"

    second_refund = bill_payment_client.post(
        f"/bill-payments/{payment_data['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(twd_account_id, "30.0000", "USD", "32.5000000000"),
    )
    assert second_refund.status_code == 201, second_refund.text
    assert second_refund.json()["account_amount"] == "975.0000"
    assert second_refund.json()["exchange_rate"] == "32.5000000000"
    assert second_refund.json()["exchange_difference"] == "12.0000"

    payment_history = bill_payment_client.get(
        f"/bill-payments?family_id={family_id}&bill_id={bill['id']}&limit=200",
        headers=headers,
    )
    assert payment_history.status_code == 200, payment_history.text
    history_by_id = {
        item["id"]: item for item in payment_history.json()["payments"]
    }
    assert Decimal(str(history_by_id[payment_data["id"]]["exchange_difference"])) == Decimal("0.0000")
    assert Decimal(str(history_by_id[refund_data["id"]]["exchange_difference"])) == Decimal("-6.0000")
    assert Decimal(str(history_by_id[second_refund.json()["id"]]["exchange_difference"])) == Decimal("12.0000")
    assert history_by_id[refund_data["id"]]["account_currency_code"] == "TWD"
    assert history_by_id[second_refund.json()["id"]]["account_currency_code"] == "TWD"

    final_bill = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}", headers=headers,
    )
    assert final_bill.json()["paid_amount"] == "50.0000"
    assert final_bill.json()["remaining_amount"] == "50.0000"

    with Session(engine) as db:
        transactions = db.query(Transaction).filter(
            Transaction.family_id == family_id,
            Transaction.bill_payment_id.is_not(None),
        ).order_by(Transaction.id).all()
        assert [(row.transaction_type, row.amount, row.currency_code) for row in transactions] == [
            ("expense", Decimal("3210.0000"), "TWD"),
            ("income", Decimal("636.0000"), "TWD"),
            ("income", Decimal("975.0000"), "TWD"),
        ]


    # A second bill paid from a USD account must remain in USD rather than
    # being mixed with the TWD account-side value of the first USD bill.
    usd_bill = create_test_bill(
        bill_payment_client,
        headers,
        family_id,
        number="BILL-USD-ACCOUNT-" + suffix[:8],
        amount="40.0000",
        currency_code="USD",
    )
    usd_payment = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}",
        headers=headers,
        json=payment_payload(
            usd_bill["id"], usd_account_id, "40.0000", "USD"
        ),
    )
    assert usd_payment.status_code == 201, usd_payment.text
    assert usd_payment.json()["exchange_rate"] == "1.0000000000"
    assert usd_payment.json()["exchange_difference"] == "0.0000"

    usd_refund = bill_payment_client.post(
        f"/bill-payments/{usd_payment.json()['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(usd_account_id, "10.0000", "USD"),
    )
    assert usd_refund.status_code == 201, usd_refund.text
    assert usd_refund.json()["account_amount"] == "10.0000"
    assert usd_refund.json()["account_currency_code"] == "USD"
    assert usd_refund.json()["exchange_rate"] == "1.0000000000"
    assert usd_refund.json()["exchange_difference"] == "0.0000"

    twd_bill_after_refunds = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}",
        headers=headers,
    )
    usd_bill_after_refund = bill_payment_client.get(
        f"/bills/{usd_bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert twd_bill_after_refunds.status_code == 200
    assert twd_bill_after_refunds.json()["paid_amount"] == "50.0000"
    assert twd_bill_after_refunds.json()["remaining_amount"] == "50.0000"
    assert usd_bill_after_refund.status_code == 200
    assert usd_bill_after_refund.json()["paid_amount"] == "30.0000"
    assert usd_bill_after_refund.json()["remaining_amount"] == "10.0000"

    def indexed_amounts(rows):
        return {
            row["currency_code"]: Decimal(str(row["amount"]))
            for row in rows
        }

    monthly = bill_payment_client.get(
        f"/reports/monthly-summary?family_id={family_id}&year=2026&month=11",
        headers=headers,
    )
    assert monthly.status_code == 200, monthly.text
    monthly_data = monthly.json()
    assert indexed_amounts(monthly_data["total_income"]) == {
        "TWD": Decimal("1611.0000"),
        "USD": Decimal("10.0000"),
    }
    assert indexed_amounts(monthly_data["total_expense"]) == {
        "TWD": Decimal("3210.0000"),
        "USD": Decimal("40.0000"),
    }
    assert monthly_data["transaction_count"] == 5
    assert sum(
        row["transaction_count"] for row in monthly_data["daily_reports"]
    ) == 5
    assert {
        row["currency_code"]
        for row in monthly_data["daily_reports"]
    } == {"TWD", "USD"}

    daily_payment_day = bill_payment_client.get(
        f"/reports/daily-summary?family_id={family_id}&report_date=2026-11-18",
        headers=headers,
    )
    assert daily_payment_day.status_code == 200, daily_payment_day.text
    assert indexed_amounts(daily_payment_day.json()["total_expense"]) == {
        "TWD": Decimal("3210.0000"),
        "USD": Decimal("40.0000"),
    }
    assert daily_payment_day.json()["transaction_count"] == 2

    daily_refund_day = bill_payment_client.get(
        f"/reports/daily-summary?family_id={family_id}&report_date=2026-11-19",
        headers=headers,
    )
    assert daily_refund_day.status_code == 200, daily_refund_day.text
    assert indexed_amounts(daily_refund_day.json()["total_income"]) == {
        "TWD": Decimal("1611.0000"),
        "USD": Decimal("10.0000"),
    }
    assert daily_refund_day.json()["transaction_count"] == 3

    category = bill_payment_client.get(
        f"/reports/category-summary?family_id={family_id}"
        "&start_date=2026-11-18&end_date=2026-11-19",
        headers=headers,
    )
    assert category.status_code == 200, category.text
    category_data = category.json()
    assert indexed_amounts(category_data["total_income"]) == {
        "TWD": Decimal("1611.0000"),
        "USD": Decimal("10.0000"),
    }
    assert indexed_amounts(category_data["total_expense"]) == {
        "TWD": Decimal("3210.0000"),
        "USD": Decimal("40.0000"),
    }
    assert category_data["income_transaction_count"] == 3
    assert category_data["expense_transaction_count"] == 2
    assert {
        row["currency_code"] for row in category_data["categories"]
    } == {"TWD", "USD"}

    twd_summary = bill_payment_client.get(
        f"/reports/account-summary?family_id={family_id}"
        f"&account_id={twd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    usd_summary = bill_payment_client.get(
        f"/reports/account-summary?family_id={family_id}"
        f"&account_id={usd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    assert twd_summary.status_code == 200, twd_summary.text
    assert usd_summary.status_code == 200, usd_summary.text
    twd_data = twd_summary.json()
    usd_data = usd_summary.json()

    assert twd_data["currency_code"] == "TWD"
    assert Decimal(str(twd_data["opening_balance"])) == Decimal("10000.0000")
    assert Decimal(str(twd_data["total_expense"])) == Decimal("3210.0000")
    assert Decimal(str(twd_data["total_income"])) == Decimal("1611.0000")
    assert Decimal(str(twd_data["current_balance"])) == Decimal("8401.0000")
    assert twd_data["transaction_count"] == 4

    assert usd_data["currency_code"] == "USD"
    assert Decimal(str(usd_data["opening_balance"])) == Decimal("200.0000")
    assert Decimal(str(usd_data["total_expense"])) == Decimal("40.0000")
    assert Decimal(str(usd_data["total_income"])) == Decimal("10.0000")
    assert Decimal(str(usd_data["current_balance"])) == Decimal("170.0000")
    assert usd_data["transaction_count"] == 3

    twd_details = bill_payment_client.get(
        f"/reports/account-transactions?family_id={family_id}"
        f"&account_id={twd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    usd_details = bill_payment_client.get(
        f"/reports/account-transactions?family_id={family_id}"
        f"&account_id={usd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    assert twd_details.status_code == 200, twd_details.text
    assert usd_details.status_code == 200, usd_details.text
    assert twd_details.json()["total_count"] == 4
    assert usd_details.json()["total_count"] == 3
    assert {item["currency_code"] for item in twd_details.json()["transactions"]} == {"TWD"}
    assert {item["currency_code"] for item in usd_details.json()["transactions"]} == {"USD"}

    balances = bill_payment_client.get(
        f"/accounts/balances?family_id={family_id}",
        headers=headers,
    )
    assert balances.status_code == 200, balances.text
    balance_by_account = {
        item["account_id"]: Decimal(str(item["balance"]))
        for item in balances.json()["balances"]
    }
    assert balance_by_account[twd_account_id] == Decimal("8401.0000")
    assert balance_by_account[usd_account_id] == Decimal("170.0000")

    overview = bill_payment_client.get(
        f"/reports/account-overview?family_id={family_id}",
        headers=headers,
    )
    assert overview.status_code == 200, overview.text
    overview_by_currency = {
        item["currency_code"]: item
        for item in overview.json()["currency_summaries"]
    }
    assert Decimal(str(overview_by_currency["TWD"]["total_asset_balance"])) == Decimal("8401.0000")
    assert Decimal(str(overview_by_currency["USD"]["total_asset_balance"])) == Decimal("170.0000")
    assert overview_by_currency["TWD"]["net_position"] == "8401.0000"
    assert overview_by_currency["USD"]["net_position"] == "170.0000"


    def read_account_balances():
        response = bill_payment_client.get(
            f"/accounts/balances?family_id={family_id}",
            headers=headers,
        )
        assert response.status_code == 200, response.text
        return {
            item["account_id"]: Decimal(str(item["balance"]))
            for item in response.json()["balances"]
        }

    # The original payment cannot be voided while any linked refund is active.
    blocked_twd_payment_void = bill_payment_client.delete(
        f"/bill-payments/{payment_data['id']}?family_id={family_id}",
        headers=headers,
    )
    blocked_usd_payment_void = bill_payment_client.delete(
        f"/bill-payments/{usd_payment.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert blocked_twd_payment_void.status_code == 409
    assert blocked_usd_payment_void.status_code == 409

    # Void the TWD-account refunds one by one. Bill amounts remain USD,
    # while each reversal changes the TWD cash balance by its actual
    # account-side amount.
    void_first_twd_refund = bill_payment_client.delete(
        f"/bill-payments/{refund_data['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_first_twd_refund.status_code == 200, void_first_twd_refund.text
    assert read_account_balances()[twd_account_id] == Decimal("7765.0000")
    bill_after_first_refund_void = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert Decimal(str(bill_after_first_refund_void.json()["paid_amount"])) == Decimal("70.0000")
    assert Decimal(str(bill_after_first_refund_void.json()["remaining_amount"])) == Decimal("30.0000")

    void_second_twd_refund = bill_payment_client.delete(
        f"/bill-payments/{second_refund.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_second_twd_refund.status_code == 200, void_second_twd_refund.text
    assert read_account_balances()[twd_account_id] == Decimal("6790.0000")
    bill_after_all_twd_refunds_void = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert Decimal(str(bill_after_all_twd_refunds_void.json()["paid_amount"])) == Decimal("100.0000")
    assert Decimal(str(bill_after_all_twd_refunds_void.json()["remaining_amount"])) == Decimal("0.0000")

    void_twd_payment = bill_payment_client.delete(
        f"/bill-payments/{payment_data['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_twd_payment.status_code == 200, void_twd_payment.text
    assert read_account_balances()[twd_account_id] == Decimal("10000.0000")
    final_twd_bill = bill_payment_client.get(
        f"/bills/{bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert Decimal(str(final_twd_bill.json()["paid_amount"])) == Decimal("0.0000")
    assert Decimal(str(final_twd_bill.json()["remaining_amount"])) == Decimal("100.0000")

    # Repeat the complete reversal on the same-currency USD account.
    void_usd_refund = bill_payment_client.delete(
        f"/bill-payments/{usd_refund.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_usd_refund.status_code == 200, void_usd_refund.text
    assert read_account_balances()[usd_account_id] == Decimal("160.0000")
    bill_after_usd_refund_void = bill_payment_client.get(
        f"/bills/{usd_bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert Decimal(str(bill_after_usd_refund_void.json()["paid_amount"])) == Decimal("40.0000")
    assert Decimal(str(bill_after_usd_refund_void.json()["remaining_amount"])) == Decimal("0.0000")

    void_usd_payment = bill_payment_client.delete(
        f"/bill-payments/{usd_payment.json()['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_usd_payment.status_code == 200, void_usd_payment.text
    assert read_account_balances()[usd_account_id] == Decimal("200.0000")
    final_usd_bill = bill_payment_client.get(
        f"/bills/{usd_bill['id']}?family_id={family_id}",
        headers=headers,
    )
    assert Decimal(str(final_usd_bill.json()["paid_amount"])) == Decimal("0.0000")
    assert Decimal(str(final_usd_bill.json()["remaining_amount"])) == Decimal("40.0000")

    # Once every foreign-currency payment/refund is voided, household
    # reports have no cash-flow entries; account balances retain only
    # their own-currency opening balances.
    final_monthly = bill_payment_client.get(
        f"/reports/monthly-summary?family_id={family_id}&year=2026&month=11",
        headers=headers,
    )
    final_daily = bill_payment_client.get(
        f"/reports/daily-summary?family_id={family_id}&report_date=2026-11-19",
        headers=headers,
    )
    final_category = bill_payment_client.get(
        f"/reports/category-summary?family_id={family_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    for response in (final_monthly, final_daily, final_category):
        assert response.status_code == 200, response.text
    assert final_monthly.json()["total_income"] == []
    assert final_monthly.json()["total_expense"] == []
    assert final_monthly.json()["transaction_count"] == 0
    assert final_daily.json()["total_income"] == []
    assert final_daily.json()["total_expense"] == []
    assert final_daily.json()["transaction_count"] == 0
    assert final_category.json()["total_income"] == []
    assert final_category.json()["total_expense"] == []
    assert final_category.json()["income_transaction_count"] == 0
    assert final_category.json()["expense_transaction_count"] == 0

    final_twd_summary = bill_payment_client.get(
        f"/reports/account-summary?family_id={family_id}"
        f"&account_id={twd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    final_usd_summary = bill_payment_client.get(
        f"/reports/account-summary?family_id={family_id}"
        f"&account_id={usd_account_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    assert final_twd_summary.status_code == 200, final_twd_summary.text
    assert final_usd_summary.status_code == 200, final_usd_summary.text
    assert Decimal(str(final_twd_summary.json()["current_balance"])) == Decimal("10000.0000")
    assert Decimal(str(final_twd_summary.json()["total_income"])) == Decimal("0.0000")
    assert Decimal(str(final_twd_summary.json()["total_expense"])) == Decimal("0.0000")
    assert final_twd_summary.json()["transaction_count"] == 1
    assert Decimal(str(final_usd_summary.json()["current_balance"])) == Decimal("200.0000")
    assert Decimal(str(final_usd_summary.json()["total_income"])) == Decimal("0.0000")
    assert Decimal(str(final_usd_summary.json()["total_expense"])) == Decimal("0.0000")
    assert final_usd_summary.json()["transaction_count"] == 1


def test_realized_fx_report_groups_active_refunds_by_month_currency_and_account(bill_payment_client):
    suffix = uuid4().hex
    headers, family_id, twd_account_id = setup_family_and_account(bill_payment_client, suffix)

    usd_account_response = bill_payment_client.post(
        f"/accounts?family_id={family_id}",
        headers=headers,
        json={"name": "測試美元帳戶", "account_type": "bank", "currency_code": "USD"},
    )
    assert usd_account_response.status_code == 201, usd_account_response.text
    usd_account_id = usd_account_response.json()["id"]

    usd_bill = create_test_bill(
        bill_payment_client, headers, family_id,
        number=f"FX-USD-{suffix[:8]}", amount="500.0000", currency_code="USD",
    )
    original_twd = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}",
        headers=headers,
        json=payment_payload(usd_bill["id"], twd_account_id, "100.0000", "USD", "32.1000000000"),
    )
    assert original_twd.status_code == 201, original_twd.text

    loss_refund = bill_payment_client.post(
        f"/bill-payments/{original_twd.json()['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(twd_account_id, "20.0000", "USD", "31.8000000000"),
    )
    assert loss_refund.status_code == 201, loss_refund.text

    gain_refund = bill_payment_client.post(
        f"/bill-payments/{original_twd.json()['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(twd_account_id, "30.0000", "USD", "32.5000000000"),
    )
    assert gain_refund.status_code == 201, gain_refund.text

    void_refund = bill_payment_client.post(
        f"/bill-payments/{original_twd.json()['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(twd_account_id, "5.0000", "USD", "30.0000000000"),
    )
    assert void_refund.status_code == 201, void_refund.text
    void_result = bill_payment_client.delete(
        f"/bill-payments/{void_refund.json()['id']}?family_id={family_id}&reason=exclude-from-fx-report",
        headers=headers,
    )
    assert void_result.status_code == 200, void_result.text

    twd_bill = create_test_bill(
        bill_payment_client, headers, family_id,
        number=f"FX-TWD-{suffix[:8]}", amount="1000.0000", currency_code="TWD",
    )
    original_usd = bill_payment_client.post(
        f"/bill-payments?family_id={family_id}",
        headers=headers,
        json=payment_payload(twd_bill["id"], usd_account_id, "100.0000", "TWD", "0.0310000000"),
    )
    assert original_usd.status_code == 201, original_usd.text
    usd_refund = bill_payment_client.post(
        f"/bill-payments/{original_usd.json()['id']}/refund?family_id={family_id}",
        headers=headers,
        json=refund_payload(usd_account_id, "10.0000", "TWD", "0.0320000000"),
    )
    assert usd_refund.status_code == 201, usd_refund.text

    response = bill_payment_client.get(
        f"/reports/realized-fx-summary?family_id={family_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["refund_count"] == 3
    assert len(data["summary"]) == 2


    account_list = bill_payment_client.get(
        f"/accounts?family_id={family_id}&include_inactive=true",
        headers=headers,
    )
    assert account_list.status_code == 200, account_list.text
    visible_accounts = {
        item["id"]: item["name"]
        for item in account_list.json()["accounts"]
    }
    assert visible_accounts[twd_account_id] == "測試銀行帳戶"
    assert visible_accounts[usd_account_id] == "測試美元帳戶"

    groups = {
        (item["account_currency_code"], item["account_id"]): item
        for item in data["summary"]
    }
    twd = groups[("TWD", twd_account_id)]
    assert twd["month"] == "2026-11"
    assert twd["gross_gain_amount"] == "12.0000"
    assert twd["gross_loss_amount"] == "6.0000"
    assert twd["net_amount"] == "6.0000"
    assert twd["refund_count"] == 2


    only_twd_account = bill_payment_client.get(
        f"/reports/realized-fx-summary?family_id={family_id}"
        f"&start_date=2026-11-01&end_date=2026-11-30&account_id={twd_account_id}",
        headers=headers,
    )
    assert only_twd_account.status_code == 200, only_twd_account.text
    assert only_twd_account.json()["refund_count"] == 2
    assert {row["account_id"] for row in only_twd_account.json()["refunds"]} == {twd_account_id}
    assert {row["account_currency_code"] for row in only_twd_account.json()["refunds"]} == {"TWD"}

    usd = groups[("USD", usd_account_id)]
    assert usd["gross_gain_amount"] == "0.0100"
    assert usd["gross_loss_amount"] == "0.0000"
    assert usd["net_amount"] == "0.0100"
    assert usd["refund_count"] == 1

    refund_ids = {item["refund_id"] for item in data["refunds"]}
    assert refund_ids == {
        loss_refund.json()["id"],
        gain_refund.json()["id"],
        usd_refund.json()["id"],
    }
    assert void_refund.json()["id"] not in refund_ids

    outside_range = bill_payment_client.get(
        f"/reports/realized-fx-summary?family_id={family_id}"
        "&start_date=2026-11-20&end_date=2026-11-30",
        headers=headers,
    )
    assert outside_range.status_code == 200, outside_range.text
    assert outside_range.json()["refund_count"] == 0
    assert outside_range.json()["summary"] == []

    csv_response = bill_payment_client.get(
        f"/reports/realized-fx-summary.csv?family_id={family_id}"
        "&start_date=2026-11-01&end_date=2026-11-30",
        headers=headers,
    )
    assert csv_response.status_code == 200, csv_response.text
    assert csv_response.text.startswith("\ufeff")
    assert "測試水電費" in csv_response.text
    assert "匯兌收益" in csv_response.text
    assert "匯兌損失" in csv_response.text
    csv_rows = list(csv.reader(io.StringIO(csv_response.text.lstrip("\ufeff"))))
    assert str(void_refund.json()["id"]) not in {row[3] for row in csv_rows[1:]}


    filtered_csv = bill_payment_client.get(
        f"/reports/realized-fx-summary.csv?family_id={family_id}"
        f"&start_date=2026-11-01&end_date=2026-11-30&account_id={usd_account_id}",
        headers=headers,
    )
    assert filtered_csv.status_code == 200, filtered_csv.text
    filtered_rows = list(csv.reader(io.StringIO(filtered_csv.text.lstrip("\ufeff"))))
    assert len(filtered_rows) == 2
    assert all(row[8] == "USD" for row in filtered_rows[1:])
    assert all(row[9] == str(usd_account_id) for row in filtered_rows[1:])


def test_realized_fx_report_requires_authentication(bill_payment_client):
    response = bill_payment_client.get("/reports/realized-fx-summary?family_id=1")
    assert response.status_code == 401


def test_realized_fx_report_rejects_reversed_date_range(bill_payment_client):
    suffix = uuid4().hex
    headers, family_id, _ = setup_family_and_account(bill_payment_client, suffix)
    response = bill_payment_client.get(
        f"/reports/realized-fx-summary?family_id={family_id}"
        "&start_date=2026-11-30&end_date=2026-11-01",
        headers=headers,
    )
    assert response.status_code == 422
