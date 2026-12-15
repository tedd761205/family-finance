from fastapi.testclient import TestClient

from main import app


def test_home_quick_actions_render_before_the_monthly_summary_and_reuse_existing_workspaces():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/app.js").text
        css = client.get("/static/home-quick-actions.css").text

    assert 'id="home-quick-actions"' in html
    assert html.index('id="home-quick-actions"') < html.index('id="home-finance-summary"')
    assert 'href="/static/home-quick-actions.css?v=20261215-01"' in html
    assert 'data-target="open-transactions" data-permissions="transactions.view"' in html
    assert 'data-target="open-accounts" data-permissions="accounts.view"' in html
    assert 'data-target="open-bills" data-permissions="bills.view"' in html
    assert 'data-target="open-bank-reconciliation" data-permissions="reconciliation.view"' in html
    assert 'const opener=document.getElementById(targetId);' in javascript
    assert 'if(!targetId)return;' in javascript
    assert 'opener?.click();' in javascript
    assert 'navigationButton.click();' in javascript
    assert 'if(!opener||opener.classList.contains("hidden"))return;' not in javascript
    assert 'src="/static/app.js?v=20261215-01" defer' in html
    assert "grid-template-columns: repeat(4, minmax(0, 1fr))" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css


def test_home_quick_actions_follow_family_permissions_and_hide_when_no_authorized_action_exists():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text
        css = client.get("/static/home-quick-actions.css").text

    assert 'const homeQuickActions=$("home-quick-actions");' in javascript
    assert 'const allowed=Boolean(selectedFamilyId)&&(!anyCodes.length||hasAnyCurrentFamilyPermission(anyCodes))&&allCodes.every(code=>currentFamilyPermissionCodes.has(code));' in javascript
    assert 'homeQuickActions.classList.toggle("hidden",!selectedFamilyId||!hasVisibleActions);' in javascript
    assert 'class="home-quick-action hidden"' in html
    assert '#app-view.workspace-mode #home-quick-actions' in css


def test_home_quick_actions_keep_existing_accounting_endpoints_unchanged():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text

    assert 'id="open-transactions"' in html
    assert 'id="open-accounts"' in html
    assert 'id="open-bills"' in html
    assert 'id="open-bank-reconciliation"' in html
    assert 'quickActions.addEventListener("click"' in javascript
    assert 'opener?.click();' in javascript


def test_home_offers_one_tap_income_and_expense_entry_without_removing_history_access():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/app.js").text
        css = client.get("/static/home-quick-actions.css").text

    assert 'data-transaction-type="expense"' in html
    assert 'data-transaction-type="income"' in html
    assert 'aria-label="直接新增支出"' in html
    assert 'aria-label="直接新增收入"' in html
    assert '<span class="home-quick-action-title">收支紀錄</span>' in html
    assert 'data-target="open-transactions" data-permissions="transactions.view"' in html
    assert 'const quickEntryType=button.dataset.transactionType;' in javascript
    assert 'navigationButton.dataset.quickEntryType=quickEntryType;' in javascript
    assert 'void openQuickTransactionForm(quickEntryType);' in javascript
    assert 'class="home-quick-action home-quick-action-entry hidden"' in html
    assert ".home-quick-action-entry" in css
