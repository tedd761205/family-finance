
import os
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import (
    has_permission,
    require_data_scope,
    require_permission,
)
from app.models.category import Category
from app.models.monthly_budget import MonthlyBudget
from app.models.user import User
from app.schemas.monthly_budget import (
    MonthlyBudgetMessageResponse,
    MonthlyBudgetMutationResponse,
    MonthlyBudgetRecord,
    MonthlyBudgetReportResponse,
    MonthlyBudgetUpsert,
    MonthlyBudgetVoidRequest,
)
from app.services.audit_log import add_audit_log
from app.services.monthly_budget import calculate_monthly_budget_report


router = APIRouter(prefix="/budgets", tags=["Monthly Budgets"])


def _ensure_feature_enabled():
    enabled = os.getenv("MONTHLY_BUDGETS_ENABLED", "").strip().lower()
    if enabled not in {"1", "true", "yes", "on"}:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="每月預算功能目前尚未開放。",
        )


def _get_roles(db: Session, current_user: User, family_id: int):
    try:
        _, roles = require_permission(
            db=db,
            user_id=current_user.id,
            family_id=family_id,
            permission_code="categories.view",
        )
        return roles
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


def _scope(db: Session, roles: list, family_id: int, resource: str) -> str:
    try:
        return require_data_scope(
            db=db,
            roles=roles,
            family_id=family_id,
            resource=resource,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


def _record_response(budget: MonthlyBudget) -> dict:
    return {
        "id": budget.id,
        "category_id": budget.category_id,
        "category_name": budget.category.name if budget.category else "已停用分類",
        "year": budget.year,
        "month": budget.month,
        "currency_code": budget.currency_code,
        "budget_amount": budget.budget_amount,
        "note": budget.note,
        "created_by": budget.created_by,
        "updated_by": budget.updated_by,
        "created_at": budget.created_at,
        "updated_at": budget.updated_at,
    }


def _check_category_access(
    db: Session,
    *,
    category_id: int,
    family_id: int,
    current_user: User,
    category_scope: str,
    require_active: bool,
) -> Category:
    category = (
        db.query(Category)
        .filter(
            Category.id == category_id,
            (Category.family_id.is_(None) | (Category.family_id == family_id)),
            Category.category_type == "expense",
        )
        .first()
    )
    if category is None:
        raise HTTPException(status_code=404, detail="找不到此家庭的支出分類")
    if category_scope == "own" and category.family_id is not None and category.created_by != current_user.id:
        raise HTTPException(status_code=404, detail="找不到此分類")
    if require_active and not category.is_active:
        raise HTTPException(status_code=422, detail="停用中的分類不可設定新預算")
    return category


@router.get(
    "/monthly",
    response_model=MonthlyBudgetReportResponse,
    summary="查詢每月預算與實際支出",
)
def get_monthly_budget_report(
    family_id: int = Query(..., gt=0),
    year: int = Query(..., ge=2000, le=2100),
    month: int = Query(..., ge=1, le=12),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_feature_enabled()
    try:
        _, roles = require_permission(
            db=db,
            user_id=current_user.id,
            family_id=family_id,
            permission_code="reports.view",
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))

    category_scope = _scope(db, roles, family_id, "categories")
    transaction_scope = _scope(db, roles, family_id, "transactions")
    result = calculate_monthly_budget_report(
        db,
        family_id=family_id,
        year=year,
        month=month,
        transaction_created_by=(
            current_user.id if transaction_scope == "own" else None
        ),
        budget_created_by=(
            current_user.id if category_scope == "own" else None
        ),
    )
    return {
        **result,
        "budget_scope": category_scope,
        "actual_scope": transaction_scope,
    }


@router.put(
    "/monthly",
    response_model=MonthlyBudgetMutationResponse,
    status_code=status.HTTP_200_OK,
    summary="新增或更新每月分類預算",
)
def upsert_monthly_budget(
    data: MonthlyBudgetUpsert,
    family_id: int = Query(..., gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_feature_enabled()
    roles = _get_roles(db, current_user, family_id)
    category_scope = _scope(db, roles, family_id, "categories")
    existing = (
        db.query(MonthlyBudget)
        .options(joinedload(MonthlyBudget.category))
        .filter(
            MonthlyBudget.family_id == family_id,
            MonthlyBudget.category_id == data.category_id,
            MonthlyBudget.year == data.year,
            MonthlyBudget.month == data.month,
            MonthlyBudget.currency_code == data.currency_code,
            MonthlyBudget.voided_at.is_(None),
        )
        .first()
    )

    _check_category_access(
        db,
        category_id=data.category_id,
        family_id=family_id,
        current_user=current_user,
        category_scope=category_scope,
        require_active=existing is None,
    )

    if existing is not None:
        if category_scope == "own" and existing.created_by != current_user.id:
            raise HTTPException(status_code=409, detail="此分類預算已存在，但目前資料範圍不允許修改")
        permission_code = "categories.update"
    else:
        permission_code = "categories.create"

    if not has_permission(db, roles, permission_code):
        raise HTTPException(status_code=403, detail="目前帳號沒有設定或修改預算的權限")

    old_values = None
    if existing is None:
        budget = MonthlyBudget(
            family_id=family_id,
            category_id=data.category_id,
            year=data.year,
            month=data.month,
            currency_code=data.currency_code,
            budget_amount=data.budget_amount,
            note=data.note,
            created_by=current_user.id,
        )
        db.add(budget)
        action = "create"
    else:
        budget = existing
        old_values = {
            "budget_amount": budget.budget_amount,
            "note": budget.note,
        }
        budget.budget_amount = data.budget_amount
        budget.note = data.note
        budget.updated_by = current_user.id
        action = "update"

    try:
        db.flush()
        add_audit_log(
            db,
            family_id=family_id,
            actor_user_id=current_user.id,
            action=action,
            entity_type="monthly_budget",
            entity_id=budget.id,
            old_values=old_values,
            new_values={
                "category_id": budget.category_id,
                "year": budget.year,
                "month": budget.month,
                "currency_code": budget.currency_code,
                "budget_amount": budget.budget_amount,
                "note": budget.note,
            },
            description="新增或更新每月支出分類預算",
        )
        db.commit()
        db.refresh(budget)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="此月份、分類及幣別已有預算，請重新整理後再修改。",
        ) from exc

    return {
        "success": True,
        "message": "每月預算已儲存。",
        "budget": _record_response(budget),
    }


@router.delete(
    "/monthly/{budget_id}",
    response_model=MonthlyBudgetMessageResponse,
    summary="停用每月預算並保留歷史",
)
def void_monthly_budget(
    budget_id: int,
    data: MonthlyBudgetVoidRequest,
    family_id: int = Query(..., gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_feature_enabled()
    roles = _get_roles(db, current_user, family_id)
    category_scope = _scope(db, roles, family_id, "categories")
    if not has_permission(db, roles, "categories.void"):
        raise HTTPException(status_code=403, detail="目前帳號沒有停用預算的權限")

    budget = (
        db.query(MonthlyBudget)
        .filter(
            MonthlyBudget.id == budget_id,
            MonthlyBudget.family_id == family_id,
            MonthlyBudget.voided_at.is_(None),
        )
        .first()
    )
    if budget is None:
        raise HTTPException(status_code=404, detail="找不到此預算")
    if category_scope == "own" and budget.created_by != current_user.id:
        raise HTTPException(status_code=404, detail="找不到此預算")

    old_values = {
        "budget_amount": budget.budget_amount,
        "currency_code": budget.currency_code,
        "year": budget.year,
        "month": budget.month,
        "category_id": budget.category_id,
    }
    budget.voided_at = datetime.now(timezone.utc)
    budget.voided_by = current_user.id
    budget.void_reason = data.reason
    budget.updated_by = current_user.id

    add_audit_log(
        db,
        family_id=family_id,
        actor_user_id=current_user.id,
        action="void",
        entity_type="monthly_budget",
        entity_id=budget.id,
        old_values=old_values,
        new_values={"void_reason": data.reason},
        description="停用每月支出分類預算，保留歷史紀錄",
    )
    db.commit()
    return {"success": True, "message": "預算已停用，歷史紀錄已保留。"}
