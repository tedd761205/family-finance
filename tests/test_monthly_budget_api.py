from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.routers import monthly_budget as monthly_budget_router
from app.schemas.monthly_budget import MonthlyBudgetUpsert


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
    def __init__(self):
        self.added = []
        self.committed = False
        self.rolled_back = False

    def query(self, _model):
        return _BudgetQuery()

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
