
import json
import os
import re
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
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

from app.routers.monthly_budget import router as monthly_budget_router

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
app.include_router(monthly_budget_router)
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


@app.get("/service-worker.js", include_in_schema=False)
def service_worker():
    """Serve the root-scoped PWA worker without widening static-file access."""
    return FileResponse(
        "service-worker.js",
        media_type="application/javascript",
        headers={
            "Service-Worker-Allowed": "/",
            "Cache-Control": "no-cache",
        },
    )


@app.get("/")
def home():
    """Serve the responsive family finance web application."""
    return FileResponse(
        "static/index.html",
        headers={"Cross-Origin-Opener-Policy": "same-origin-allow-popups"},
    )


@app.post("/client-diagnostics", status_code=202)
async def receive_client_diagnostics(request: Request):
    """Receive minimal, opt-in login UI diagnostics without account data."""
    content_length = request.headers.get("content-length", "")
    try:
        if content_length and int(content_length) > 4096:
            raise HTTPException(status_code=413, detail="Diagnostic payload too large")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid content length")

    origin = request.headers.get("origin")
    if origin:
        origin_host = urlsplit(origin).netloc.lower()
        request_host = request.headers.get("host", "").lower()
        if not origin_host or origin_host != request_host:
            raise HTTPException(status_code=403, detail="Invalid diagnostic origin")

    try:
        body = await request.body()
        if len(body) > 4096:
            raise HTTPException(status_code=413, detail="Diagnostic payload too large")
        payload = json.loads(body)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid diagnostic payload")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid diagnostic payload")

    def safe_text(value, limit=160):
        if not isinstance(value, str):
            return ""
        return re.sub(r"[^A-Za-z0-9_.#()×x:,; -]", "", value)[:limit]

    def safe_number(value, maximum=10000):
        if isinstance(value, bool) or not isinstance(value, int):
            return 0
        return max(0, min(value, maximum))

    trace = payload.get("login_trace", [])
    if not isinstance(trace, list):
        trace = []
    error_types = payload.get("error_types", [])
    if not isinstance(error_types, list):
        error_types = []

    record = {
        "event": safe_text(payload.get("event"), 32) or "unknown",
        "page_id": safe_text(payload.get("page_id"), 64),
        "page_age_ms": safe_number(payload.get("page_age_ms"), 3600000),
        "execution_mode": safe_text(payload.get("execution_mode"), 16),
        "session_token_present": payload.get("session_token_present") is True,
        "load_generation": safe_number(payload.get("load_generation"), 1000000),
        "active_loads": safe_text(payload.get("active_loads"), 200),
        "viewport_width": safe_number(payload.get("viewport_width")),
        "viewport_height": safe_number(payload.get("viewport_height")),
        "visibility": safe_text(payload.get("visibility"), 16),
        "has_focus": payload.get("has_focus") is True,
        "auth_display": safe_text(payload.get("auth_display"), 20),
        "app_display": safe_text(payload.get("app_display"), 20),
        "family_count": safe_number(payload.get("family_count")),
        "family_cards": safe_number(payload.get("family_cards")),
        "selected_family": payload.get("selected_family") is True,
        "load_stage": safe_text(payload.get("load_stage"), 80),
        "workspace_toggle_hit": safe_text(payload.get("workspace_toggle_hit"), 180),
        "app_navigation_hit": safe_text(payload.get("app_navigation_hit"), 180),
        "center_hit": safe_text(payload.get("center_hit"), 260),
        "active_element": safe_text(payload.get("active_element"), 100),
        "login_tab_hit": safe_text(payload.get("login_tab_hit"), 180),
        "email_hit": safe_text(payload.get("email_hit"), 180),
        "password_hit": safe_text(payload.get("password_hit"), 180),
        "submit_hit": safe_text(payload.get("submit_hit"), 180),
        "google_hit": safe_text(payload.get("google_hit"), 180),
        "iframe_summary": safe_text(payload.get("iframe_summary"), 260),
        "overlay_summary": safe_text(payload.get("overlay_summary"), 260),
        "last_interaction": safe_text(payload.get("last_interaction"), 120),
        "last_focus_event": safe_text(payload.get("last_focus_event"), 100),
        "login_trace": [safe_text(item, 90) for item in trace[:10]],
        "error_types": [safe_text(item, 40) for item in error_types[:4]],
    }

    # Never store diagnostic data in the database or record request IP,
    # cookies, credentials, input values, email addresses, or page text.
    import logging
    logging.getLogger("family_finance.login_diagnostics").warning(
        "LOGIN_CLIENT_DIAGNOSTIC %s",
        json.dumps(record, ensure_ascii=False, separators=(",", ":")),
    )
    return {"accepted": True}


@app.get("/app-config")
def app_config():
    """Return public frontend configuration only; never expose OAuth secrets."""
    return {
        "google_client_id": os.getenv("GOOGLE_CLIENT_ID", ""),
        # 採買明細等正式資料庫遷移完成後，再由 Render 環境變數開啟。
        "purchase_line_items_enabled": os.getenv(
            "PURCHASE_LINE_ITEMS_ENABLED", ""
        ).strip().lower() in {"1", "true", "yes", "on"},
        # 預算資料表已完成正式遷移；是否開放功能由 Render 環境變數控管。
        "monthly_budgets_enabled": os.getenv(
            "MONTHLY_BUDGETS_ENABLED", ""
        ).strip().lower() in {"1", "true", "yes", "on"},
    }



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
