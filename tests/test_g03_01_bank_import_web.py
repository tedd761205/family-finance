from fastapi.testclient import TestClient
from main import app


def test_bank_import_workspace_is_served():
    with TestClient(app) as client:
        response = client.get("/")
    assert response.status_code == 200
    assert 'id="open-bank-imports"' in response.text
    assert 'id="bank-imports-view"' in response.text
    assert 'id="bank-import-inspect-form"' in response.text
    assert 'id="bank-import-mapping"' in response.text
    assert 'id="bank-import-confirm"' in response.text


def test_bank_import_ui_defaults_to_statement_only_confirmation():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text
    assert '"/imports/inspect?family_id="+selectedFamilyId' in javascript
    assert '"/imports/batches?family_id="+selectedFamilyId+"&account_id="+$("bank-import-account").value+"&statement_kind="+bankImportMode' in javascript
    assert '"/imports/batches/"+selectedImportBatchId+"/confirm?family_id="+selectedFamilyId' in javascript
    assert "尚未新增正式交易" in javascript
    assert "確認只匯入銀行帳戶對帳明細" in javascript
    assert "&create_transactions=" in javascript
    assert 'id="bank-import-create-transactions"' in html
    assert 'data-import-mode="bank"' in html and 'data-import-mode="credit_card"' in html
    assert 'id="bank-import-card-confirm-note"' in html
    assert 'id="bank-import-type-header"' in html
    assert "這些提示不是正式會計分類" in html
    assert 'const createTransactions=!isCard&&$("bank-import-create-transactions").checked;' in javascript
    assert "credit_card_entry" in javascript
    assert '$("bank-import-type-header").textContent=isCard?"摘要初判":"類型";' in javascript
    assert "這份信用卡 PDF 是掃描影像版" in javascript


def test_bank_import_ui_uses_text_content_and_responsive_preview():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        css = client.get("/static/styles.css").text
    assert "td.textContent=String(value)" in javascript
    assert ".import-preview-table" in css
    assert ".import-batch-card" in css


def test_bank_import_ui_supports_required_and_optional_column_mapping():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
    assert '["date","交易日期",true]' in javascript
    assert '["amount","單一金額欄位（選填）",false]' in javascript
    assert '["debit_amount","支出金額欄位（選填）",false]' in javascript
    assert '["credit_amount","收入金額欄位（選填）",false]' in javascript
    assert "單一金額欄位，或至少指定支出／收入其中一欄" in javascript
    assert '["description","交易說明",true]' in javascript
    assert '["external_reference","銀行交易序號",false]' in javascript
