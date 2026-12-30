import os
import uuid
from decimal import Decimal
from pathlib import Path

import pytest
import requests
from sqlalchemy.orm import Session

# Standard regression workflows do not install browser binaries or Playwright.
# The dedicated mobile-browser workflow installs it and runs this test normally.
playwright_sync_api = pytest.importorskip(
    "playwright.sync_api",
    reason="Playwright is installed only in the dedicated mobile browser E2E workflow",
)
expect = playwright_sync_api.expect
sync_playwright = playwright_sync_api.sync_playwright

from app.database import engine
from app.models.audit_log import AuditLog
from app.models.monthly_budget import MonthlyBudget
from app.models.permission import Permission
from app.permission_catalog import PERMISSION_CATALOG


BASE_URL = os.getenv("E2E_BASE_URL", "http://127.0.0.1:8765").rstrip("/")
PASSWORD = "Mobile-Budget-E2E-Password-2026!"


def _seed_permission_catalog():
    if engine is None:
        raise RuntimeError("DATABASE_URL must point to the disposable PostgreSQL service")

    with Session(engine) as db:
        existing = {row.code for row in db.query(Permission).all()}
        for item in PERMISSION_CATALOG:
            if item["code"] not in existing:
                db.add(Permission(**item))
        db.commit()


def _assert_status(response, expected_status, action):
    assert response.status_code == expected_status, (
        f"{action} failed: HTTP {response.status_code}; response={response.text[:1200]}"
    )


def _create_test_workspace():
    _seed_permission_catalog()
    suffix = uuid.uuid4().hex
    email = f"monthly-budget-mobile-{suffix}@example.com"
    family_name = f"手機預算瀏覽器測試家庭-{suffix[:8]}"
    category_name = f"測試交通分類-{suffix[:8]}"

    with requests.Session() as api:
        registered = api.post(
            f"{BASE_URL}/auth/register",
            json={
                "email": email,
                "password": PASSWORD,
                "display_name": "手機預算 E2E 測試",
            },
            timeout=20,
        )
        _assert_status(registered, 201, "register disposable test user")

        login = api.post(
            f"{BASE_URL}/auth/login",
            json={"email": email, "password": PASSWORD},
            timeout=20,
        )
        _assert_status(login, 200, "login disposable test user")
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        family = api.post(
            f"{BASE_URL}/families",
            headers=headers,
            json={"name": family_name, "currency": "TWD"},
            timeout=20,
        )
        _assert_status(family, 201, "create disposable test family")
        family_id = family.json()["family_id"]

        category = api.post(
            f"{BASE_URL}/categories?family_id={family_id}",
            headers=headers,
            json={
                "category_type": "expense",
                "name": category_name,
                "sort_order": 900,
                "note": "只供手機瀏覽器 E2E 使用",
            },
            timeout=20,
        )
        _assert_status(category, 201, "create disposable expense category")

    return {
        "email": email,
        "family_id": family_id,
        "family_name": family_name,
        "category_id": category.json()["id"],
        "category_name": category_name,
    }


