
import json
import os
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.database import check_database_connection

# --------------------------------------------------
# Routers
# --------------------------------------------------

from app.routers.auth import router as auth_router
from app.routers.family import router as family_router
from app.routers.family_invitations import router as family_invitations_router
from app.routers.roles import router as family_roles_router
from app.routers.audit_log import router as audit_log_router
from app.routers.account import router as account_router
from app.routers.category import router as category_router
from app.routers.bill import router as bill_router
from app.routers.bill_payment import router as bill_payment_router
from app.routers.attachment import router as attachment_router
from app.routers.ocr_task import router as ocr_task_router
from app.routers.recurring_bill import router as recurring_bill_router
from app.routers.transaction import router as transaction_router
from app.routers.transfer import router as transfer_router

from app.routers.credit_card_payment import (
    router as credit_card_payment_router,
)

from app.routers.household_report import (
    router as household_report_router,
)

from app.routers.monthly_report import (
    router as monthly_report_router,
)

from app.routers.daily_report import (
    router as daily_report_router,
)

from app.routers.yearly_report import (
    router as yearly_report_router,
)

from app.routers.category_report import (
    router as category_report_router,
)

from app.routers.account_report import (
    router as account_report_router,
)

from app.routers.account_transaction import (
    router as account_transaction_router,
)

from app.routers.account_overview import (
    router as account_overview_router,
)
from app.routers.g01_07 import router as g01_07_router
from app.routers.bank_import import router as bank_import_router
from app.routers.reconciliation import router as reconciliation_router
from app.routers.einvoice import router as einvoice_router


# --------------------------------------------------
# FastAPI Application
# --------------------------------------------------

app = FastAPI(
    title="家庭記帳系統",
    description="全家共用的家庭財務管理系統",
    version="1.0.0",
)


# --------------------------------------------------
# Register Routers
# --------------------------------------------------

app.include_router(auth_router)
app.include_router(family_router)
app.include_router(family_invitations_router)
app.include_router(family_roles_router)
app.include_router(audit_log_router)
app.include_router(account_router)
app.include_router(category_router)
app.include_router(bill_router)
app.include_router(bill_payment_router)
app.include_router(attachment_router)
app.include_router(ocr_task_router)
app.include_router(recurring_bill_router)
app.include_router(transaction_router)
app.include_router(transfer_router)
app.include_router(credit_card_payment_router)

app.include_router(household_report_router)
app.include_router(monthly_report_router)
app.include_router(daily_report_router)
app.include_router(yearly_report_router)
app.include_router(category_report_router)
app.include_router(account_report_router)
app.include_router(account_transaction_router)
app.include_router(account_overview_router)
app.include_router(g01_07_router)
app.include_router(bank_import_router)
app.include_router(reconciliation_router)
app.include_router(einvoice_router)


# --------------------------------------------------
# Web application
# --------------------------------------------------

app.mount(
    "/static",
    StaticFiles(directory="static"),
    name="static",
)


@app.get("/")
def home():
    """Serve the responsive family finance web application."""
    return FileResponse("static/index.html")


@app.get("/app-config")
def app_config():
    """Return public frontend configuration only; never expose OAuth secrets."""
    return {
        "google_client_id": os.getenv("GOOGLE_CLIENT_ID", ""),
        # 採買明細等正式資料庫遷移完成後，再由 Render 環境變數開啟。
        "purchase_line_items_enabled": os.getenv(
            "PURCHASE_LINE_ITEMS_ENABLED", ""
        ).strip().lower() in {"1", "true", "yes", "on"},
    }



# --------------------------------------------------
# Public merchant-name lookup (Taiwan business registry)
# --------------------------------------------------

def _query_gcis_registry(dataset_id: str, filter_field: str, tax_id: str):
    """Query the Ministry of Economic Affairs' public business registry API."""
    query = urlencode(
        {
            "$format": "json",
            "$filter": f"{filter_field} eq {tax_id}",
            "$skip": 0,
            "$top": 1,
        }
    )
    request = Request(
        f"https://data.gcis.nat.gov.tw/od/data/api/{dataset_id}?{query}",
        headers={
            "Accept": "application/json",
            "User-Agent": "FamilyFinance/1.0 (public business registry lookup)",
        },
    )
    with urlopen(request, timeout=3.0) as response:
        payload = json.loads(response.read().decode("utf-8-sig"))

    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        for key in ("data", "Data", "results", "Results"):
            value = payload.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
        return [payload]
    return []


def _lookup_public_merchant(tax_id: str):
    # App 3 supplies the registered company name; the commercial registry
    # endpoint covers sole proprietorships and other registered businesses.
    sources = (
        (
            "236EE382-4942-41A9-BD03-CA0709025E7C",
            "Business_Accounting_NO",
            "Company_Name",
            "Company_Status_Desc",
            "公司登記",
        ),
        (
            "426D5542-5F05-43EB-83F9-F1300F14E1F1",
            "President_No",
            "Business_Name",
            "Business_Current_Status_Desc",
            "商業登記",
        ),
    )
    successful_queries = 0
    for dataset_id, filter_field, name_field, status_field, registry_type in sources:
        try:
            records = _query_gcis_registry(dataset_id, filter_field, tax_id)
            successful_queries += 1
        except Exception:
            # Government public-data services may occasionally be unavailable.
            # A lookup failure must never prevent the user from reviewing an invoice.
            continue
        for record in records:
            name = str(record.get(name_field) or "").strip()
            if name:
                return {
                    "found": True,
                    "tax_id": tax_id,
                    "name": name[:100],
                    "registry_type": registry_type,
                    "status": str(record.get(status_field) or "").strip() or None,
                    "source": "經濟部商工行政資料開放平台",
                }

    return {
        "found": False,
        "unavailable": successful_queries == 0,
        "tax_id": tax_id,
        "name": None,
        "message": (
            "官方登記資料服務暫時無法連線。"
            if successful_queries == 0
            else "查無可用的公司或商業登記名稱。"
        ),
    }


@app.get("/api/public/merchant-lookup/{tax_id}")
def public_merchant_lookup(tax_id: str):
    """Resolve a seller tax ID to a public registered company/business name."""
    normalized = str(tax_id or "").strip()
    if len(normalized) != 8 or not normalized.isdigit() or normalized == "00000000":
        raise HTTPException(status_code=422, detail="賣方統一編號必須為 8 碼數字。")
    return _lookup_public_merchant(normalized)

# --------------------------------------------------
# Health Check
# --------------------------------------------------

@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "framework": "FastAPI",
    }


# --------------------------------------------------
# Database Health Check
# --------------------------------------------------

@app.get("/health/db")
def database_health_check():
    try:
        check_database_connection()

        return {
            "status": "ok",
            "database": "connected",
        }

    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Database connection failed",
        )
