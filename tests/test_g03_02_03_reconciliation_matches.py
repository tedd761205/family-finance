from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.database import Base, engine
from app.models.bank_import import BankImportBatch, BankImportRow
from app.models.credit_card_payment import CreditCardPayment
from app.models.permission import Permission
from app.models.reconciliation import ReconciliationMatch
from app.models.transaction import Transaction
from app.models.user import User
from app.permission_catalog import PERMISSION_CATALOG
from main import app


@pytest.fixture(scope="session", autouse=True)
def ensure_reconciliation_match_schema():
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=engine)


@pytest.fixture
def reconciliation_match_client(monkeypatch):
    from app.database import get_db

    monkeypatch.setenv(
        "JWT_SECRET_KEY",
        "g03-02-03-match-test-secret-key-at-least-32-bytes",
    )

    def override_get_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.pop(get_db, None)


def _seed_permissions():
    with Session(engine) as db:
        existing = {item.code for item in db.query(Permission).all()}
        for item in PERMISSION_CATALOG:
            if item["code"] not in existing:
                db.add(Permission(**item))
        db.commit()


def _create_family_account(client):
    suffix = uuid4().hex
    email = f"g030203-match-{suffix}@example.com"
    password = "G03-02-03-match-test-password-123!"
    _seed_permissions()

    register = client.post(
        "/auth/register",
        json={"email": email, "password": password, "display_name": "Match Test"},
    )
    assert register.status_code == 201, register.text
    login = client.post("/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    family = client.post(
        "/families",
        headers=headers,
        json={"name": f"Match Test Family {suffix}", "currency": "TWD"},
    )
    assert family.status_code == 201, family.text
    family_id = family.json()["family_id"]

    account = client.post(
        f"/accounts?family_id={family_id}",
        headers=headers,
        json={"name": "對帳測試帳戶", "account_type": "bank", "currency_code": "TWD"},
    )
    assert account.status_code == 201, account.text

    with Session(engine) as db:
        user = db.query(User).filter(User.email == email).one()
    return headers, family_id, account.json()["id"], user.id


