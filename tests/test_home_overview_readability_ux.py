from fastapi.testclient import TestClient

from main import app


def test_home_overview_loads_the_final_responsive_refinements_after_existing_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/home-overview-refinements.css").text

    assert 'href="/static/home-overview-refinements.css?v=20261214-01"' in html
    assert html.index('home-quick-actions.css') < html.index('home-overview-refinements.css')
    assert html.index('mobile-primary-navigation.css') < html.index('home-overview-refinements.css')
    assert html.index('id="family-panel"') < html.index('id="home-quick-actions"')
    assert html.index('id="home-quick-actions"') < html.index('id="home-finance-summary"')
    assert "@media (max-width: 760px)" in css
    assert "@media (min-width: 600px) and (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_mobile_home_summary_keeps_currencies_separate_and_uses_compact_metric_groups():
    with TestClient(app) as client:
        css = client.get("/static/home-overview-refinements.css").text
        javascript = client.get("/static/app.js").text

    assert ".home-finance-currency-card" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert ".home-finance-metric.net" in css
    assert "grid-column: 1 / -1" in css
    assert "reportCurrencies(data.total_income,data.total_expense,data.net_amount)" in javascript
    assert "不進行匯率換算" in javascript


def test_mobile_home_summary_actions_remain_side_by_side_with_touch_friendly_height():
    with TestClient(app) as client:
        css = client.get("/static/home-overview-refinements.css").text

    assert ".home-finance-summary-actions" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "min-height: 44px" in css
    assert ".home-quick-action" in css
    assert "min-height: 68px" in css
