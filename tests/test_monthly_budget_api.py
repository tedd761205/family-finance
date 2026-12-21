from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.routers import monthly_budget as monthly_budget_router
from app.schemas.monthly_budget import MonthlyBudgetUpsert, MonthlyBudgetVoidRequest


class _BudgetQuery:
    def __init__(self, result=None):
        self.result = result

    def options(self, *_args, **_kwargs):
        return self

    def filter(self, *_args, **_kwargs):
        return self

    def first(self):
        return self.result


class _FakeSession:
    def __init__(self, query_result=None):
        self.query_result = query_result
        self.added = []
        self.committed = False
        self.rolled_back = False

    def query(self, _model):
        return _BudgetQuery(self.query_result)

    def add(self, item):
        item.id = 42
        item.category = SimpleNamespace(name="交通")
        now = datetime.now(timezone.utc)
        item.created_at = now
        item.updated_at = now
        self.added.append(item)

    def flush(self):
        return None

    def commit(self):
        self.committed = True

    def refresh(self, _item):
        return None

    def rollback(self):
        self.rolled_back = True


def _request():
    return MonthlyBudgetUpsert(
        category_id=5,
        year=2026,
        month=12,
        currency_code="TWD",
        budget_amount=Decimal("2000"),
        note="家庭交通預算",
    )


def test_monthly_budget_upsert_creates_budget_and_audit_log(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["finance"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(
        monthly_budget_router,
        "_check_category_access",
        lambda *_args, **_kwargs: SimpleNamespace(name="交通"),
    )
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: True)

    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )

    db = _FakeSession()
    user = SimpleNamespace(id=7)

    result = monthly_budget_router.upsert_monthly_budget(
        data=_request(),
        family_id=3,
        current_user=user,
        db=db,
    )

    assert result["success"] is True
    assert result["budget"]["id"] == 42
    assert result["budget"]["category_name"] == "交通"
    assert result["budget"]["budget_amount"] == Decimal("2000")
    assert db.committed is True
    assert len(db.added) == 1
    assert len(audit_entries) == 1
    assert audit_entries[0]["action"] == "create"
    assert audit_entries[0]["entity_type"] == "monthly_budget"


def test_monthly_budget_routes_remain_closed_when_feature_flag_is_off(monkeypatch):
    monkeypatch.delenv("MONTHLY_BUDGETS_ENABLED", raising=False)

    with pytest.raises(HTTPException) as error:
        monthly_budget_router._ensure_feature_enabled()

    assert error.value.status_code == 503
    assert error.value.detail == "每月預算功能目前尚未開放。"


def test_monthly_budget_upsert_updates_existing_budget_and_audit_log(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["finance"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(
        monthly_budget_router,
        "_check_category_access",
        lambda *_args, **_kwargs: SimpleNamespace(name="交通"),
    )
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: True)

    existing = SimpleNamespace(
        id=81,
        family_id=3,
        category_id=5,
        year=2026,
        month=12,
        currency_code="TWD",
        budget_amount=Decimal("1500"),
        note="原本預算",
        created_by=7,
        updated_by=None,
        created_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
        category=SimpleNamespace(name="交通"),
        voided_at=None,
    )
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )

    db = _FakeSession(query_result=existing)
    result = monthly_budget_router.upsert_monthly_budget(
        data=_request(),
        family_id=3,
        current_user=SimpleNamespace(id=7),
        db=db,
    )

    assert result["success"] is True
    assert result["budget"]["id"] == 81
    assert result["budget"]["budget_amount"] == Decimal("2000")
    assert result["budget"]["note"] == "家庭交通預算"
    assert existing.updated_by == 7
    assert db.added == []
    assert db.committed is True
    assert len(audit_entries) == 1
    assert audit_entries[0]["action"] == "update"
    assert audit_entries[0]["old_values"] == {
        "budget_amount": Decimal("1500"),
        "note": "原本預算",
    }


