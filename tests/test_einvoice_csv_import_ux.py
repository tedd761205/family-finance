from fastapi.testclient import TestClient

from main import app


def test_einvoice_workspace_is_reachable_from_more_tools_and_shortcuts():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js")
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert page.status_code == 200
    assert script.status_code == 200
    assert invoice_script.status_code == 200
    assert styles.status_code == 200

    navigation = page.text.split('<nav class="app-navigation hidden" id="app-navigation"', 1)[1].split("</nav>", 1)[0]
    assert 'data-nav-key="invoice"' not in navigation
    assert 'data-nav-target="open-einvoice-csv"' not in navigation
    assert 'id="more-tools-panel"' in page.text
    assert 'class="quick-card quick-card-button hidden" id="open-einvoice-csv" type="button" data-permissions="imports.view"' in page.text
    assert 'data-target="open-einvoice-csv"' in page.text
    assert page.text.count('id="open-einvoice-csv"') == 1
    assert 'id="einvoice-csv-view"' in page.text
    assert 'id="close-einvoice-csv"' in page.text
    assert '"open-einvoice-csv":"einvoice-csv-view"' in script.text
    assert "/static/app.js?v=20261216-01" in page.text
    assert "/static/invoice-csv-import.js?v=" in page.text
    assert "/static/invoice-csv-import.css?v=20261130-5" in page.text


def test_einvoice_preview_has_clear_action_month_filter_and_pagination():
    with TestClient(app) as client:
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert invoice_script.status_code == 200
    assert styles.status_code == 200

    assert 'id="einvoice-csv-clear"' in invoice_script.text
    assert 'id="einvoice-csv-search"' in invoice_script.text
    assert 'id="einvoice-csv-search-clear"' in invoice_script.text
    assert "function invoiceMatchesSearch(invoice, query)" in invoice_script.text
    assert "invoice.merchantTaxId" in invoice_script.text
    assert 'invoice.date.replace(/-/g, "")' in invoice_script.text
    assert "invoice.items.map(item => item.itemName)" in invoice_script.text
    assert "const numericTerm = term.replace(/[^\\d.-]/g, \"\")" in invoice_script.text
    assert "amounts.some(amount => amount === amountCents)" in invoice_script.text
    assert 'id="einvoice-csv-month"' in invoice_script.text
    assert 'id="einvoice-csv-page-size"' in invoice_script.text
    assert 'id="einvoice-csv-pagination"' in invoice_script.text
    assert '<option value="10">10 張</option>' in invoice_script.text
    assert '<option value="20">20 張</option>' in invoice_script.text
    assert '<option value="50">50 張</option>' in invoice_script.text
    assert 'let pageSize = 10;' in invoice_script.text
    assert "function resetPreview(ask)" in invoice_script.text
    assert "function renderPagination(total)" in invoice_script.text
    assert "目前篩選條件沒有發票" in invoice_script.text

    assert ".einvoice-pagination" in styles.text
    assert ".einvoice-clear-button" in styles.text
    assert ".einvoice-search-row" in styles.text
    assert ".einvoice-search-label input" in styles.text
    assert "@media(max-width:760px)" in styles.text


def test_invoice_history_and_explicit_save_are_present_and_permission_aware():
    with TestClient(app) as client:
        page = client.get("/")
        app_script = client.get("/static/app.js")
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert page.status_code == 200
    assert app_script.status_code == 200
    assert invoice_script.status_code == 200
    assert styles.status_code == 200
    assert "window.FamilyFinanceBridge" in app_script.text
    assert "getSelectedFamilyId:()=>selectedFamilyId" in app_script.text
    assert 'id="einvoice-mode-history"' in invoice_script.text
    assert "async function refreshPersistenceAvailability()" in invoice_script.text
    assert 'bridge.api("/einvoices/availability")' in invoice_script.text
    assert "家庭歷史發票（待啟用）" in invoice_script.text
    assert 'id="einvoice-history-query"' in invoice_script.text
    assert 'id="einvoice-history-posting-status"' in invoice_script.text
    assert 'value="not_posted">尚未入帳' in invoice_script.text
    assert 'value="partially_paid">部分付款' in invoice_script.text
    assert 'posting_status: document.getElementById("einvoice-history-posting-status").value' in invoice_script.text
    assert 'document.getElementById("einvoice-history-posting-status").value = "all";' in invoice_script.text
    assert 'id="einvoice-csv-save"' in invoice_script.text
    assert "async function saveCurrentPreview()" in invoice_script.text
    assert "async function loadHistoryInvoices()" in invoice_script.text
    assert 'bridge.api("/einvoices/imports?family_id="' in invoice_script.text
    assert 'bridge.api("/einvoices?"' in invoice_script.text
    assert "carrier_number" not in invoice_script.text
    assert "不會建立任何收入或支出交易" in invoice_script.text
    assert ".einvoice-history-filters" in styles.text
    assert ".einvoice-mode-tab.active" in styles.text



