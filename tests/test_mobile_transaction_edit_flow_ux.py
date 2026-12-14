from fastapi.testclient import TestClient

from main import app


def test_mobile_transaction_edit_flow_stylesheet_loads_after_existing_edit_and_entry_styles():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-edit-flow.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    link = 'href="/static/mobile-transaction-edit-flow.css?v=20261214-01"'
    assert link in page.text
    assert page.text.index(link) > page.text.index(
        'href="/static/transaction-edit-review-visual.css?v=20261214-01"'
    )
    assert page.text.index(link) > page.text.index(
        'href="/static/mobile-transaction-entry.css?v=20261214-01"'
    )


def test_mobile_edit_field_order_is_scoped_to_existing_transaction_edit_review_state():
    with TestClient(app) as client:
        html = client.get("/")
        css = client.get("/static/mobile-transaction-edit-flow.css")

    assert html.status_code == 200
    assert 'id="transaction-edit-review"' in html.text
    assert 'id="transaction-account"' in html.text
    assert 'id="transaction-amount"' in html.text
    assert "transaction-form-panel:has(#transaction-edit-review:not(.hidden))" in css.text
    assert '"type amount"' in css.text
    assert '"date category"' in css.text
    assert '"account account"' in css.text
    assert '"type"' in css.text
    assert '"amount"' in css.text
    assert "#transaction-account:disabled" in css.text


def test_mobile_edit_actions_keep_save_and_cancel_touch_friendly_without_fixed_or_sticky_overlay():
    with TestClient(app) as client:
        html = client.get("/")
        css = client.get("/static/mobile-transaction-edit-flow.css")

    assert 'id="transaction-submit"' in html.text
    assert 'id="transaction-cancel"' in html.text
    assert "transaction-form > .form-actions" in css.text
    assert "min-height: 56px" in css.text
    assert "env(safe-area-inset-bottom)" in css.text
    assert "position: sticky" not in css.text
    assert "position: fixed" not in css.text
    assert "overflow: hidden" not in css.text