def _create_confirmed_statement(client, headers, family_id, account_id, user_id):
    with Session(engine) as db:
        batch = BankImportBatch(
            family_id=family_id,
            account_id=account_id,
            source_filename="match-statement.csv",
            status="previewed",
            column_mapping={"date": "日期", "amount": "金額", "description": "摘要"},
            total_rows=1,
            ready_rows=1,
            duplicate_rows=0,
            invalid_rows=0,
            imported_rows=0,
            created_by=user_id,
        )
        db.add(batch)
        db.flush()
        row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=2,
            fingerprint="d" * 64,
            transaction_date=datetime(2026, 11, 5, 1, 0, tzinfo=timezone.utc),
            transaction_type="expense",
            amount=Decimal("3000.0000"),
            currency_code="TWD",
            description="百貨公司消費",
            external_reference="BANK-MATCH-3000",
            raw_data={"日期": "2026-11-05", "金額": "-3000", "摘要": "百貨公司消費"},
            status="ready",
        )
        db.add(row)
        db.commit()
        batch_id, row_id = batch.id, row.id

    confirmed = client.post(
        f"/imports/batches/{batch_id}/confirm?family_id={family_id}",
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["statement_only"] is True

    session = client.post(
        f"/reconciliations/sessions?family_id={family_id}",
        headers=headers,
        json={
            "account_id": account_id,
            "source_batch_id": batch_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
        },
    )
    assert session.status_code == 201, session.text
    return batch_id, row_id, session.json()["session"]["id"]


def _create_transaction(db, family_id, account_id, user_id, amount, description, transaction_type="expense", external_reference=None):
    item = Transaction(
        family_id=family_id,
        account_id=account_id,
        transaction_type=transaction_type,
        amount=Decimal(amount),
        currency_code="TWD",
        transaction_date=datetime(2026, 11, 5, 2, 0, tzinfo=timezone.utc),
        description=description,
        external_reference=external_reference,
        created_by=user_id,
    )
    db.add(item)
    db.flush()
    return item.id


def test_one_statement_row_can_match_multiple_transactions_and_be_unmatched_with_audit(
    reconciliation_match_client,
):
    client = reconciliation_match_client
    headers, family_id, account_id, user_id = _create_family_account(client)
    _, row_id, session_id = _create_confirmed_statement(
        client, headers, family_id, account_id, user_id
    )

    with Session(engine) as db:
        tx1 = _create_transaction(db, family_id, account_id, user_id, "1000.0000", "百貨商品 A")
        tx2 = _create_transaction(db, family_id, account_id, user_id, "2000.0000", "百貨商品 B", external_reference="BANK-MATCH-3000")
        wrong_direction_tx = _create_transaction(
            db, family_id, account_id, user_id, "500.0000", "退款", "income"
        )
        db.commit()

    suggestions = client.post(
        f"/reconciliations/sessions/{session_id}/suggestions?family_id={family_id}",
        headers=headers,
    )
    assert suggestions.status_code == 200, suggestions.text
    suggestion_payload = suggestions.json()
    assert suggestion_payload["automatic_matches_created"] == 0
    candidates = suggestion_payload["suggestions"][0]["candidates"]
    candidate_ids = {item["transaction_id"] for item in candidates}
    assert {tx1, tx2} <= candidate_ids
    assert wrong_direction_tx not in candidate_ids
    exact_reference_candidate = next(item for item in candidates if item["transaction_id"] == tx2)
    assert exact_reference_candidate["confidence"] == "high"
    with Session(engine) as db:
        assert db.query(ReconciliationMatch).filter(
            ReconciliationMatch.session_id == session_id
        ).count() == 0

    wrong_amount = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": tx1,
            "allocated_amount": "500.0000",
        },
    )
    assert wrong_amount.status_code == 422

    wrong_direction = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": wrong_direction_tx,
            "allocated_amount": "500.0000",
        },
    )
    assert wrong_direction.status_code == 422

    first = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": tx1,
            "allocated_amount": "1000.0000",
        },
    )
    assert first.status_code == 201, first.text
    assert first.json()["bank_row"]["reconciliation_status"] == "partially_matched"
    assert first.json()["bank_row"]["remaining_amount"] == "2000.0000"
    first_match_id = first.json()["match"]["id"]

    duplicate_match = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": tx1,
            "allocated_amount": "1000.0000",
        },
    )
    assert duplicate_match.status_code == 409

    second = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": tx2,
            "allocated_amount": "2000.0000",
        },
    )
    assert second.status_code == 201, second.text
    assert second.json()["bank_row"]["reconciliation_status"] == "matched"
    assert second.json()["bank_row"]["remaining_amount"] == "0.0000"
    second_match_id = second.json()["match"]["id"]
    assert second.json()["session"]["matched_row_count"] == 1
    assert second.json()["session"]["difference_row_count"] == 0

    detail = client.get(
        f"/reconciliations/sessions/{session_id}?family_id={family_id}",
        headers=headers,
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["rows"][0]["reconciliation_status"] == "matched"
    assert len(detail.json()["rows"][0]["matches"]) == 2

    void_first = client.post(
        f"/reconciliations/sessions/{session_id}/matches/{first_match_id}/void?family_id={family_id}",
        headers=headers,
        json={"reason": "第一次配對選錯交易"},
    )
    assert void_first.status_code == 200, void_first.text
    assert void_first.json()["bank_row"]["reconciliation_status"] == "partially_matched"
    assert void_first.json()["session"]["matched_row_count"] == 0
    assert void_first.json()["session"]["difference_row_count"] == 1

    void_second = client.post(
        f"/reconciliations/sessions/{session_id}/matches/{second_match_id}/void?family_id={family_id}",
        headers=headers,
        json={"reason": "取消剩餘配對以重新核對"},
    )
    assert void_second.status_code == 200, void_second.text
    assert void_second.json()["bank_row"]["reconciliation_status"] == "unmatched"
    assert void_second.json()["bank_row"]["remaining_amount"] == "3000.0000"

    with Session(engine) as db:
        matches = db.query(ReconciliationMatch).filter(
            ReconciliationMatch.session_id == session_id
        ).all()
    assert len(matches) == 2
    assert all(item.status == "voided" and item.void_reason for item in matches)



def test_ledger_only_lists_unmatched_transactions_and_excludes_matched_voided_and_out_of_period(
    reconciliation_match_client,
):
    client = reconciliation_match_client
    headers, family_id, account_id, user_id = _create_family_account(client)
    _, row_id, session_id = _create_confirmed_statement(
        client, headers, family_id, account_id, user_id
    )

    with Session(engine) as db:
        ledger_only_id = _create_transaction(
            db, family_id, account_id, user_id, "1250.0000", "現金加值待核對"
        )
        matched_id = _create_transaction(
            db, family_id, account_id, user_id, "3000.0000", "百貨公司消費"
        )
        voided_id = _create_transaction(
            db, family_id, account_id, user_id, "700.0000", "已作廢交易"
        )
        out_of_period_id = _create_transaction(
            db, family_id, account_id, user_id, "800.0000", "期間外交易"
        )
        voided = db.query(Transaction).filter(Transaction.id == voided_id).one()
        voided.is_voided = True
        outside = db.query(Transaction).filter(Transaction.id == out_of_period_id).one()
        outside.transaction_date = datetime(2026, 12, 1, 2, 0, tzinfo=timezone.utc)
        db.commit()

    matched = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": row_id,
            "transaction_id": matched_id,
            "allocated_amount": "3000.0000",
        },
    )
    assert matched.status_code == 201, matched.text

    response = client.get(
        f"/reconciliations/sessions/{session_id}/ledger-only?family_id={family_id}",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["total"] == 1
    assert [item["id"] for item in payload["transactions"]] == [ledger_only_id]
    assert payload["transactions"][0]["status"] == "ledger_only"
    assert "不代表錯帳" in payload["notice"]


def test_ledger_only_endpoint_supports_pagination(reconciliation_match_client):
    client = reconciliation_match_client
    headers, family_id, account_id, user_id = _create_family_account(client)
    _, _, session_id = _create_confirmed_statement(
        client, headers, family_id, account_id, user_id
    )

    with Session(engine) as db:
        first_id = _create_transaction(
            db, family_id, account_id, user_id, "100.0000", "未配對 A"
        )
        second_id = _create_transaction(
            db, family_id, account_id, user_id, "200.0000", "未配對 B"
        )
        db.commit()

    response = client.get(
        f"/reconciliations/sessions/{session_id}/ledger-only?family_id={family_id}&skip=1&limit=1",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["total"] == 2
    assert len(payload["transactions"]) == 1
    assert payload["transactions"][0]["id"] == second_id
    assert payload["pagination"] == {"skip": 1, "limit": 1}


def test_credit_card_reconciliation_separates_payment_transactions_from_refunds(
    reconciliation_match_client,
):
    client = reconciliation_match_client
    headers, family_id, bank_account_id, user_id = _create_family_account(client)
    card_response = client.post(
        f"/accounts?family_id={family_id}",
        headers=headers,
        json={
            "name": "信用卡對帳測試卡",
            "account_type": "credit_card",
            "currency_code": "TWD",
        },
    )
    assert card_response.status_code == 201, card_response.text
    card_account_id = card_response.json()["id"]

    statement_date = datetime(2026, 11, 5, 1, 0, tzinfo=timezone.utc)
    with Session(engine) as db:
        batch = BankImportBatch(
            family_id=family_id,
            account_id=card_account_id,
            source_filename="credit-card-match.csv",
            status="previewed",
            column_mapping={"date": "日期", "amount": "金額", "description": "摘要"},
            total_rows=4,
            ready_rows=4,
            duplicate_rows=0,
            invalid_rows=0,
            imported_rows=0,
            created_by=user_id,
        )
        db.add(batch)
        db.flush()
        payment_row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=2,
            fingerprint="f" * 64,
            transaction_date=statement_date,
            transaction_type="income",
            amount=Decimal("1000.0000"),
            currency_code="TWD",
            description="ATM/網路繳款/本行帳戶繳款",
            raw_data={"日期": "2026-11-05", "金額": "-1000", "摘要": "ATM/網路繳款"},
            status="ready",
        )
        refund_row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=3,
            fingerprint="e" * 64,
            transaction_date=statement_date,
            transaction_type="income",
            amount=Decimal("1000.0000"),
            currency_code="TWD",
            description="網路商店退款/退貨",
            raw_data={"日期": "2026-11-05", "金額": "-1000", "摘要": "網路商店退款/退貨"},
            status="ready",
        )
        charge_row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=4,
            fingerprint="c" * 64,
            transaction_date=statement_date,
            transaction_type="expense",
            amount=Decimal("500.0000"),
            currency_code="TWD",
            description="便利商店消費",
            raw_data={"日期": "2026-11-05", "金額": "500", "摘要": "便利商店消費"},
            status="ready",
        )
        fee_row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=5,
            fingerprint="b" * 64,
            transaction_date=statement_date,
            transaction_type="expense",
            amount=Decimal("100.0000"),
            currency_code="TWD",
            description="信用卡年費",
            raw_data={"日期": "2026-11-05", "金額": "100", "摘要": "信用卡年費"},
            status="ready",
        )
        db.add_all([payment_row, refund_row, charge_row, fee_row])
        db.flush()

        payment = CreditCardPayment(
            family_id=family_id,
            from_account_id=bank_account_id,
            credit_card_account_id=card_account_id,
            amount=Decimal("1000.0000"),
            currency_code="TWD",
            payment_date=statement_date,
            description="網路繳款",
            created_by=user_id,
        )
        db.add(payment)
        db.flush()
        payment_transaction = Transaction(
            family_id=family_id,
            account_id=card_account_id,
            transaction_type="income",
            amount=Decimal("1000.0000"),
            currency_code="TWD",
            transaction_date=statement_date,
            description="網路商店退款/退貨",
            credit_card_payment_id=payment.id,
            created_by=user_id,
        )
        refund_transaction = Transaction(
            family_id=family_id,
            account_id=card_account_id,
            transaction_type="income",
            amount=Decimal("1000.0000"),
            currency_code="TWD",
            transaction_date=statement_date,
            description="網路商店退款/退貨",
            created_by=user_id,
        )
        db.add_all([payment_transaction, refund_transaction])
        db.commit()
        batch_id = batch.id
        payment_row_id = payment_row.id
        refund_row_id = refund_row.id
        payment_transaction_id = payment_transaction.id
        refund_transaction_id = refund_transaction.id

    confirmed = client.post(
        f"/imports/batches/{batch_id}/confirm?family_id={family_id}",
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["statement_only"] is True

    session_response = client.post(
        f"/reconciliations/sessions?family_id={family_id}",
        headers=headers,
        json={
            "account_id": card_account_id,
            "source_batch_id": batch_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
        },
    )
    assert session_response.status_code == 201, session_response.text
    session_id = session_response.json()["session"]["id"]

    suggestions = client.post(
        f"/reconciliations/sessions/{session_id}/suggestions?family_id={family_id}",
        headers=headers,
    )
    assert suggestions.status_code == 200, suggestions.text
    suggestions_by_row = {
        item["bank_import_row"]["id"]: item
        for item in suggestions.json()["suggestions"]
    }
    payment_suggestion = suggestions_by_row[payment_row_id]
    refund_suggestion = suggestions_by_row[refund_row_id]
    assert payment_suggestion["bank_import_row"]["credit_card_entry"]["kind"] == "payment"
    assert refund_suggestion["bank_import_row"]["credit_card_entry"]["kind"] == "refund"
    assert [item["transaction_id"] for item in payment_suggestion["candidates"]] == [
        payment_transaction_id
    ]
    assert payment_suggestion["candidates"][0]["source_label"] == "信用卡繳款"
    assert [item["transaction_id"] for item in refund_suggestion["candidates"]] == [
        refund_transaction_id
    ]

    wrong_payment_match = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": payment_row_id,
            "transaction_id": refund_transaction_id,
            "allocated_amount": "1000.0000",
        },
    )
    assert wrong_payment_match.status_code == 422
    assert "信用卡繳款" in wrong_payment_match.json()["detail"]

    wrong_refund_match = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": refund_row_id,
            "transaction_id": payment_transaction_id,
            "allocated_amount": "1000.0000",
        },
    )
    assert wrong_refund_match.status_code == 422
    assert "退款／退刷" in wrong_refund_match.json()["detail"]

    correct_payment_match = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": payment_row_id,
            "transaction_id": payment_transaction_id,
            "allocated_amount": "1000.0000",
        },
    )
    assert correct_payment_match.status_code == 201, correct_payment_match.text

    correct_refund_match = client.post(
        f"/reconciliations/sessions/{session_id}/matches?family_id={family_id}",
        headers=headers,
        json={
            "bank_import_row_id": refund_row_id,
            "transaction_id": refund_transaction_id,
            "allocated_amount": "1000.0000",
        },
    )
    assert correct_refund_match.status_code == 201, correct_refund_match.text

    detail = client.get(
        f"/reconciliations/sessions/{session_id}?family_id={family_id}",
        headers=headers,
    )
    assert detail.status_code == 200, detail.text
    rows_by_id = {item["id"]: item for item in detail.json()["rows"]}
    assert rows_by_id[payment_row_id]["credit_card_entry"]["label"] == "繳款／自動扣繳"
    assert rows_by_id[refund_row_id]["credit_card_entry"]["label"] == "退款／退刷"

    summary = detail.json()["credit_card_summary"]
    assert summary["row_count"] == 4
    assert summary["expense_total"] == "600.0000"
    assert summary["income_total"] == "2000.0000"
    assert summary["net_change"] == "-1400.0000"
    categories = {item["kind"]: item for item in summary["categories"]}
    assert categories["payment"]["count"] == 1
    assert categories["payment"]["amount"] == "1000.0000"
    assert categories["refund"]["count"] == 1
    assert categories["refund"]["amount"] == "1000.0000"
    assert categories["charge"]["amount"] == "500.0000"
    assert categories["fee"]["amount"] == "100.0000"

    paginated_detail = client.get(
        f"/reconciliations/sessions/{session_id}?family_id={family_id}&limit=1",
        headers=headers,
    )
    assert paginated_detail.status_code == 200, paginated_detail.text
    assert len(paginated_detail.json()["rows"]) == 1
    assert paginated_detail.json()["credit_card_summary"]["row_count"] == 4
    assert paginated_detail.json()["credit_card_summary"]["expense_total"] == "600.0000"


