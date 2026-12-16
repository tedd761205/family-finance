from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from main import app


@pytest.fixture
def financial_identity_client(monkeypatch):
    from app.database import engine, get_db

    monkeypatch.setenv("JWT_SECRET_KEY", "account-identity-test-secret-key-32-bytes")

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
def ensure_financial_identity_schema():
    from app.database import Base, engine
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    yield


def seed_permissions():
    from app.database import engine
    from app.models.permission import Permission
    from app.permission_catalog import PERMISSION_CATALOG

    with Session(engine) as db:
        existing = {item.code for item in db.query(Permission).all()}
        for item in PERMISSION_CATALOG:
            if item["code"] not in existing:
                db.add(Permission(**item))
        db.commit()


def create_family(client, suffix=None):
    suffix = suffix or uuid4().hex
    seed_permissions()
    email = f"account-identity-{suffix}@example.com"
    password = "Account-identity-test-password-123!"

    registered = client.post("/auth/register", json={
        "email": email,
        "password": password,
        "display_name": "帳戶一致性測試",
    })
    assert registered.status_code == 201, registered.text

    login = client.post("/auth/login", json={
        "email": email,
        "password": password,
    })
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    family = client.post("/families", headers=headers, json={
        "name": f"帳戶一致性測試家庭 {suffix}",
        "currency": "TWD",
    })
    assert family.status_code == 201, family.text
    return headers, family.json()["family_id"]


def create_account(client, headers, family_id, name, account_type, currency="TWD"):
    response = client.post(
        f"/accounts?family_id={family_id}",
        headers=headers,
        json={
            "name": name,
            "account_type": account_type,
            "currency_code": currency,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def add_opening_balance(client, headers, family_id, account, amount):
    response = client.post(
        f"/transactions?family_id={family_id}",
        headers=headers,
        json={
            "account_id": account["id"],
            "transaction_type": "opening_balance",
            "amount": str(amount),
            "currency_code": account["currency_code"],
            "transaction_date": "2026-12-16T00:00:00+08:00",
            "description": "期初餘額",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def account_balances(client, headers, family_id):
    response = client.get(
        f"/accounts/balances?family_id={family_id}",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return {
        item["account_id"]: Decimal(str(item["balance"]))
        for item in response.json()["balances"]
    }


def test_financial_account_identity_is_locked_after_active_or_voided_transactions(
    financial_identity_client,
):
    from app.database import engine
    from app.models.transaction import Transaction

    client = financial_identity_client
    headers, family_id = create_family(client)
    account = create_account(client, headers, family_id, "台幣銀行帳戶", "bank")

    add_opening_balance(client, headers, family_id, account, "1250.0000")

    change_currency_while_active = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"currency_code": "USD"},
    )
    assert change_currency_while_active.status_code == 409
    assert "不可變更帳戶類型或幣別" in change_currency_while_active.json()["detail"]

    change_type_while_active = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"account_type": "credit_card"},
    )
    assert change_type_while_active.status_code == 409

    # A voided row is still financial history and must keep the original
    # account currency/type stable.
    with Session(engine) as db:
        row = db.query(Transaction).filter(
            Transaction.family_id == family_id,
            Transaction.account_id == account["id"],
        ).one()
        row.is_voided = True
        row.voided_at = datetime.now(timezone.utc)
        db.commit()

    change_currency_after_void = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"currency_code": "USD"},
    )
    assert change_currency_after_void.status_code == 409

    change_type_after_void = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"account_type": "credit_card"},
    )
    assert change_type_after_void.status_code == 409

    rename = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"name": "台幣主要銀行帳戶", "institution_name": "測試銀行"},
    )
    assert rename.status_code == 200, rename.text
    assert rename.json()["name"] == "台幣主要銀行帳戶"
    assert rename.json()["currency_code"] == "TWD"
    assert rename.json()["account_type"] == "bank"


