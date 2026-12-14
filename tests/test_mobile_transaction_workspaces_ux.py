from fastapi.testclient import TestClient

from main import app


def _mobile_transaction_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-transaction-workspaces.css").text
        script = client.get("/static/app.js").text
    return html, css, script


def test_mobile_transaction_workspace_stylesheet_loads_after_existing_workspace_styles():
    html, css, _ = _mobile_transaction_assets()
    stylesheet = 'href="/static/mobile-transaction-workspaces.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/workspace-mobile-refinements.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_transaction_receipt_tool_remains_available_and_collapses_on_mobile():
    html, _, script = _mobile_transaction_assets()

    assert 'id="local-receipt-details"' in html
    assert 'id="local-receipt-invoice-scan"' in html
    assert 'id="local-receipt-camera"' in html
    assert 'window.matchMedia("(max-width: 760px)")' in script
    assert 'localReceiptDetails.open=false;' in script


def test_transaction_search_and_quick_filter_controls_have_mobile_touch_targets():
    _, css, _ = _mobile_transaction_assets()

    assert "#transactions-view .transaction-quick-type" in css
    assert "#transactions-view .transaction-quick-range" in css
    assert "#transactions-view .transaction-card-actions button" in css
    assert "min-height: 44px" in css


def test_transfer_filters_use_two_columns_and_keep_apply_action_full_width():
    _, css, _ = _mobile_transaction_assets()

    assert "#transfers-view > .transaction-filters" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "#transfers-view > .transaction-filters > button" in css
    assert "grid-column: 1 / -1" in css
    assert "@media (max-width: 380px)" in css


def test_transfer_and_credit_payment_cards_have_consistent_action_targets():
    _, css, _ = _mobile_transaction_assets()

    assert "#transfers-view .transaction-card .account-actions button" in css
    assert "#credit-card-payments-view .transaction-card .account-actions button" in css
    assert "#credit-card-payments-view .credit-payment-filter-bar select" in css
    assert "#transfers-view .accounts-summary" in css
    assert "#credit-card-payments-view .accounts-summary" in css


def test_mobile_transaction_workspace_refinements_do_not_add_sticky_or_fixed_overlays():
    _, css, _ = _mobile_transaction_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css
