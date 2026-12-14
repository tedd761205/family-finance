from fastapi.testclient import TestClient

from main import app


def test_read_only_transaction_details_assets_are_loaded_after_existing_mobile_refinements():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-readonly-details.css")
        script = client.get("/static/app.js")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    assert script.status_code == 200
    assert 'href="/static/mobile-transaction-readonly-details.css?v=20261214-01"' in page.text
    assert page.text.index(
        'href="/static/mobile-transaction-readonly-details.css?v=20261214-01"'
    ) > page.text.index(
        'href="/static/mobile-transaction-filter-summary.css?v=20261214-02"'
    )
    assert 'src="/static/app.js?v=20261214-04"' in page.text


def test_transaction_cards_offer_a_separate_read_only_details_disclosure():
    with TestClient(app) as client:
        script = client.get("/static/app.js")

    js = script.text
    assert "function renderTransactionCardDetails(item, account, category, managed)" in js
    assert 'summary.textContent = "查看完整明細（唯讀）"' in js
    assert 'details.className = "transaction-card-detail"' in js
    assert 'card.append(renderTransactionCardDetails(item, account, category, managed))' in js
    for field in (
        "紀錄編號",
        "收支類型",
        "交易日期",
        "帳戶",
        "分類",
        "交易金額",
        "交易說明",
        "外部單號",
        "備註",
        "紀錄狀態",
    ):
        assert field in js


def test_read_only_transaction_details_include_saved_purchase_lines_without_recalculating_totals():
    with TestClient(app) as client:
        script = client.get("/static/app.js")

    js = script.text
    assert "Array.isArray(item.purchase_items)" in js
    assert "purchaseItem.item_name" in js
    assert "purchaseItem.quantity" in js
    assert "purchaseItem.unit" in js
    assert "purchaseItem.unit_price" in js
    assert "purchaseItem.line_total" in js
    assert 'money(purchaseItem.line_total, item.currency_code)' in js


def test_transaction_edit_and_void_controls_keep_their_existing_handlers():
    with TestClient(app) as client:
        script = client.get("/static/app.js")

    js = script.text
    assert 'edit.addEventListener("click",()=>startEditTransaction(item))' in js
    assert 'voidButton.addEventListener("click",()=>voidTransaction(item,voidButton))' in js
    assert 'copy.addEventListener("click",()=>startDuplicateTransaction(item))' in js
    assert 'summary.textContent = "查看完整明細（唯讀）"' in js


def test_read_only_transaction_details_use_text_content_for_user_supplied_values():
    with TestClient(app) as client:
        script = client.get("/static/app.js")

    js = script.text
    assert "content.textContent = normalized" in js
    assert "name.textContent = purchaseItem.item_name ||" in js
    assert "amounts.textContent =" in js


def test_transaction_details_styles_provide_mobile_touch_targets_and_narrow_layout():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-readonly-details.css")

    css = stylesheet.text
    assert stylesheet.status_code == 200
    assert ".transaction-card-detail > summary" in css
    assert "min-height: 46px" in css
    assert ".transaction-detail-grid" in css
    assert "@media (max-width: 420px)" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css
    assert "summary:focus-visible" in css
    assert "white-space: pre-wrap" in css
    assert "position: fixed" not in css
    assert "position: sticky" not in css