def test_account_without_transaction_history_can_change_currency_and_type(
    financial_identity_client,
):
    client = financial_identity_client
    headers, family_id = create_family(client)
    account = create_account(client, headers, family_id, "尚未使用帳戶", "bank")

    updated = client.patch(
        f"/accounts/{account['id']}?family_id={family_id}",
        headers=headers,
        json={"account_type": "time_deposit", "currency_code": "USD"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["account_type"] == "time_deposit"
    assert updated.json()["currency_code"] == "USD"


def test_account_overview_includes_time_deposit_and_e_wallet_assets(
    financial_identity_client,
):
    client = financial_identity_client
    headers, family_id = create_family(client)
    bank = create_account(client, headers, family_id, "銀行", "bank")
    deposit = create_account(client, headers, family_id, "定期存款", "time_deposit")
    wallet = create_account(client, headers, family_id, "電子支付", "e_wallet")
    card = create_account(client, headers, family_id, "信用卡", "credit_card")

    add_opening_balance(client, headers, family_id, bank, "1000.0000")
    add_opening_balance(client, headers, family_id, deposit, "2000.0000")
    add_opening_balance(client, headers, family_id, wallet, "3000.0000")
    add_opening_balance(client, headers, family_id, card, "750.0000")

    response = client.get(
        f"/reports/account-overview?family_id={family_id}",
        headers=headers,
    )
    assert response.status_code == 200, response.text

    summary = response.json()["currency_summaries"]
    assert len(summary) == 1
    assert summary[0]["currency_code"] == "TWD"
    assert Decimal(str(summary[0]["total_asset_balance"])) == Decimal("6000.0000")
    assert Decimal(str(summary[0]["total_credit_card_debt"])) == Decimal("750.0000")
    assert Decimal(str(summary[0]["net_position"])) == Decimal("5250.0000")
    assert summary[0]["asset_account_count"] == 3
    assert summary[0]["credit_card_count"] == 1


def test_transfer_create_update_and_void_keep_account_balances_and_report_net_of_principal(
    financial_identity_client,
):
    client = financial_identity_client
    headers, family_id = create_family(client)
    source = create_account(client, headers, family_id, "轉出帳戶", "bank")
    destination = create_account(client, headers, family_id, "轉入帳戶", "cash")
    add_opening_balance(client, headers, family_id, source, "1000.0000")
    add_opening_balance(client, headers, family_id, destination, "200.0000")

    created = client.post(
        f"/transfers?family_id={family_id}",
        headers=headers,
        json={
            "from_account_id": source["id"],
            "to_account_id": destination["id"],
            "amount": "500.0000",
            "currency_code": "TWD",
            "transfer_date": "2026-12-16T10:00:00+08:00",
            "description": "家庭帳戶調度",
            "fee_amount": "10.0000",
            "fee_account_id": source["id"],
        },
    )
    assert created.status_code == 201, created.text
    transfer_id = created.json()["id"]

    balances_after_create = account_balances(client, headers, family_id)
    assert balances_after_create[source["id"]] == Decimal("490.0000")
    assert balances_after_create[destination["id"]] == Decimal("700.0000")

    detail = client.get(
        f"/transfers/{transfer_id}?family_id={family_id}",
        headers=headers,
    )
    assert detail.status_code == 200, detail.text
    rows = detail.json()["transactions"]
    assert len(rows) == 3
    assert sum(row["transaction_type"] == "expense" for row in rows) == 2
    assert sum(row["transaction_type"] == "income" for row in rows) == 1
    pair = [row for row in rows if row["related_transaction_id"] is not None]
    assert len(pair) == 2
    assert pair[0]["related_transaction_id"] == pair[1]["id"]
    assert pair[1]["related_transaction_id"] == pair[0]["id"]

    updated = client.patch(
        f"/transfers/{transfer_id}?family_id={family_id}",
        headers=headers,
        json={"amount": "400.0000", "fee_amount": "5.0000"},
    )
    assert updated.status_code == 200, updated.text
    balances_after_update = account_balances(client, headers, family_id)
    assert balances_after_update[source["id"]] == Decimal("595.0000")
    assert balances_after_update[destination["id"]] == Decimal("600.0000")

    report = client.get(
        f"/reports/monthly-summary?family_id={family_id}&year=2026&month=12",
        headers=headers,
    )
    assert report.status_code == 200, report.text
    assert report.json()["total_expense"] == [
        {"currency_code": "TWD", "amount": "5.0000"}
    ]
    assert report.json()["total_income"] == [
        {"currency_code": "TWD", "amount": "0.0000"}
    ]

    voided = client.delete(
        f"/transfers/{transfer_id}?family_id={family_id}",
        headers=headers,
    )
    assert voided.status_code == 200, voided.text
    balances_after_void = account_balances(client, headers, family_id)
    assert balances_after_void[source["id"]] == Decimal("1000.0000")
    assert balances_after_void[destination["id"]] == Decimal("200.0000")

    final_detail = client.get(
        f"/transfers/{transfer_id}?family_id={family_id}",
        headers=headers,
    )
    assert final_detail.status_code == 200
    assert all(row["is_voided"] for row in final_detail.json()["transactions"])


def test_credit_card_payment_create_update_and_void_keep_both_balances_and_stay_out_of_household_income_expense(
    financial_identity_client,
):
    client = financial_identity_client
    headers, family_id = create_family(client)
    source = create_account(client, headers, family_id, "繳款來源帳戶", "bank")
    card = create_account(client, headers, family_id, "家庭信用卡", "credit_card")
    add_opening_balance(client, headers, family_id, source, "1000.0000")
    add_opening_balance(client, headers, family_id, card, "500.0000")

    created = client.post(
        f"/credit-card-payments?family_id={family_id}",
        headers=headers,
        json={
            "from_account_id": source["id"],
            "credit_card_account_id": card["id"],
            "amount": "200.0000",
            "currency_code": "TWD",
            "payment_date": "2026-12-16T11:00:00+08:00",
            "description": "信用卡帳單繳款",
        },
    )
    assert created.status_code == 201, created.text
    payment_id = created.json()["id"]

    balances_after_create = account_balances(client, headers, family_id)
    assert balances_after_create[source["id"]] == Decimal("800.0000")
    assert balances_after_create[card["id"]] == Decimal("300.0000")

    updated = client.patch(
        f"/credit-card-payments/{payment_id}?family_id={family_id}",
        headers=headers,
        json={"amount": "150.0000", "description": "信用卡帳單更正"},
    )
    assert updated.status_code == 200, updated.text
    balances_after_update = account_balances(client, headers, family_id)
    assert balances_after_update[source["id"]] == Decimal("850.0000")
    assert balances_after_update[card["id"]] == Decimal("350.0000")

    report = client.get(
        f"/reports/monthly-summary?family_id={family_id}&year=2026&month=12",
        headers=headers,
    )
    assert report.status_code == 200, report.text
    assert report.json()["total_income"] == []
    assert report.json()["total_expense"] == []

    voided = client.delete(
        f"/credit-card-payments/{payment_id}?family_id={family_id}",
        headers=headers,
    )
    assert voided.status_code == 200, voided.text
    balances_after_void = account_balances(client, headers, family_id)
    assert balances_after_void[source["id"]] == Decimal("1000.0000")
    assert balances_after_void[card["id"]] == Decimal("500.0000")

    detail = client.get(
        f"/credit-card-payments/{payment_id}?family_id={family_id}",
        headers=headers,
    )
    assert detail.status_code == 200, detail.text
    assert len(detail.json()["transactions"]) == 2
    assert all(row["is_voided"] for row in detail.json()["transactions"])



def test_account_report_endpoints_respect_own_account_and_transaction_scopes(
    financial_identity_client,
):
    from app.database import engine
    from app.models.family_member import FamilyMember
    from app.models.member_role import MemberRole
    from app.models.permission import Permission
    from app.models.role import Role
    from app.models.role_data_scope import RoleDataScope
    from app.models.role_permission import RolePermission
    from app.models.user import User

    client = financial_identity_client
    owner_headers, family_id = create_family(client)
    other_member_account = create_account(
        client, owner_headers, family_id, "其他成員的私人帳戶", "bank"
    )
    add_opening_balance(
        client, owner_headers, family_id, other_member_account, "800.0000"
    )

    # Create a second family member whose role grants reports and write access,
    # but limits both account and transaction data to records they created.
    suffix = uuid4().hex
    email = f"account-scope-{suffix}@example.com"
    password = "Account-scope-test-password-123!"
    registered = client.post("/auth/register", json={
        "email": email,
        "password": password,
        "display_name": "本人範圍測試成員",
    })
    assert registered.status_code == 201, registered.text

    permission_codes = {
        "reports.view",
        "accounts.create",
        "transactions.create",
    }
    with Session(engine) as db:
        member_user = db.query(User).filter(User.email == email).one()
        family_member = FamilyMember(
            family_id=family_id,
            user_id=member_user.id,
            status="active",
        )
        role = Role(
            family_id=family_id,
            name=f"本人資料範圍角色-{suffix[:8]}",
            description="測試帳戶與交易 own 範圍",
            is_system=False,
            is_active=True,
        )
        db.add(family_member)
        db.add(role)
        db.flush()

        permission_map = {
            item.code: item
            for item in db.query(Permission).filter(
                Permission.code.in_(permission_codes)
            ).all()
        }
        assert set(permission_map) == permission_codes
        for code in permission_codes:
            db.add(RolePermission(
                role_id=role.id,
                permission_id=permission_map[code].id,
            ))

        db.add_all([
            RoleDataScope(
                role_id=role.id,
                family_id=family_id,
                resource="accounts",
                scope="own",
            ),
            RoleDataScope(
                role_id=role.id,
                family_id=family_id,
                resource="transactions",
                scope="own",
            ),
            MemberRole(
                family_member_id=family_member.id,
                role_id=role.id,
                family_id=family_id,
            ),
        ])
        db.commit()

    login = client.post("/auth/login", json={
        "email": email,
        "password": password,
    })
    assert login.status_code == 200, login.text
    own_headers = {
        "Authorization": f"Bearer {login.json()['access_token']}"
    }

    own_account = create_account(
        client, own_headers, family_id, "本人可見帳戶", "bank"
    )
    add_opening_balance(
        client, own_headers, family_id, own_account, "100.0000"
    )

    overview = client.get(
        f"/reports/account-overview?family_id={family_id}",
        headers=own_headers,
    )
    assert overview.status_code == 200, overview.text
    overview_data = overview.json()
    assert overview_data["account_count"] == 1
    assert [item["account_id"] for item in overview_data["accounts"]] == [
        own_account["id"]
    ]
    assert overview_data["accounts"][0]["account_name"] == "本人可見帳戶"
    assert Decimal(str(
        overview_data["currency_summaries"][0]["total_asset_balance"]
    )) == Decimal("100.0000")

    # An account owned by another family member must not be enumerable by
    # the account-transaction report, even though the requester may view
    # their own transactions within the family.
    other_account_transactions = client.get(
        f"/reports/account-transactions?family_id={family_id}"
        f"&account_id={other_member_account['id']}",
        headers=own_headers,
    )
    assert other_account_transactions.status_code == 404

    own_account_transactions = client.get(
        f"/reports/account-transactions?family_id={family_id}"
        f"&account_id={own_account['id']}",
        headers=own_headers,
    )
    assert own_account_transactions.status_code == 200, own_account_transactions.text
    assert own_account_transactions.json()["total_count"] == 1

    other_account_summary = client.get(
        f"/reports/account-summary?family_id={family_id}"
        f"&account_id={other_member_account['id']}",
        headers=own_headers,
    )
    assert other_account_summary.status_code == 404


def test_bill_refund_credit_card_refund_voids_and_all_reports_stay_consistent(
    financial_identity_client,
):
    client = financial_identity_client
    headers, family_id = create_family(client)
    bank = create_account(client, headers, family_id, "退款測試銀行", "bank")
    card = create_account(client, headers, family_id, "退款測試信用卡", "credit_card")
    add_opening_balance(client, headers, family_id, bank, "1000.0000")
    add_opening_balance(client, headers, family_id, card, "300.0000")

    suffix = uuid4().hex
    bill_response = client.post(
        f"/bills?family_id={family_id}",
        headers=headers,
        json={
            "bill_number": f"REFUND-{suffix[:12]}",
            "title": "報表一致性測試帳單",
            "bill_date": "2026-12-01",
            "due_date": "2026-12-31",
            "original_amount": "1000.0000",
            "tax_amount": "0",
            "discount_amount": "0",
            "currency_code": "TWD",
        },
    )
    assert bill_response.status_code == 201, bill_response.text
    bill_id = bill_response.json()["id"]

    payment_date = "2026-12-16T10:00:00+08:00"

    def create_bill_payment(amount):
        response = client.post(
            f"/bill-payments?family_id={family_id}",
            headers=headers,
            json={
                "bill_id": bill_id,
                "account_id": bank["id"],
                "amount": amount,
                "currency_code": "TWD",
                "payment_date": payment_date,
                "description": "跨報表一致性測試付款",
            },
        )
        assert response.status_code == 201, response.text
        return response.json()

    first_payment = create_bill_payment("400.0000")
    second_payment = create_bill_payment("200.0000")

    refund_response = client.post(
        f"/bill-payments/{first_payment['id']}/refund?family_id={family_id}",
        headers=headers,
        json={
            "account_id": bank["id"],
            "amount": "100.0000",
            "currency_code": "TWD",
            "payment_date": payment_date,
            "description": "退回銀行帳戶的帳單退款",
        },
    )
    assert refund_response.status_code == 201, refund_response.text
    bill_refund = refund_response.json()

    def create_card_transaction(transaction_type, amount, description):
        response = client.post(
            f"/transactions?family_id={family_id}",
            headers=headers,
            json={
                "account_id": card["id"],
                "transaction_type": transaction_type,
                "amount": amount,
                "currency_code": "TWD",
                "transaction_date": payment_date,
                "description": description,
            },
        )
        assert response.status_code == 201, response.text
        return response.json()

    card_expense = create_card_transaction(
        "expense", "200.0000", "信用卡消費"
    )
    card_refund = create_card_transaction(
        "income", "50.0000", "信用卡退款"
    )

    def amount_map(rows):
        return {
            item["currency_code"]: Decimal(str(item["amount"]))
            for item in rows
        }

    def snapshot():
        monthly_response = client.get(
            f"/reports/monthly-summary?family_id={family_id}&year=2026&month=12",
            headers=headers,
        )
        daily_response = client.get(
            f"/reports/daily-summary?family_id={family_id}&report_date=2026-12-16",
            headers=headers,
        )
        category_response = client.get(
            f"/reports/category-summary?family_id={family_id}"
            "&start_date=2026-12-16&end_date=2026-12-16",
            headers=headers,
        )
        bank_summary_response = client.get(
            f"/reports/account-summary?family_id={family_id}"
            f"&account_id={bank['id']}&start_date=2026-12-16&end_date=2026-12-16",
            headers=headers,
        )
        card_summary_response = client.get(
            f"/reports/account-summary?family_id={family_id}"
            f"&account_id={card['id']}&start_date=2026-12-16&end_date=2026-12-16",
            headers=headers,
        )
        bank_transactions_response = client.get(
            f"/reports/account-transactions?family_id={family_id}"
            f"&account_id={bank['id']}&start_date=2026-12-16&end_date=2026-12-16",
            headers=headers,
        )
        card_transactions_response = client.get(
            f"/reports/account-transactions?family_id={family_id}"
            f"&account_id={card['id']}&start_date=2026-12-16&end_date=2026-12-16",
            headers=headers,
        )
        overview_response = client.get(
            f"/reports/account-overview?family_id={family_id}",
            headers=headers,
        )
        balances_response = client.get(
            f"/accounts/balances?family_id={family_id}",
            headers=headers,
        )

        responses = [
            monthly_response,
            daily_response,
            category_response,
            bank_summary_response,
            card_summary_response,
            bank_transactions_response,
            card_transactions_response,
            overview_response,
            balances_response,
        ]
        for response in responses:
            assert response.status_code == 200, response.text

        overview_data = overview_response.json()
        return {
            "monthly": monthly_response.json(),
            "daily": daily_response.json(),
            "category": category_response.json(),
            "bank_summary": bank_summary_response.json(),
            "card_summary": card_summary_response.json(),
            "bank_transactions": bank_transactions_response.json(),
            "card_transactions": card_transactions_response.json(),
            "overview": overview_data,
            "balances": {
                item["account_id"]: Decimal(str(item["balance"]))
                for item in balances_response.json()["balances"]
            },
            "overview_accounts": {
                item["account_id"]: item
                for item in overview_data["accounts"]
            },
        }

    def assert_household_totals(data, income, expense, count, income_count, expense_count):
        expected_income = Decimal(income)
        expected_expense = Decimal(expense)

        assert amount_map(data["monthly"]["total_income"]).get(
            "TWD", Decimal("0")
        ) == expected_income
        assert amount_map(data["monthly"]["total_expense"]).get(
            "TWD", Decimal("0")
        ) == expected_expense
        assert data["monthly"]["transaction_count"] == count

        assert amount_map(data["daily"]["total_income"]).get(
            "TWD", Decimal("0")
        ) == expected_income
        assert amount_map(data["daily"]["total_expense"]).get(
            "TWD", Decimal("0")
        ) == expected_expense
        assert data["daily"]["transaction_count"] == count

        category = data["category"]
        assert amount_map(category["total_income"]).get(
            "TWD", Decimal("0")
        ) == expected_income
        assert amount_map(category["total_expense"]).get(
            "TWD", Decimal("0")
        ) == expected_expense
        assert category["income_transaction_count"] == income_count
        assert category["expense_transaction_count"] == expense_count
        assert sum(
            item["transaction_count"]
            for item in category["categories"]
            if item["category_type"] == "income"
        ) == income_count
        assert sum(
            item["transaction_count"]
            for item in category["categories"]
            if item["category_type"] == "expense"
        ) == expense_count
        assert data["monthly"]["transaction_count"] == (
            data["daily"]["transaction_count"]
        )
        assert data["monthly"]["transaction_count"] == (
            category["income_transaction_count"]
            + category["expense_transaction_count"]
        )

    # Active state: bank-account bill refund is household income;
    # credit-card refund reduces card debt but is excluded from household income.
    before_void = snapshot()
    assert_household_totals(
        before_void, "100.0000", "800.0000", 4, 1, 3
    )

    bank_summary = before_void["bank_summary"]
    assert Decimal(str(bank_summary["opening_balance"])) == Decimal("1000.0000")
    assert Decimal(str(bank_summary["total_income"])) == Decimal("100.0000")
    assert Decimal(str(bank_summary["total_expense"])) == Decimal("600.0000")
    assert Decimal(str(bank_summary["current_balance"])) == Decimal("500.0000")
    assert bank_summary["transaction_count"] == 4
    assert before_void["bank_transactions"]["total_count"] == 4

    card_summary = before_void["card_summary"]
    assert Decimal(str(card_summary["opening_balance"])) == Decimal("300.0000")
    assert Decimal(str(card_summary["total_income"])) == Decimal("0.0000")
    assert Decimal(str(card_summary["total_expense"])) == Decimal("200.0000")
    assert Decimal(str(card_summary["credit_card_refund_amount"])) == Decimal("50.0000")
    assert Decimal(str(card_summary["current_balance"])) == Decimal("450.0000")
    assert card_summary["credit_card_refund_count"] == 1
    assert card_summary["transaction_count"] == 3
    assert before_void["card_transactions"]["total_count"] == 3

    assert before_void["balances"][bank["id"]] == Decimal("500.0000")
    assert before_void["balances"][card["id"]] == Decimal("450.0000")
    overview_summary = before_void["overview"]["currency_summaries"][0]
    assert Decimal(str(overview_summary["total_asset_balance"])) == Decimal("500.0000")
    assert Decimal(str(overview_summary["total_credit_card_debt"])) == Decimal("450.0000")
    assert Decimal(str(overview_summary["net_position"])) == Decimal("50.0000")

    # Voiding the bill refund removes household income and restores bank balance.
    void_bill_refund = client.delete(
        f"/bill-payments/{bill_refund['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_bill_refund.status_code == 200, void_bill_refund.text

    after_bill_refund_void = snapshot()
    assert_household_totals(
        after_bill_refund_void, "0", "800.0000", 3, 0, 3
    )
    assert Decimal(str(
        after_bill_refund_void["bank_summary"]["current_balance"]
    )) == Decimal("400.0000")
    assert after_bill_refund_void["bank_summary"]["transaction_count"] == 3
    assert after_bill_refund_void["bank_transactions"]["total_count"] == 3
    assert after_bill_refund_void["balances"][bank["id"]] == Decimal("400.0000")

    bill_after_refund_void = client.get(
        f"/bills/{bill_id}?family_id={family_id}",
        headers=headers,
    )
    assert bill_after_refund_void.status_code == 200
    assert bill_after_refund_void.json()["paid_amount"] == "600.0000"

    # Voiding the credit-card refund changes card debt, not household totals.
    void_card_refund = client.delete(
        f"/transactions/{card_refund['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_card_refund.status_code == 200, void_card_refund.text

    after_card_refund_void = snapshot()
    assert_household_totals(
        after_card_refund_void, "0", "800.0000", 3, 0, 3
    )
    assert Decimal(str(
        after_card_refund_void["card_summary"]["credit_card_refund_amount"]
    )) == Decimal("0.0000")
    assert after_card_refund_void["card_summary"]["credit_card_refund_count"] == 0
    assert Decimal(str(
        after_card_refund_void["card_summary"]["current_balance"]
    )) == Decimal("500.0000")
    assert after_card_refund_void["card_summary"]["transaction_count"] == 2
    assert after_card_refund_void["card_transactions"]["total_count"] == 2
    assert after_card_refund_void["balances"][card["id"]] == Decimal("500.0000")

    # Voiding a bill payment removes only that payment and keeps every report aligned.
    void_first_payment = client.delete(
        f"/bill-payments/{first_payment['id']}?family_id={family_id}",
        headers=headers,
    )
    assert void_first_payment.status_code == 200, void_first_payment.text

    after_payment_void = snapshot()
    assert_household_totals(
        after_payment_void, "0", "400.0000", 2, 0, 2
    )
    assert Decimal(str(
        after_payment_void["bank_summary"]["total_expense"]
    )) == Decimal("200.0000")
    assert Decimal(str(
        after_payment_void["bank_summary"]["current_balance"]
    )) == Decimal("800.0000")
    assert after_payment_void["bank_summary"]["transaction_count"] == 2
    assert after_payment_void["bank_transactions"]["total_count"] == 2
    assert after_payment_void["balances"][bank["id"]] == Decimal("800.0000")

    bill_after_payment_void = client.get(
        f"/bills/{bill_id}?family_id={family_id}",
        headers=headers,
    )
    assert bill_after_payment_void.status_code == 200
    assert bill_after_payment_void.json()["paid_amount"] == "200.0000"
    assert bill_after_payment_void.json()["remaining_amount"] == "800.0000"

    final_overview = after_payment_void["overview"]["currency_summaries"][0]
    assert Decimal(str(final_overview["total_asset_balance"])) == Decimal("800.0000")
    assert Decimal(str(final_overview["total_credit_card_debt"])) == Decimal("500.0000")
    assert Decimal(str(final_overview["net_position"])) == Decimal("300.0000")
