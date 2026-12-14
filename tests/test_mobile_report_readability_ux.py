from fastapi.testclient import TestClient

from main import app


def test_mobile_report_readability_stylesheet_is_loaded_after_existing_mobile_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-report-readability.css").text

    stylesheet = 'href="/static/mobile-report-readability.css?v=20261214-01"'
    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-list-readability.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_report_amounts_can_wrap_without_clipping_and_keep_currency_cards_separate():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-report-readability.css").text

    assert 'id="monthly-report-summary" class="report-summary-grid"' in html
    assert "不同幣別分開顯示" in html
    assert ".reports-panel .report-metric strong" in css
    assert "white-space: normal" in css
    assert "overflow-wrap: anywhere" in css
    assert "font-variant-numeric: tabular-nums" in css
    assert ".reports-panel .yearly-month-net" in css


def test_report_filters_and_category_values_fit_narrow_mobile_screens():
    with TestClient(app) as client:
        css = client.get("/static/mobile-report-readability.css").text

    assert ".reports-panel .report-filter-grid .field input" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert ".reports-panel .report-filter-button" in css
    assert ".reports-panel .category-report-item-top > strong" in css
    assert "@media (max-width: 380px)" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css
