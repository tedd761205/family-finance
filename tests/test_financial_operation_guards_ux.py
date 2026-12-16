from fastapi.testclient import TestClient

from main import app


def test_account_and_payment_forms_share_duplicate_submit_guard():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "function financialOperationInFlight()" in javascript
    for form_id, state_key in (
        ("account-form", "account"),
        ("opening-form", "openingBalance"),
        ("transfer-form", "transfer"),
        ("credit-payment-form", "creditCardPayment"),
        ("bill-payment-form", "billPayment"),
    ):
        assert f'financialFormSaveState.{state_key}=true;' in javascript
        assert f'setFinancialFormSavingState("{form_id}"' in javascript

    assert "目前有一筆帳務操作正在儲存，請勿重複送出。" in javascript
    assert "帳務資料正在儲存，完成前不能切換家庭。" in javascript


def test_financial_forms_are_locked_and_preserve_previous_disabled_states():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'form.setAttribute("aria-busy",String(saving));' in javascript
    assert 'form.querySelectorAll("input, select, textarea, button")' in javascript
    assert "control.dataset.financialSaveDisabled=String(control.disabled);" in javascript
    assert 'control.disabled=previous==="true";' in javascript
    assert 'notice("transfer-notice","轉帳正在儲存，完成前無法清除表單。","error");' in javascript
    assert 'notice("credit-payment-notice","信用卡繳款正在儲存，完成前無法清除表單。","error");' in javascript
    assert 'notice("bill-payment-notice","帳單付款／退款正在儲存，完成前無法清除表單。","error");' in javascript


def test_switching_family_requires_discard_confirmation_for_open_financial_drafts():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "function financialFormDraftIsOpen()" in javascript
    assert "function resetFinancialDraftsForFamilySwitch()" in javascript
    assert "const hasFinancialDraft=financialFormDraftIsOpen();" in javascript
    assert "if(hasFinancialDraft)resetFinancialDraftsForFamilySwitch();" in javascript
    assert "切換家庭會清除這些內容，確定要切換嗎？" in javascript


def test_financial_void_actions_are_disabled_until_the_request_finishes():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'voidTransfer(item,voidButton)' in javascript
    assert 'voidCreditCardPayment(item,voidButton)' in javascript
    assert 'voidBillPayment(item,voidButton)' in javascript
    assert 'setFinancialActionButtonBusyState(button,true,"作廢中…");' in javascript
    assert 'button.disabled=true;' in javascript
    assert 'finally {' in javascript
    assert 'setFinancialActionButtonBusyState(button,false);' in javascript


def test_save_success_and_refresh_failure_are_reported_separately():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "return !balanceResult.__error;" in javascript
    assert "資料已儲存，但帳戶清單或餘額更新失敗，請重新整理。" in javascript
    assert "資料已儲存，但轉帳或帳戶清單更新失敗，請重新整理。" in javascript
    assert "資料已儲存，但繳款或帳戶清單更新失敗，請重新整理。" in javascript
    assert "付款已建立，已同步產生帳戶支出交易。" in javascript
    assert "退款已建立，已同步產生帳戶收入交易。" in javascript
