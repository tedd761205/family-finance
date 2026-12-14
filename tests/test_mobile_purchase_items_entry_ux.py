from fastapi.testclient import TestClient

from main import app


def _purchase_item_mobile_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-purchase-items-entry.css").text
        app_script = client.get("/static/app.js").text
    return html, css, app_script


def test_purchase_item_mobile_stylesheet_loads_after_transaction_entry_styles():
    html, css, _ = _purchase_item_mobile_assets()
    stylesheet = 'href="/static/mobile-purchase-items-entry.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-transaction-create-flow.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_mobile_purchase_item_fields_have_a_clear_two_column_entry_order():
    html, css, app_script = _purchase_item_mobile_assets()

    assert 'id="purchase-items-panel"' in html
    assert 'id="purchase-items-list"' in html
    assert 'id="purchase-item-add"' in html
    assert 'id="purchase-unit-options"' in html
    assert 'grid-template-areas:' in css
    assert '"item-name item-name"' in css
    assert '"quantity unit"' in css
    assert '"unit-price subtotal"' in css
    assert "grid-area: item-name" in css
    assert "grid-area: quantity" in css
    assert "grid-area: unit" in css
    assert "grid-area: unit-price" in css
    assert "grid-area: subtotal" in css
    assert "purchase-item-field-" in app_script
    assert 'data-field="line_total"' in app_script


def test_mobile_purchase_item_controls_remain_large_and_readable_on_narrow_screens():
    _, css, _ = _purchase_item_mobile_assets()

    assert "min-height: 48px" in css
    assert "min-height: 46px" in css
    assert "min-width: 88px" in css
    assert "font-variant-numeric: tabular-nums" in css
    assert "overflow-wrap: anywhere" in css


def test_purchase_subtotal_still_requires_existing_apply_control_and_preserves_ledger_flow():
    html, css, app_script = _purchase_item_mobile_assets()

    assert 'id="purchase-items-total"' in html
    assert 'id="purchase-items-apply-total"' in html
    assert "商品小計不會自動覆蓋收據總額" in html
    assert '$("purchase-items-apply-total").addEventListener("click"' in app_script
    assert '$("transaction-amount").value=total.toFixed(4)' in app_script
    assert 'row.querySelector(\'[data-field="quantity"]\')' in app_script
    assert 'row.querySelector(\'[data-field="unit_price"]\')' in app_script
    assert ".purchase-items-footer button" not in css
    assert "#transactions-view .purchase-items-footer button" in css