def test_invoice_history_item_category_editor_and_learned_suggestions_are_present():
    with TestClient(app) as client:
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")
        page = client.get("/")

    assert invoice_script.status_code == 200
    assert styles.status_code == 200
    assert page.status_code == 200

    assert '"/einvoices/categories?family_id="' in invoice_script.text
    assert '"/einvoices/" + invoice.id + "/items/" + item.id + "/category?family_id="' in invoice_script.text
    assert "記住此店家與商品，下次自動建議" in invoice_script.text
    assert "折扣／零元品項不另行分類" in invoice_script.text
    assert "categories.view" in invoice_script.text
    assert "categories.update" in invoice_script.text
    assert ".einvoice-item-category" in styles.text
    assert ".einvoice-category-select" in styles.text
    assert ".einvoice-category-remember" in styles.text
    assert "/static/invoice-csv-import.js?v=" in page.text
    assert "/static/invoice-csv-import.css?v=20261130-5" in page.text



def test_invoice_posting_workspace_supports_split_payments_and_deferred_payment():
    with TestClient(app) as client:
        page = client.get("/")
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert page.status_code == 200
    assert invoice_script.status_code == 200
    assert styles.status_code == 200

    assert "toggleInvoicePosting" in invoice_script.text
    assert 'dateInput.type = "date";' in invoice_script.text
    assert 'timeLabel = make("div", "einvoice-payment-field einvoice-payment-time-field");' in invoice_script.text
    assert 'timeInput.type = "hidden";' in invoice_script.text
    assert 'hourSelect.className = "einvoice-payment-hour";' in invoice_script.text
    assert 'minuteSelect.className = "einvoice-payment-minute";' in invoice_script.text
    assert 'hourPart.append(hourSelect, make("span", "einvoice-payment-time-unit", "時"));' in invoice_script.text
    assert 'minutePart.append(minuteSelect, make("span", "einvoice-payment-time-unit", "分"));' in invoice_script.text
    assert ".einvoice-payment-time-part select" in styles.text
    assert ".einvoice-payment-time-controls:focus-within" in styles.text
    assert 'hourSelect.addEventListener("change", updateTimeValue);' in invoice_script.text
    assert 'minuteSelect.addEventListener("change", updateTimeValue);' in invoice_script.text
    assert 'timeInput.value = hourSelect.value + ":" + minuteSelect.value;' in invoice_script.text
    assert ".einvoice-payment-time-controls" in styles.text
    assert 'payment_date: new Date(dateValue + "T" + timeValue + ":00+08:00").toISOString(),' in invoice_script.text
    assert 'if (!/^(?:\\d+(?:\\.\\d{1,2})?|\\.\\d{1,2})$/.test(amount) ||' in invoice_script.text
    assert '付款金額必須大於 0，且最多輸入小數 2 位。' in invoice_script.text
    assert 'dateInput.value = localDateValue();' in invoice_script.text
    assert 'timeZone: "Asia/Taipei"' in invoice_script.text
    assert 'hourCycle: "h23"' in invoice_script.text
    assert 'formatInvoicePaymentDateTime(payment.payment_date)' in invoice_script.text
    assert 'rows.addEventListener("click", (event) =>' in invoice_script.text
    assert "完整選擇帳戶、金額、日期及時間" in invoice_script.text
    assert '"/accounts?family_id="' in invoice_script.text
    assert 'posting && !isReopen ? "/payments" : ""' in invoice_script.text
    assert "＋新增另一個付款帳戶" in invoice_script.text
    assert "先確認發票，稍後付款" in invoice_script.text
    assert "外幣帳戶請輸入實際成交匯率" in invoice_script.text
    assert "沖銷整筆入帳及付款" in invoice_script.text
    assert "重新入帳並保存付款" in invoice_script.text
    assert "已沖銷" in invoice_script.text
    assert "posting.status === \"voided\"" in invoice_script.text
    assert ".einvoice-payment-entry" in styles.text
    assert ".einvoice-posting-panel" in styles.text
    assert "/static/invoice-csv-import.js?v=" in page.text
    assert "/static/invoice-csv-import.css?v=20261130-5" in page.text



