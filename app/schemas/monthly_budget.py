
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class MonthlyBudgetUpsert(BaseModel):
    category_id: int = Field(..., gt=0)
    year: int = Field(..., ge=2000, le=2100)
    month: int = Field(..., ge=1, le=12)
    currency_code: str = Field(..., min_length=3, max_length=3)
    budget_amount: Decimal = Field(..., gt=0, max_digits=20, decimal_places=4)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("currency_code", mode="before")
    @classmethod
    def validate_currency_code(cls, value: str) -> str:
        normalized = value.strip().upper()
        if len(normalized) != 3 or not normalized.isalpha() or not normalized.isascii():
            raise ValueError("幣別代碼必須是 3 個英文字母")
        return normalized

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value: str | None) -> str | None:
        value = value.strip() if value is not None else None
        return value or None


class MonthlyBudgetVoidRequest(BaseModel):
    reason: str = Field(default="調整每月預算", min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("停用原因不可空白")
        return value


class MonthlyBudgetRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    category_id: int
    category_name: str
    year: int
    month: int
    currency_code: str
    budget_amount: Decimal
    note: str | None = None
    created_by: int
    updated_by: int | None = None
    created_at: datetime
    updated_at: datetime


class MonthlyBudgetMutationResponse(BaseModel):
    success: bool
    message: str
    budget: MonthlyBudgetRecord


class MonthlyBudgetItem(BaseModel):
    budget_id: int | None = None
    category_id: int | None = None
    category_name: str
    currency_code: str
    budget_amount: Decimal | None = None
    actual_amount: Decimal
    remaining_amount: Decimal | None = None
    usage_percentage: Decimal | None = None
    over_budget_amount: Decimal
    transaction_count: int = Field(..., ge=0)
    has_budget: bool
    note: str | None = None


class MonthlyBudgetCurrencySummary(BaseModel):
    currency_code: str
    total_budget_amount: Decimal
    total_actual_amount: Decimal
    actual_for_budgeted_categories: Decimal
    remaining_budget_amount: Decimal
    over_budget_category_count: int = Field(..., ge=0)
    budgeted_category_count: int = Field(..., ge=0)
    unbudgeted_category_count: int = Field(..., ge=0)


class MonthlyBudgetReportResponse(BaseModel):
    family_id: int
    year: int
    month: int
    budget_scope: Literal["own", "family"]
    actual_scope: Literal["own", "family"]
    items: list[MonthlyBudgetItem]
    currency_summaries: list[MonthlyBudgetCurrencySummary]


class MonthlyBudgetMessageResponse(BaseModel):
    success: bool
    message: str
