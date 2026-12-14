from fastapi.testclient import TestClient

from main import app


def test_mobile_form_layout_stylesheet_is_loaded_after_workspace_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-form-layout.css").text

    stylesheet = 'href="/static/mobile-form-layout.css?v=20261214-01"'
    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-comfort.css?v=20261214-01"'
    )
    assert "@media (min-width: 381px) and (max-width: 760px)" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "@media (max-width: 380px)" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css


def test_common_mobile_forms_use_paired_fields_for_related_inputs():
    with TestClient(app) as client:
        html = client.get("/").text

    for form_id in (
        "account-form",
        "transfer-form",
        "credit-payment-form",
        "bill-form",
        "bill-payment-form",
        "recurring-bill-form",
        "reconciliation-session-form",
    ):
        start = html.index(f'<form id="{form_id}"')
        end = html.index("</form>", start)
        form = html[start:end]
        assert "mobile-paired-fields" in form, form_id

    assert 'class="field mobile-field-full">帳單名稱' in html
    assert 'class="field mobile-field-full">轉帳說明' in html
    assert 'class="field mobile-field-full">繳款說明' in html
    assert 'class="field mobile-field-full">支出分類<select id="recurring-bill-category"' in html


def test_mobile_form_buttons_remain_large_and_use_consistent_wrapping():
    with TestClient(app) as client:
        css = client.get("/static/mobile-form-layout.css").text

    assert ".accounts-heading .heading-actions > button" in css
    assert "min-height: 44px" in css
    assert ".form-actions > button" in css
    assert "min-height: 46px" in css
    assert "flex-wrap: wrap" in css
