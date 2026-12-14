from fastapi.testclient import TestClient

from main import app


def _bill_report_mobile_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-bill-report-refinements.css").text
    return html, css


def test_bill_report_mobile_stylesheet_loads_after_previous_mobile_workspace_styles():
    html, css = _bill_report_mobile_assets()
    stylesheet = 'href="/static/mobile-bill-report-refinements.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-transaction-workspaces.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_bill_payment_refund_actions_are_full_width_and_easy_to_tap():
    html, css = _bill_report_mobile_assets()

    assert 'id="bill-payments-view"' in html
    assert 'id="bill-payment-filter-fold"' in html
    assert 'id="bill-payment-include-voided"' in html
    assert "#bill-payments-view .bill-payment-card .account-actions" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css
    assert "min-height: 44px" in css


def test_recurring_bill_filter_and_three_actions_are_clear_on_mobile():
    html, css = _bill_report_mobile_assets()

    assert 'id="recurring-bills-view"' in html
    assert 'id="recurring-bill-include-inactive"' in html
    assert 'id="recurring-bill-form"' in html
    assert "#recurring-bills-view .recurring-bill-card .account-actions" in css
    assert "#recurring-bills-view .recurring-bill-card .account-actions button:first-child" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css


def test_report_filters_exports_and_collapsed_sections_have_mobile_touch_targets():
    html, css = _bill_report_mobile_assets()

    assert 'id="reports-view"' in html
    assert 'id="export-monthly-report"' in html
    assert 'id="export-yearly-report"' in html
    assert 'id="export-category-report"' in html
    assert "#reports-view .report-filter-grid input" in css
    assert "#reports-view .report-heading-actions button" in css
    assert "#reports-view .workspace-compact-fold > summary" in css
    assert "min-height: 52px" in css


def test_bill_and_report_mobile_refinements_do_not_add_sticky_or_fixed_overlays():
    _, css = _bill_report_mobile_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css