def test_invoice_payment_fields_reflow_with_the_available_workspace_width():
    with TestClient(app) as client:
        styles = client.get("/static/invoice-csv-import.css")
        invoice_script = client.get("/static/invoice-csv-import.js")

    assert styles.status_code == 200
    assert invoice_script.status_code == 200
    assert "container-type:inline-size" in styles.text
    assert "container-name:einvoice-payment-list" in styles.text
    assert "@container einvoice-payment-list (max-width:760px)" in styles.text
    assert "grid-template-columns:repeat(2,minmax(0,1fr))" in styles.text
    assert "@container einvoice-payment-list (max-width:480px)" in styles.text
    assert "grid-template-columns:minmax(0,1fr)" in styles.text
    assert ".einvoice-payment-time-controls" in styles.text
    assert 'hourSelect.className = "einvoice-payment-hour";' in invoice_script.text
    assert 'minuteSelect.className = "einvoice-payment-minute";' in invoice_script.text



def test_invoice_payment_time_defaults_and_history_are_fixed_to_taiwan_timezone():
    with TestClient(app) as client:
        invoice_script = client.get("/static/invoice-csv-import.js")
        page = client.get("/")

    assert invoice_script.status_code == 200
    assert page.status_code == 200
    assert "function taiwanDateTimeParts()" in invoice_script.text
    assert "function formatInvoicePaymentDateTime(value)" in invoice_script.text
    assert 'dateInput.value = localDateValue();' in invoice_script.text
    assert 'const initialTime = localTimeValue().split(":");' in invoice_script.text
    assert 'payment_date: new Date(dateValue + "T" + timeValue + ":00+08:00").toISOString(),' in invoice_script.text
    assert 'formatInvoicePaymentDateTime(payment.payment_date)' in invoice_script.text
    assert "/static/invoice-csv-import.js?v=20261203-8" in page.text



def test_invoice_payment_entry_count_respects_backend_limit():
    with TestClient(app) as client:
        invoice_script = client.get("/static/invoice-csv-import.js")

    assert invoice_script.status_code == 200
    assert "const maxPaymentRows = 20;" in invoice_script.text
    assert "addRow.disabled = count >= maxPaymentRows;" in invoice_script.text
    assert '"已達本次 20 筆上限"' in invoice_script.text
    assert "updatePaymentRowLimit();" in invoice_script.text
    assert 'rows.querySelectorAll(".einvoice-payment-entry").length >= maxPaymentRows' in invoice_script.text



def test_invoice_payment_amount_rejects_invalid_or_overprecision_values_before_rounding():
    with TestClient(app) as client:
        invoice_script = client.get("/static/invoice-csv-import.js")

    assert invoice_script.status_code == 200
    assert "Number.isFinite(Number(amount))" in invoice_script.text
    assert "Number(amount) > 0" in invoice_script.text
    assert "付款金額必須大於 0，且最多輸入小數 2 位。" in invoice_script.text
    assert "Number(amount).toFixed(2)" in invoice_script.text



def test_invoice_history_payment_status_filter_has_responsive_layout():
    with TestClient(app) as client:
        page = client.get("/")
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert page.status_code == 200
    assert invoice_script.status_code == 200
    assert styles.status_code == 200
    assert 'id="einvoice-history-posting-status"' in invoice_script.text
    assert 'posting_status: document.getElementById("einvoice-history-posting-status").value' in invoice_script.text
    assert "repeat(5,minmax(110px,1fr))" in styles.text
    assert "@media(max-width:900px)" in styles.text
    assert "@media(max-width:760px)" in styles.text
    assert "/static/invoice-csv-import.js?v=20261203-8" in page.text
    assert "/static/invoice-csv-import.css?v=20261130-5" in page.text


def test_invoice_history_cards_show_permission_aware_payment_status_and_remaining_amount():
    with TestClient(app) as client:
        page = client.get("/")
        invoice_script = client.get("/static/invoice-csv-import.js")
        styles = client.get("/static/invoice-csv-import.css")

    assert page.status_code == 200
    assert invoice_script.status_code == 200
    assert styles.status_code == 200
    assert "invoice.posting_summary" in invoice_script.text
    assert "invoicePostingSummaryText(postingSummary)" in invoice_script.text
    assert 'case "not_posted":' in invoice_script.text
    assert 'case "partially_paid":' in invoice_script.text
    assert 'case "paid":' in invoice_script.text
    assert 'case "voided":' in invoice_script.text
    assert "已付款 " in invoice_script.text
    assert "尚餘 " in invoice_script.text
    assert ".einvoice-posting-summary" in styles.text
    assert ".einvoice-posting-summary.is-paid" in styles.text
    assert ".einvoice-posting-summary.is-partial" in styles.text
    assert "/static/invoice-csv-import.js?v=20261203-8" in page.text
    assert "/static/invoice-csv-import.css?v=20261130-5" in page.text
