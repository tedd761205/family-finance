from fastapi.testclient import TestClient

from main import app


def test_financial_reports_workspace_is_served():
    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert 'id="open-reports"' in response.text
    assert 'id="reports-view"' in response.text
    assert 'id="monthly-report-summary"' in response.text
    assert 'id="yearly-report-list"' in response.text
    assert 'id="category-report-list"' in response.text


def test_financial_reports_ui_uses_existing_report_endpoints():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert '"/reports/monthly-summary?family_id="+selectedFamilyId' in javascript
    assert '"/reports/yearly-summary?family_id="+selectedFamilyId' in javascript
    assert '"/reports/category-summary?"+categoryParams.toString()' in javascript


def test_financial_reports_ui_supports_currency_separation():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text

    assert "function reportCurrencies(...groups)" in javascript
    assert "function reportAmountMap(rows)" in javascript
    assert "不同幣別分開顯示" in html


def test_financial_reports_ui_renders_monthly_income_expense_and_net():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "function renderMonthlyReport(data)" in javascript
    assert '["總收入",income.get(currency)||0,"income"]' in javascript
    assert '["總支出",expense.get(currency)||0,"expense"]' in javascript
    assert '["淨收支",net.get(currency)||0,"net"]' in javascript


def test_financial_reports_ui_renders_yearly_monthly_trends():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "function renderYearlyReport(data)" in javascript
    assert "data.monthly_reports||[]" in javascript
    assert "yearly-bar-fill expense" in javascript


def test_financial_reports_ui_renders_category_percentages():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "function renderCategoryReport(data)" in javascript
    assert "item.percentage" in javascript
    assert "item.transaction_count" in javascript


def test_financial_reports_ui_validates_date_range_and_year():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "報表年份必須介於 2000 至 2100" in javascript
    assert "分類開始日期不可晚於結束日期" in javascript


def test_financial_reports_ui_refreshes_after_family_switch():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'if(!$("reports-view").classList.contains("hidden")){await loadFinancialReports();}' in javascript


def test_financial_reports_ui_has_mobile_responsive_styles():
    with TestClient(app) as client:
        css = client.get("/static/styles.css").text

    assert ".reports-panel" in css
    assert ".report-filter-grid" in css
    assert "@media(max-width:760px)" in css


def test_financial_reports_can_export_monthly_yearly_and_category_csv():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text

    assert 'id="export-monthly-report"' in html
    assert 'id="export-yearly-report"' in html
    assert 'id="export-category-report"' in html
    assert "function downloadMonthlyReportCsv()" in javascript
    assert "function downloadYearlyReportCsv()" in javascript
    assert "function downloadCategoryReportCsv()" in javascript
    assert "text/csv;charset=utf-8" in javascript
    assert "\\uFEFF" in javascript
    assert "reportCsvCell" in javascript
    assert "setReportExportAvailability(false)" in javascript


def test_financial_report_csv_keeps_currency_rows_separate_and_includes_category_details():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert '["資料類型","日期","幣別","總收入","總支出","淨收支","交易筆數"]' in javascript
    assert '["年度","期間","幣別","總收入","總支出","淨收支"]' in javascript
    assert '["收支類型","分類名稱","幣別","金額","交易筆數","同幣別類型占比(%)"]' in javascript
    assert "reportCurrencies(data.total_income,data.total_expense,data.net_amount)" in javascript



def test_monthly_report_includes_daily_details_with_iso_dates():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text
        schema = client.get("/openapi.json").json()

    assert 'id="monthly-daily-report-list"' in html
    assert 'id="monthly-daily-report-empty"' in html
    assert "function renderMonthlyDailyReport(data)" in javascript
    assert "function reportDateIso(value)" in javascript
    assert "YYYY-MM-DD" in html
    assert '["資料類型","日期","幣別","總收入","總支出","淨收支","交易筆數"]' in javascript
    monthly_schema = schema["components"]["schemas"]["MonthlyReportResponse"]["properties"]
    assert "daily_reports" in monthly_schema


def test_monthly_daily_report_csv_includes_month_range_and_daily_iso_dates():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'const monthStart=period+"-01"' in javascript
    assert 'reportDateIso(item.report_date)' in javascript
    assert '["每日明細",reportDateIso(item.report_date)' in javascript



