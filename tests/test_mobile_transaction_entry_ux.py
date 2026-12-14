from fastapi.testclient import TestClient

from main import app


def _mobile_transaction_entry_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-transaction-entry.css").text
        app_script = client.get("/static/app.js").text
    return html, css, app_script


def test_mobile_transaction_entry_stylesheet_loads_after_receipt_and_einvoice_styles():
    html, css, _ = _mobile_transaction_entry_assets()
    stylesheet = 'href="/static/mobile-transaction-entry.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-receipt-einvoice.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_transaction_amount_has_clear_mobile_emphasis_without_changing_input_contract():
    html, css, _ = _mobile_transaction_entry_assets()

    assert 'id="transaction-amount" type="number" min="0.0001" step="0.0001" required' in html
    assert 'id="transaction-type"' in html
    assert 'id="transaction-account"' in html
    assert 'id="transaction-date"' in html
    assert "#transactions-view #transaction-form .transaction-field-amount" in css
    assert "font-size: 22px" in css
    assert "font-variant-numeric: tabular-nums" in css
    assert "min-height: 54px" in css


def test_mobile_transaction_description_category_and_optional_reference_keep_clear_grouping():
    html, css, _ = _mobile_transaction_entry_assets()

    assert 'id="transaction-category"' in html
    assert 'id="transaction-description"' in html
    assert 'id="transaction-description-suggestions"' in html
    assert 'id="transaction-reference"' in html
    assert "#transactions-view #transaction-form .transaction-field-category" in css
    assert "#transactions-view #transaction-form .transaction-field-description" in css
    assert "#transactions-view #transaction-form .transaction-field-reference" in css
    assert "grid-column: 1 / -1" in css
    assert "transaction-description-chip" in css


def test_purchase_item_details_remain_separate_and_total_requires_explicit_apply():
    html, css, app_script = _mobile_transaction_entry_assets()

    assert 'id="purchase-items-panel"' in html
    assert 'id="purchase-items-list"' in html
    assert 'id="purchase-items-total"' in html
    assert 'id="purchase-items-apply-total"' in html
    assert "function updatePurchaseItemsSummary()" in app_script
    assert '$("purchase-items-apply-total").addEventListener("click"' in app_script
    assert "#transactions-view .purchase-item-row" in css
    assert "#transactions-view .purchase-items-footer button" in css
    assert "商品小計不會自動覆蓋收據總額" in html


def test_mobile_transaction_submission_actions_are_touch_friendly_without_overlays():
    html, css, _ = _mobile_transaction_entry_assets()

    assert 'id="transaction-submit"' in html
    assert 'id="transaction-cancel"' in html
    assert "#transactions-view #transaction-form > .form-actions" in css
    assert "min-height: 50px" in css
    assert "position: sticky" not in css
    assert "position: fixed" not in css