def test_monthly_budget_void_preserves_record_and_writes_audit_log(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["finance"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: True)

    existing = SimpleNamespace(
        id=91,
        family_id=3,
        created_by=7,
        budget_amount=Decimal("2000"),
        currency_code="TWD",
        year=2026,
        month=12,
        category_id=5,
        voided_at=None,
        voided_by=None,
        void_reason=None,
        updated_by=None,
    )
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )

    db = _FakeSession(query_result=existing)
    result = monthly_budget_router.void_monthly_budget(
        budget_id=91,
        data=MonthlyBudgetVoidRequest(reason="調整家庭交通預算"),
        family_id=3,
        current_user=SimpleNamespace(id=7),
        db=db,
    )

    assert result["success"] is True
    assert existing.voided_at is not None
    assert existing.voided_by == 7
    assert existing.void_reason == "調整家庭交通預算"
    assert existing.updated_by == 7
    assert db.committed is True
    assert len(audit_entries) == 1
    assert audit_entries[0]["action"] == "void"
    assert audit_entries[0]["entity_type"] == "monthly_budget"


def test_monthly_budget_create_without_permission_does_not_write(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["viewer"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(
        monthly_budget_router,
        "_check_category_access",
        lambda *_args, **_kwargs: SimpleNamespace(name="交通"),
    )
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: False)

    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )

    db = _FakeSession()
    with pytest.raises(HTTPException) as error:
        monthly_budget_router.upsert_monthly_budget(
            data=_request(),
            family_id=3,
            current_user=SimpleNamespace(id=7),
            db=db,
        )

    assert error.value.status_code == 403
    assert db.added == []
    assert db.committed is False
    assert audit_entries == []

def _existing_budget(created_by=7):
    return SimpleNamespace(
        id=101,
        family_id=3,
        category_id=5,
        year=2026,
        month=12,
        currency_code="TWD",
        budget_amount=Decimal("1500"),
        note="原本預算",
        created_by=created_by,
        updated_by=None,
        created_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
        updated_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
        category=SimpleNamespace(name="交通"),
        voided_at=None,
        voided_by=None,
        void_reason=None,
    )


def test_monthly_budget_update_without_permission_does_not_write(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["viewer"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(
        monthly_budget_router,
        "_check_category_access",
        lambda *_args, **_kwargs: SimpleNamespace(name="交通"),
    )
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: False)

    existing = _existing_budget()
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )
    db = _FakeSession(query_result=existing)

    with pytest.raises(HTTPException) as error:
        monthly_budget_router.upsert_monthly_budget(
            data=_request(),
            family_id=3,
            current_user=SimpleNamespace(id=7),
            db=db,
        )

    assert error.value.status_code == 403
    assert existing.budget_amount == Decimal("1500")
    assert existing.note == "原本預算"
    assert existing.updated_by is None
    assert db.committed is False
    assert audit_entries == []


def test_monthly_budget_void_without_permission_does_not_write(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["viewer"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "family")
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: False)

    existing = _existing_budget()
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )
    db = _FakeSession(query_result=existing)

    with pytest.raises(HTTPException) as error:
        monthly_budget_router.void_monthly_budget(
            budget_id=101,
            data=MonthlyBudgetVoidRequest(reason="無權限測試"),
            family_id=3,
            current_user=SimpleNamespace(id=7),
            db=db,
        )

    assert error.value.status_code == 403
    assert existing.voided_at is None
    assert existing.voided_by is None
    assert existing.void_reason is None
    assert existing.updated_by is None
    assert db.committed is False
    assert audit_entries == []


def test_monthly_budget_update_cannot_change_another_users_budget_in_own_scope(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["member"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "own")
    monkeypatch.setattr(
        monthly_budget_router,
        "_check_category_access",
        lambda *_args, **_kwargs: SimpleNamespace(name="交通"),
    )
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: True)

    existing = _existing_budget(created_by=8)
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )
    db = _FakeSession(query_result=existing)

    with pytest.raises(HTTPException) as error:
        monthly_budget_router.upsert_monthly_budget(
            data=_request(),
            family_id=3,
            current_user=SimpleNamespace(id=7),
            db=db,
        )

    assert error.value.status_code == 409
    assert existing.budget_amount == Decimal("1500")
    assert existing.note == "原本預算"
    assert existing.updated_by is None
    assert db.committed is False
    assert audit_entries == []