def test_realized_fx_report_workspace_and_csv_export_are_available():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/app.js").text
        css = client.get("/static/styles.css").text
        schema = client.get("/openapi.json").json()

    assert 'id="realized-fx-summary-grid"' in html
    assert 'id="realized-fx-details-fold"' in html
    assert 'id="export-realized-fx-report"' in html
    assert "已實現匯兌損益" in html
    assert "function renderRealizedFxReport(data)" in javascript
    assert '"/reports/realized-fx-summary?"' in javascript
    assert '"/reports/realized-fx-summary.csv?"' in javascript
    assert "function downloadRealizedFxCsv()" in javascript
    assert "fx-summary-card" in css
    assert "fx-refund-row" in css
    assert "/reports/realized-fx-summary" in schema["paths"]
    assert "/reports/realized-fx-summary.csv" in schema["paths"]



def test_realized_fx_report_shows_account_filter_and_permission_fallback():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/app.js").text
        css = client.get("/static/styles.css").text

    assert 'id="realized-fx-account-filter"' in html
    assert 'id="apply-realized-fx-filter"' in html
    assert 'id="realized-fx-account-filter-hint"' in html
    assert 'id="realized-fx-loading"' in html
    assert "function realizedFxAccountLabel(accountId)" in javascript
    assert "function renderRealizedFxAccountFilter(data)" in javascript
    assert '"/accounts?family_id="+familyId+"&include_inactive=true"' in javascript
    assert 'realizedFxAccounts=[];' in javascript
    assert 'if(accountId)params.set("account_id",accountId)' in javascript
    assert "目前無法讀取帳戶名稱，仍可使用報表中的帳戶編號篩選。" in javascript
    assert "fx-report-filter-row" in css


def test_realized_fx_yearly_trend_uses_full_year_and_keeps_account_currencies_separate():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/realized-fx-trend.js").text
        css = client.get("/static/realized-fx-trend.css").text

    assert 'id="realized-fx-year-trend-list"' in html
    assert 'id="refresh-realized-fx-year-trend"' in html
    assert 'id="realized-fx-year-trend-status"' in html
    assert 'href="/static/realized-fx-trend.css?v=20261221-02"' in html
    assert 'src="/static/realized-fx-trend.js?v=20261221-02"' in html
    assert "function loadRealizedFxYearTrend()" in javascript
    assert 'params.set("start_date", year + "-01-01")' in javascript
    assert 'params.set("end_date", year + "-12-31")' in javascript
    assert 'if (accountId) params.set("account_id", accountId)' in javascript
    assert 'const groupKey = accountId + "|" + currency' in javascript
    assert "Array.from({ length: 12 }, () => null)" in javascript
    assert "realized-fx-summary?" in javascript
    assert ".fx-year-trend-months" in css
    assert "overflow-x:auto" in css
    assert ".fx-year-trend-bar.gain" in css
    assert ".fx-year-trend-bar.loss" in css

def test_financial_overview_combines_yearly_flows_current_account_positions_and_fx_without_currency_mixing():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/realized-fx-trend.js").text
        css = client.get("/static/realized-fx-trend.css").text
        schema = client.get("/openapi.json").json()

    assert 'id="finance-overview-title"' in html
    assert 'id="financial-overview-grid"' in html
    assert 'id="financial-overview-status"' in html
    assert 'id="refresh-financial-overview"' in html
    assert 'id="financial-overview-empty"' in html
    assert '"/reports/yearly-summary?family_id=" + familyId + "&year=" + year' in javascript
    assert '"/reports/account-overview?family_id=" + familyId + "&active_only=true"' in javascript
    assert '"/reports/realized-fx-summary?"' in javascript
    assert "function renderFinancialOverview(yearly, accountOverview, fxData, year, dataStatus = {})" in javascript
    assert "年度收支 · 期間累計" in javascript
    assert "帳戶資產 · 目前餘額" in javascript
    assert "年度已實現匯差 · 獨立備忘" in javascript
    assert "const allCurrencies = new Set(" in javascript
    assert "position?.total_asset_balance" in javascript
    assert "position?.total_credit_card_debt" in javascript
    assert "accountOverview?.accounts" in javascript
    assert "finance-overview-card" in css
    assert "finance-overview-metric" in css
    assert "@media(max-width:760px)" in css
    assert "/reports/yearly-summary" in schema["paths"]
    assert "/reports/account-overview" in schema["paths"]


