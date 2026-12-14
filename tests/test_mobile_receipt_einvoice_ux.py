from fastapi.testclient import TestClient

from main import app


def _receipt_invoice_mobile_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-receipt-einvoice.css").text
        receipt_script = client.get("/static/local-receipt-ocr.js").text
        invoice_script = client.get("/static/invoice-csv-import.js").text
    return html, css, receipt_script, invoice_script


def test_receipt_invoice_mobile_stylesheet_loads_after_existing_workspace_styles():
    html, css, _, _ = _receipt_invoice_mobile_assets()
    stylesheet = 'href="/static/mobile-receipt-einvoice.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-bank-import-reconciliation.css?v=20261214-03"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_receipt_actions_and_dual_qr_status_remain_clear_on_mobile():
    html, css, receipt_script, _ = _receipt_invoice_mobile_assets()

    assert 'id="local-receipt-invoice-scan"' in html
    assert 'id="local-receipt-camera"' in html
    assert 'id="local-receipt-choose"' in html
    assert 'id="local-receipt-invoice-left-card"' in html
    assert 'id="local-receipt-invoice-right-card"' in html
    assert "acceptInvoiceQrPayload" in receipt_script
    assert "#transactions-view .local-receipt-actions #local-receipt-invoice-scan" in css
    assert ".local-receipt-invoice-status-board" in css
    assert ".local-receipt-invoice-status-card small" in css
    assert "white-space: normal" in css
    assert "min-height: 54px" in css


def test_ocr_review_inputs_and_confirm_actions_are_mobile_friendly_without_sticky_footer():
    html, css, receipt_script, _ = _receipt_invoice_mobile_assets()

    assert 'id="local-receipt-review"' in html
    assert 'id="local-receipt-fill"' in html
    assert 'id="local-receipt-clear"' in html
    assert "function updateReviewReadiness()" in receipt_script
    assert "#local-receipt-workspace .local-receipt-review-grid input" in css
    assert "#local-receipt-workspace > .form-actions" in css
    assert "position: static" in css
    assert "position: sticky" not in css
    assert "position: fixed" not in css


def test_invoice_csv_workspace_preserves_existing_preview_and_history_modes():
    html, css, _, invoice_script = _receipt_invoice_mobile_assets()

    assert 'id="einvoice-csv-view"' in html
    assert 'id="einvoice-csv-workspace-content"' in html
    assert "einvoice-mode-preview" in invoice_script
    assert "einvoice-mode-history" in invoice_script
    assert "#einvoice-csv-view .einvoice-mode-tabs" in css
    assert "#einvoice-csv-view .einvoice-history-filters input" in css
    assert "min-height: 48px" in css