def test_monthly_budget_void_cannot_change_another_users_budget_in_own_scope(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(monthly_budget_router, "_get_roles", lambda *_args: ["member"])
    monkeypatch.setattr(monthly_budget_router, "_scope", lambda *_args: "own")
    monkeypatch.setattr(monthly_budget_router, "has_permission", lambda *_args: True)

    existing = _existing_budget(created_by=8)
    audit_entries = []
    monkeypatch.setattr(
        monthly_budget_router,
        "add_audit_log",
        lambda *_args, **kwargs: audit_entries.append(kwargs),
    )
    db = _FakeSession(query_result=existing)

    with pytest.raises(HTTPException) as error:
        monthly_budget_router.void_monthly_budget(
            budget_id=101,
            data=MonthlyBudgetVoidRequest(reason="跨使用者權限測試"),
            family_id=3,
            current_user=SimpleNamespace(id=7),
            db=db,
        )

    assert error.value.status_code == 404
    assert existing.voided_at is None
    assert existing.voided_by is None
    assert existing.void_reason is None
    assert existing.updated_by is None
    assert db.committed is False
    assert audit_entries == []


def test_monthly_budget_report_applies_own_scope_to_budgets_and_actuals(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(
        monthly_budget_router,
        "require_permission",
        lambda **_kwargs: (None, ["member"]),
    )
    monkeypatch.setattr(
        monthly_budget_router,
        "_scope",
        lambda _db, _roles, _family_id, _resource: "own",
    )
    captured = {}
    monkeypatch.setattr(
        monthly_budget_router,
        "calculate_monthly_budget_report",
        lambda _db, **kwargs: captured.update(kwargs) or {
            "family_id": kwargs["family_id"],
            "year": kwargs["year"],
            "month": kwargs["month"],
            "items": [],
            "currency_summaries": [],
        },
    )

    result = monthly_budget_router.get_monthly_budget_report(
        family_id=3,
        year=2026,
        month=12,
        current_user=SimpleNamespace(id=7),
        db=_FakeSession(),
    )

    assert result["budget_scope"] == "own"
    assert result["actual_scope"] == "own"
    assert captured["budget_created_by"] == 7
    assert captured["transaction_created_by"] == 7


def test_monthly_budget_report_keeps_family_scope_unfiltered(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")
    monkeypatch.setattr(
        monthly_budget_router,
        "require_permission",
        lambda **_kwargs: (None, ["finance"]),
    )
    monkeypatch.setattr(
        monthly_budget_router,
        "_scope",
        lambda _db, _roles, _family_id, _resource: "family",
    )
    captured = {}
    monkeypatch.setattr(
        monthly_budget_router,
        "calculate_monthly_budget_report",
        lambda _db, **kwargs: captured.update(kwargs) or {
            "family_id": kwargs["family_id"],
            "year": kwargs["year"],
            "month": kwargs["month"],
            "items": [],
            "currency_summaries": [],
        },
    )

    result = monthly_budget_router.get_monthly_budget_report(
        family_id=3,
        year=2026,
        month=12,
        current_user=SimpleNamespace(id=7),
        db=_FakeSession(),
    )

    assert result["budget_scope"] == "family"
    assert result["actual_scope"] == "family"
    assert captured["budget_created_by"] is None
    assert captured["transaction_created_by"] is None


def test_monthly_budget_report_without_reports_permission_does_not_query(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")

    def _deny_report_access(**_kwargs):
        raise PermissionError("no report access")

    monkeypatch.setattr(
        monthly_budget_router,
        "require_permission",
        _deny_report_access,
    )
    queried = []
    monkeypatch.setattr(
        monthly_budget_router,
        "calculate_monthly_budget_report",
        lambda *_args, **_kwargs: queried.append(True),
    )

    with pytest.raises(HTTPException) as error:
        monthly_budget_router.get_monthly_budget_report(
            family_id=3,
            year=2026,
            month=12,
            current_user=SimpleNamespace(id=7),
            db=_FakeSession(),
        )

    assert error.value.status_code == 403
    assert queried == []