def test_monthly_budget_create_update_and_void_in_mobile_chromium():
    """Exercise real login and monthly-budget form interactions at a phone viewport.

    All users, families, categories, budgets and audit rows are created only in
    the disposable PostgreSQL service started by this GitHub Actions workflow.
    """
    workspace = _create_test_workspace()
    page_errors = []
    screenshot_path = Path("/tmp/monthly-budget-mobile-e2e.png")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 390, "height": 844},
            device_scale_factor=1,
            is_mobile=True,
            has_touch=True,
        )
        page = context.new_page()
        page.set_default_timeout(20_000)
        page.on("pageerror", lambda error: page_errors.append(str(error)))

        try:
            page.goto(BASE_URL, wait_until="domcontentloaded")
            expect(page.locator("#auth-view")).to_be_visible()
            page.locator("#email").fill(workspace["email"])
            page.locator("#password").fill(PASSWORD)
            page.locator("#submit-auth").click()

            expect(page.locator("#app-view")).to_be_visible(timeout=30_000)
            expect(page.locator("#workspace-family-name")).to_contain_text(
                workspace["family_name"], timeout=30_000
            )
            expect(page.locator("#home-finance-summary-open-reports")).to_be_visible(
                timeout=30_000
            )

            # Use the same visible home action a family member would tap.
            page.locator("#home-finance-summary-open-reports").click()
            expect(page.locator("#reports-view")).to_be_visible()
            expect(page.locator("#monthly-budget-block")).to_be_visible(timeout=20_000)
            expect(page.locator("#monthly-budget-manage-fold")).to_be_visible()

            page.locator("#monthly-budget-manage-fold > summary").click()
            category_select = page.locator("#monthly-budget-category")
            expect(category_select).to_be_enabled()
            category_select.select_option(str(workspace["category_id"]))

            page.locator("#monthly-budget-amount").fill("1200")
            page.locator("#monthly-budget-note").fill("手機瀏覽器 E2E 初始預算")

            # Confirm the input grid uses a single column on a 390px viewport.
            mobile_layout = page.locator(".monthly-budget-form-grid").evaluate(
                """element => {
                  const rect = element.getBoundingClientRect();
                  return {
                    viewportWidth: window.innerWidth,
                    left: rect.left,
                    right: rect.right,
                    columns: getComputedStyle(element).gridTemplateColumns
                  };
                }"""
            )
            assert mobile_layout["viewportWidth"] == 390
            assert mobile_layout["left"] >= 0
            assert mobile_layout["right"] <= 391
            assert len(mobile_layout["columns"].split()) == 1, mobile_layout

            page.locator("#monthly-budget-submit").click()
            budget_item = page.locator(".monthly-budget-item").filter(
                has_text=workspace["category_name"]
            )
            expect(budget_item).to_be_visible(timeout=20_000)
            expect(budget_item).to_contain_text("1,200 TWD")
            expect(budget_item).to_contain_text("手機瀏覽器 E2E 初始預算")

            # Edit through the visible item action, not by calling the API.
            budget_item.get_by_role("button", name="修改預算").click()
            expect(page.locator("#monthly-budget-submit")).to_have_text(
                "更新這個月份的預算"
            )
            page.locator("#monthly-budget-amount").fill("1800")
            page.locator("#monthly-budget-note").fill("手機瀏覽器 E2E 已更新")
            page.locator("#monthly-budget-submit").click()

            expect(budget_item).to_contain_text("1,800 TWD", timeout=20_000)
            expect(budget_item).to_contain_text("手機瀏覽器 E2E 已更新")

            # Accept the app's explicit confirmation and verify the item leaves
            # the active report while the historical database record remains.
            page.once("dialog", lambda dialog: dialog.accept())
            budget_item.get_by_role("button", name="停用預算").click()
            expect(page.locator(".monthly-budget-item")).to_have_count(0, timeout=20_000)
            expect(page.locator("#monthly-budget-empty")).to_be_visible()

            assert page_errors == [], "Uncaught browser errors: " + " | ".join(page_errors)
        except Exception:
            screenshot_path.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(screenshot_path), full_page=True)
            raise
        finally:
            context.close()
            browser.close()

    # Verify the browser really created, updated and voided one retained record,
    # and that all three operations wrote the expected audit sequence.
    with Session(engine) as db:
        budget = (
            db.query(MonthlyBudget)
            .filter(
                MonthlyBudget.family_id == workspace["family_id"],
                MonthlyBudget.category_id == workspace["category_id"],
            )
            .one()
        )
        assert budget.budget_amount == Decimal("1800.0000")
        assert budget.note == "手機瀏覽器 E2E 已更新"
        assert budget.voided_at is not None
        assert budget.voided_by == budget.created_by
        assert budget.void_reason == "使用者停用每月預算"

        audit_actions = [
            row.action
            for row in (
                db.query(AuditLog)
                .filter(
                    AuditLog.family_id == workspace["family_id"],
                    AuditLog.entity_type == "monthly_budget",
                    AuditLog.entity_id == budget.id,
                )
                .order_by(AuditLog.id.asc())
                .all()
            )
        ]
        assert audit_actions == ["create", "update", "void"]