def test_ambiguous_credit_card_statement_credits_do_not_receive_automatic_candidates(
    reconciliation_match_client,
):
    client = reconciliation_match_client
    headers, family_id, bank_account_id, user_id = _create_family_account(client)
    card_response = client.post(
        f"/accounts?family_id={family_id}",
        headers=headers,
        json={
            "name": "待確認折抵測試卡",
            "account_type": "credit_card",
            "currency_code": "TWD",
        },
    )
    assert card_response.status_code == 201, card_response.text
    card_account_id = card_response.json()["id"]
    statement_date = datetime(2026, 11, 5, 1, 0, tzinfo=timezone.utc)

    with Session(engine) as db:
        batch = BankImportBatch(
            family_id=family_id,
            account_id=card_account_id,
            source_filename="credit-card-credit-adjustment.csv",
            status="previewed",
            column_mapping={"date": "日期", "amount": "金額", "description": "摘要"},
            total_rows=1,
            ready_rows=1,
            duplicate_rows=0,
            invalid_rows=0,
            imported_rows=0,
            created_by=user_id,
        )
        db.add(batch)
        db.flush()
        row = BankImportRow(
            family_id=family_id,
            batch_id=batch.id,
            row_number=2,
            fingerprint="a" * 64,
            transaction_date=statement_date,
            transaction_type="income",
            amount=Decimal("500.0000"),
            currency_code="TWD",
            description="帳單折抵調整",
            raw_data={"日期": "2026-11-05", "金額": "-500", "摘要": "帳單折抵調整"},
            status="ready",
        )
        db.add(row)
        db.add(Transaction(
            family_id=family_id,
            account_id=card_account_id,
            transaction_type="income",
            amount=Decimal("500.0000"),
            currency_code="TWD",
            transaction_date=statement_date,
            description="帳單折抵調整",
            created_by=user_id,
        ))
        db.commit()
        batch_id = batch.id
        row_id = row.id

    confirmed = client.post(
        f"/imports/batches/{batch_id}/confirm?family_id={family_id}",
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    session_response = client.post(
        f"/reconciliations/sessions?family_id={family_id}",
        headers=headers,
        json={
            "account_id": card_account_id,
            "source_batch_id": batch_id,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
        },
    )
    assert session_response.status_code == 201, session_response.text

    suggestions = client.post(
        f"/reconciliations/sessions/{session_response.json()['session']['id']}/suggestions?family_id={family_id}",
        headers=headers,
    )
    assert suggestions.status_code == 200, suggestions.text
    item = next(
        entry for entry in suggestions.json()["suggestions"]
        if entry["bank_import_row"]["id"] == row_id
    )
    assert item["bank_import_row"]["credit_card_entry"]["kind"] == "other_credit"
    assert item["candidates"] == []
