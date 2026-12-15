from fastapi.testclient import TestClient

from main import app


def test_mobile_transaction_create_flow_stylesheet_loads_after_existing_entry_and_edit_styles():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-create-flow.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    link = 'href="/static/mobile-transaction-create-flow.css?v=20261214-01"'
    assert link in page.text
    assert page.text.index(link) > page.text.index(
        'href="/static/mobile-transaction-edit-flow.css?v=20261214-01"'
    )
    assert page.text.index(link) > page.text.index(
        'href="/static/mobile-transaction-entry.css?v=20261214-01"'
    )


def test_mobile_new_and_duplicate_transaction_forms_share_the_consistent_field_order():
    with TestClient(app) as client:
        html = client.get("/")
        css = client.get("/static/mobile-transaction-create-flow.css")

    assert html.status_code == 200
    assert 'id="transaction-edit-review" class="transaction-edit-review hidden"' in html.text
    assert 'id="transaction-form-title">新增收支</h3>' in html.text
    assert 'id="transaction-type"' in html.text
    assert 'id="transaction-amount"' in html.text
    assert 'id="transaction-date"' in html.text
    assert 'id="transaction-category"' in html.text
    assert 'id="transaction-account"' in html.text
    assert 'id="transaction-description"' in html.text
    assert "transaction-form-panel:has(#transaction-edit-review.hidden)" in css.text
    assert '"type amount"' in css.text
    assert '"date category"' in css.text
    assert '"account account"' in css.text
    assert '"description description"' in css.text
    assert '"reference reference"' in css.text
    assert "@media (max-width: 380px)" in css.text
    assert '"type"' in css.text
    assert '"amount"' in css.text
    assert '"account"' in css.text


def test_mobile_new_and_duplicate_submission_actions_remain_side_by_side_on_narrow_phones():
    with TestClient(app) as client:
        html = client.get("/")
        css = client.get("/static/mobile-transaction-create-flow.css")
        script = client.get("/static/app.js")

    assert 'id="transaction-submit"' in html.text
    assert 'id="transaction-cancel"' in html.text
    assert "grid-template-columns: minmax(0, 1.35fr) minmax(0, .8fr)" in css.text
    assert "min-height: 56px" in css.text
    assert "env(safe-area-inset-bottom)" in css.text
    assert "position: sticky" not in css.text
    assert "position: fixed" not in css.text

    # New and duplicate flows keep their existing JS handlers and form labels.
    assert 'function startDuplicateTransaction(item)' in script.text
    assert '$("transaction-form-title").textContent="複製收支（新增）";' in script.text
    assert '$("transaction-submit").textContent="新增紀錄";' in script.text
    assert '$("transaction-cancel").addEventListener("click"' in script.text


def test_quick_entry_opens_the_existing_transaction_form_with_the_requested_type():
    with TestClient(app) as client:
        html = client.get("/").text
        script = client.get("/static/app.js").text

    assert 'async function openQuickTransactionForm(type)' in script
    assert 'await showTransactions({scroll:false})' in script
    assert '$("transaction-type").value=transactionType;' in script
    assert 'populateTransactionCategories(transactionType);' in script
    assert '$("transaction-form-panel").classList.remove("hidden");' in script
    assert 'async function showTransactions(options = {})' in script
    assert "if(options?.scroll!==false)" in script
    assert 'id="transaction-type"' in html
    assert 'id="transaction-submit"' in html
    assert "api(\"/transactions?family_id=\"+selectedFamilyId" in script