def test_annual_financial_health_review_calculates_currency_isolated_indicators():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/realized-fx-trend.js").text
        css = client.get("/static/realized-fx-trend.css").text

    assert 'id="financial-health-fold"' in html
    assert 'id="financial-health-grid"' in html
    assert 'id="financial-health-status"' in html
    assert 'id="financial-health-empty"' in html
    assert 'href="/static/realized-fx-trend.css?v=20261221-02"' in html
    assert 'src="/static/realized-fx-trend.js?v=20261221-02"' in html

    assert "function calculateSavingsRate(income, expense)" in javascript
    assert "((income - expense) / income) * 100" in javascript
    assert "if (!(income > 0)) return null;" in javascript
    assert 'value === null || value === undefined || value === ""' in javascript
    assert "function calculateExpenseChange(current, previous)" in javascript
    assert "previous > 0 ? (delta / previous) * 100 : null" in javascript
    assert "function renderFinancialHealthOverview(yearly, accountOverview, year)" in javascript
    assert "const monthlyRows = Array.from({ length: 12 }" in javascript
    assert "FINANCIAL_HEALTH_ASSET_TYPES" in javascript
    assert '"bank", "time_deposit", "cash", "e_wallet", "e_payment"' in javascript
    assert "正餘額資產帳戶為分母" in javascript
    assert "信用卡與負餘額不計入比重" in javascript
    assert "不會用未授權資料推算" in javascript

    assert ".finance-health-currency-card" in css
    assert ".finance-health-month-row" in css
    assert ".finance-health-spending-row" in css
    assert ".finance-health-allocation-row" in css
    assert "@media(max-width:760px)" in css


def test_monthly_budget_comparison_is_feature_gated_and_registered(monkeypatch):
    monkeypatch.delenv("MONTHLY_BUDGETS_ENABLED", raising=False)
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/monthly-budget.js").text
        css = client.get("/static/monthly-budget.css").text
        schema = client.get("/openapi.json").json()
        config = client.get("/app-config").json()

    assert 'id="monthly-budget-block"' in html
    assert 'id="monthly-budget-summary"' in html
    assert 'id="monthly-budget-list"' in html
    assert 'id="monthly-budget-manage-fold"' in html
    assert 'id="monthly-budget-form"' in html
    assert 'src="/static/monthly-budget.js?v=20261221-02"' in html
    assert 'href="/static/monthly-budget.css?v=20261221-02"' in html
    assert "function renderItem(item)" in javascript
    assert "/budgets/monthly?family_id=" in javascript
    assert "method: \"PUT\"" in javascript
    assert 'method: "DELETE"' in javascript
    assert "categories.create" in javascript
    assert "categories.void" in javascript
    assert ".monthly-budget-summary-card" in css
    assert ".monthly-budget-item.over-budget" in css
    assert "@media(max-width:760px)" in css
    assert "/budgets/monthly" in schema["paths"]
    assert "/budgets/monthly/{budget_id}" in schema["paths"]
    assert config["monthly_budgets_enabled"] is False


def test_monthly_budget_schema_reuses_expense_categories_and_multi_currency_periods():
    with TestClient(app) as client:
        schema = client.get("/openapi.json").json()

    upsert = schema["components"]["schemas"]["MonthlyBudgetUpsert"]["properties"]
    assert set(("category_id", "year", "month", "currency_code", "budget_amount", "note")) <= set(upsert)
    assert upsert["year"]["maximum"] == 2100
    assert upsert["month"]["maximum"] == 12
    assert upsert["currency_code"]["maxLength"] == 3


def test_monthly_budget_public_config_reports_enabled_when_feature_flag_is_true(monkeypatch):
    monkeypatch.setenv("MONTHLY_BUDGETS_ENABLED", "true")

    with TestClient(app) as client:
        config = client.get("/app-config").json()

    assert config["monthly_budgets_enabled"] is True



def test_monthly_budget_mobile_interactions_prevent_period_and_family_races():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/monthly-budget.js").text

    assert 'id="monthly-budget-status" class="tiny muted" role="status" aria-live="polite"' in html
    assert "editingPeriod = { year: Number(report.year), month: Number(report.month) }" in javascript
    assert "editingFamilyId = String(bridge().getSelectedFamilyId())" in javascript
    assert "家庭已切換；此表單仍在編輯原家庭的預算。" in javascript
    assert "報表年月已切換；此表單仍在編輯 " in javascript
    assert "year: editingExisting && editingPeriod ? editingPeriod.year : selected.year" in javascript
    assert "async function loadCategories(familyId, expectedRequestId)" in javascript
    assert "expectedRequestId !== requestId" in javascript
    assert "bridge()?.getSelectedFamilyId?.() !== familyId" in javascript
    assert "正在載入新家庭的支出分類…" in javascript
    assert 'button.textContent = "正在停用…"' in javascript
    assert 'button.textContent = "停用預算"' in javascript
