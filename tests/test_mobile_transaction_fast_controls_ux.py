from fastapi.testclient import TestClient

from main import app


def test_transaction_type_is_available_as_direct_touch_choices():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js?v=20261215-02")
        stylesheet = client.get("/static/mobile-transaction-fast-controls.css?v=20261215-02")

    assert page.status_code == 200
    assert 'id="transaction-type-switch"' in page.text
    assert 'role="group" aria-labelledby="transaction-type-heading"' in page.text
    assert 'data-transaction-type-choice="expense" aria-pressed="true">支出</button>' in page.text
    assert 'data-transaction-type-choice="income" aria-pressed="false">收入</button>' in page.text
    assert 'id="transaction-type" class="transaction-type-source" required aria-hidden="true" tabindex="-1"' in page.text
    assert 'href="/static/mobile-transaction-fast-controls.css?v=20261215-02"' in page.text
    assert "/static/app.js?v=20261215-02" in page.text
    assert script.status_code == 200
    assert "function syncTransactionTypeSwitch()" in script.text
    assert "function chooseTransactionType(type)" in script.text
    assert 'dispatchEvent(new Event("change", { bubbles: true }))' in script.text
    assert 'button.addEventListener("click",()=>chooseTransactionType(button.dataset.transactionTypeChoice))' in script.text
    assert "button.setAttribute(\"aria-pressed\", String(selected))" in script.text
    assert stylesheet.status_code == 200
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in stylesheet.text
    assert "min-height: 50px" in stylesheet.text
    assert ":focus-visible" in stylesheet.text


def test_transaction_amount_shows_the_selected_account_currency():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js?v=20261215-02")
        stylesheet = client.get("/static/mobile-transaction-fast-controls.css?v=20261215-02")

    assert 'id="transaction-amount-currency" class="transaction-amount-currency" aria-live="polite"' in page.text
    assert 'id="transaction-amount" type="number" min="0.0001" step="0.0001" required' in page.text
    assert 'inputmode="decimal"' in page.text
    assert "function updateTransactionAmountCurrency()" in script.text
    assert 'badge.textContent = currency || "請選帳戶"' in script.text
    assert "updateTransactionAmountCurrency();" in script.text
    assert '$("transaction-account").addEventListener("change",updateTransactionAmountCurrency)' in script.text
    assert 'badge.dataset.currency = currency' in script.text
    assert ".transaction-amount-currency.is-unset" in stylesheet.text


def test_transaction_shortcuts_keep_existing_type_category_account_defaults_and_edit_state():
    with TestClient(app) as client:
        script = client.get("/static/app.js?v=20261215-02").text

    assert "function applyRecentTransactionDefaults()" in script
    recent = script.split("function applyRecentTransactionDefaults()", 1)[1].split(
        "function transactionTypeLabel()", 1
    )[0]
    assert "saved.accountId" in recent
    assert "saved.categories && saved.categories[type]" in recent
    assert "updateTransactionAmountCurrency();" in recent
    assert "syncTransactionTypeSwitch();" in script
    assert 'transactionFormElement?.addEventListener("reset"' in script
    assert '$("transaction-form").reset();\n  syncTransactionTypeSwitch();' in script
    assert 'function startEditTransaction(item)' in script
    assert 'function startDuplicateTransaction(item)' in script
    assert 'chooseTransactionType(button.dataset.transactionTypeChoice)' in script


def test_recent_category_shortcuts_keep_income_and_expense_history_separate():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js?v=20261215-02")
        stylesheet = client.get("/static/mobile-transaction-fast-controls.css?v=20261215-02")

    assert 'id="transaction-category-suggestions" class="transaction-category-suggestions hidden" aria-label="常用分類"' in page.text
    assert 'id="transaction-category"' in page.text
    assert "const TRANSACTION_CATEGORY_HISTORY_LIMIT = 5;" in script.text
    assert "saved.categoryHistory[type] = [" in script.text
    assert ".slice(0, TRANSACTION_CATEGORY_HISTORY_LIMIT)" in script.text
    assert "saved.categoryHistory && Array.isArray(saved.categoryHistory[type])" in script.text
    assert "saved.categories && saved.categories[type]" in script.text
    assert "item.category_type === type" in script.text
    assert "function renderRecentTransactionCategoryShortcuts()" in script.text
    assert 'label.textContent = "常用分類"' in script.text
    assert 'button.className = "transaction-category-chip"' in script.text
    assert 'button.setAttribute("aria-pressed", String(selected))' in script.text
    assert 'select.dispatchEvent(new Event("change", { bubbles: true }))' in script.text
    assert '$("transaction-category").addEventListener("change",renderRecentTransactionCategoryShortcuts)' in script.text
    assert "min-height: 44px" in stylesheet.text
    assert ".transaction-category-chip.is-active" in stylesheet.text
    assert ":focus-visible" in stylesheet.text


def test_recent_category_shortcuts_are_hidden_during_edits_and_reuse_the_category_select():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js?v=20261215-02")

    assert 'id="transaction-category"' in page.text
    function = script.text.split("function renderRecentTransactionCategoryShortcuts()", 1)[1].split(
        "function renderRecentTransactionDescriptionShortcuts()", 1
    )[0]
    assert "if (editingTransactionId || !recentCategories.length)" in function
    assert 'select.value = String(category.id)' in function
    assert 'select.dispatchEvent(new Event("change", { bubbles: true }))' in function
