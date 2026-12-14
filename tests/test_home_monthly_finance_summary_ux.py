from fastapi.testclient import TestClient

from main import app


def test_home_monthly_finance_summary_is_in_overview_and_uses_existing_report_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/home-finance-summary.css").text

    assert 'id="home-finance-summary"' in html
    assert 'id="home-finance-summary-cards"' in html
    assert 'id="home-finance-summary-period"' in html
    assert 'id="home-finance-summary-empty"' in html
    assert 'id="home-finance-summary-refresh"' in html
    assert 'id="home-finance-summary-open-reports"' in html
    assert 'href="/static/home-finance-summary.css?v=20261214-01"' in html
    assert html.index('id="family-panel"') < html.index('id="home-finance-summary"')
    assert ".home-finance-currency-card" in css
    assert ".home-finance-metric.income" in css
    assert ".home-finance-metric.expense" in css
    assert ".home-finance-metric.net" in css


def test_home_monthly_summary_uses_permission_scoped_monthly_report_api():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'currentFamilyPermissionCodes.has("reports.view")' in javascript
    assert 'api("/reports/monthly-summary?family_id="+familyId+"&year="+year+"&month="+month)' in javascript
    assert 'timeZone:"Asia/Taipei"' in javascript
    assert "function renderHomeFinanceSummary(data)" in javascript
    assert "reportCurrencies(data.total_income,data.total_expense,data.net_amount)" in javascript
    assert 'income.get(currency)||0,"income"' in javascript
    assert 'expense.get(currency)||0,"expense"' in javascript
    assert 'net.get(currency)||0,"net"' in javascript
    assert "不進行匯率換算" in javascript


def test_home_monthly_summary_refreshes_after_permissions_and_returning_home():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        css = client.get("/static/home-finance-summary.css").text

    assert "if(homeSummaryAllowed)void loadHomeFinanceSummary();" in javascript
    assert 'homeFinanceSummaryRequestId+=1;' in javascript
    assert '$("home-finance-summary")?.classList.add("hidden");' in javascript
    assert 'void loadHomeFinanceSummary();' in javascript
    assert 'addEventListener("click",()=>{void loadHomeFinanceSummary();})' in javascript
    assert "requestId!==homeFinanceSummaryRequestId" in javascript
    assert "selectedFamilyId!==familyId" in javascript
    assert '#app-view.workspace-mode #home-finance-summary' in css
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css
