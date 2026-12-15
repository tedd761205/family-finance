from fastapi.testclient import TestClient

from main import app


def test_recent_transaction_defaults_are_saved_only_after_create_and_scoped_by_family():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text
        page = client.get("/")

    assert page.status_code == 200
    assert "TRANSACTION_DEFAULTS_KEY_PREFIX" in script
    assert '"family_finance_recent_transaction_defaults_v1:"' in script
    assert "sessionStorage.getItem(TRANSACTION_DEFAULTS_KEY_PREFIX + selectedFamilyId)" in script
    assert "sessionStorage.setItem(" in script
    assert "rememberRecentTransactionDefaults(account.id, type, categoryId, payload.description)" in script
    assert "transactionAccounts.some" in script
    assert 'item.is_active !== false' in script


def test_recent_transaction_descriptions_offer_family_and_type_scoped_shortcuts():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert script.status_code == 200
    assert styles.status_code == 200
    assert 'id="transaction-description-suggestions"' in page.text
    assert "TRANSACTION_DESCRIPTION_HISTORY_LIMIT = 5" in script.text
    assert "saved.descriptions[type] = [descriptionText, ...recent].slice(0, TRANSACTION_DESCRIPTION_HISTORY_LIMIT);" in script.text
    assert "rememberRecentTransactionDefaults(account.id, type, categoryId, payload.description)" in script.text
    assert "function renderRecentTransactionDescriptionShortcuts()" in script.text
    assert "saved.descriptions[type]" in script.text
    assert "if (editingTransactionId || !descriptions.length)" in script.text
    assert 'button.className = "transaction-description-chip"' in script.text
    assert 'input.dispatchEvent(new Event("input", { bubbles: true }))' in script.text
    assert ".transaction-description-chip" in styles.text
    assert "min-height: 40px" in styles.text


def test_recent_transaction_category_default_is_separate_for_income_and_expense():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text
        page = client.get("/")

    assert page.status_code == 200
    assert "saved.categories[type]" in script
    assert "item.category_type === type" in script
    assert 'populateTransactionCategories($("transaction-type").value);\n  applyRecentTransactionDefaults();' in script
    assert "/static/app.js?v=20261215-01" in page.text


def test_transaction_defaults_storage_errors_do_not_block_transaction_entry():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    start = script.index("function rememberRecentTransactionDefaults(")
    end = script.index("function applyRecentTransactionDefaults()", start)
    remember_function = script[start:end]

    assert "try {" in remember_function
    assert "catch (_error)" in remember_function
    assert "Remembering defaults is optional" in remember_function



def test_date_filters_reject_reversed_ranges_before_requesting_data():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    assert "function validateDateRange(startFieldId, endFieldId, noticeTarget, sectionLabel)" in script
    assert "start <= end" in script
    assert "結束日期不可早於開始日期" in script
    assert 'validateDateRange(\n    "transaction-filter-start"' in script
    assert 'validateDateRange("transfer-filter-start","transfer-filter-end"' in script
    assert 'validateDateRange("credit-payment-filter-start","credit-payment-filter-end"' in script
    assert 'validateDateRange("bill-filter-start","bill-filter-end"' in script


def test_transaction_filter_has_clear_action_and_contextual_no_results_message():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js").text

    assert page.status_code == 200
    assert 'id="clear-transaction-filters"' in page.text
    assert 'id="transaction-empty-title"' in page.text
    assert 'id="transaction-empty-description"' in page.text
    assert "找不到符合條件的紀錄" in script
    assert "目前日期、類型或帳戶條件沒有相符資料" in script
    assert 'clear-transaction-filters").addEventListener("click",clearTransactionFilters)' in script
    assert "function clearTransactionFilters()" in script
    assert 'id="clear-transaction-filters"' in page.text
    assert "/static/app.js?v=20261215-01" in page.text



def test_clear_filter_remains_available_when_date_range_validation_fails():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    start = script.index("async function loadTransactions()")
    end = script.index("async function showTransactions(options = {})", start)
    loader = script[start:end]

    assert loader.index('$("clear-transaction-filters").disabled = !transactionFiltersActive();') < loader.index("validateDateRange(")
    assert "if (!validateDateRange(" in loader
    assert '$(endFieldId)?.focus();' in script




def test_family_theme_uses_soft_jade_primary_and_readable_semantic_states():
    with TestClient(app) as client:
        styles = client.get("/static/styles.css").text

    active_theme = styles.rsplit("Soft scenic family theme", 1)[-1]
    assert "--page-bg: #f3f5f2" in active_theme
    assert "--surface: #fffefa" in active_theme
    assert "--accent: #3f826a" in active_theme
    assert "--accent-strong: #326f5a" in active_theme
    assert "--accent-warm: #c5a46a" in active_theme
    assert "var(--danger-bg)" in active_theme
    assert "var(--success-bg)" in active_theme
    assert ".local-receipt-invoice-camera{display:grid" in styles
    assert "prefers-reduced-transparency: reduce" in active_theme


def test_soft_jade_space_theme_stylesheet_cache_is_refreshed():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    assert "/static/styles.css?v=20261208-01" in page.text


def test_soft_jade_theme_keeps_champagne_as_a_small_accent_and_semantic_colors():
    with TestClient(app) as client:
        styles = client.get("/static/styles.css").text

    active_theme = styles.rsplit("Soft scenic family theme", 1)[-1]
    assert "--accent: #3f826a" in active_theme
    assert "--accent-strong: #326f5a" in active_theme
    assert "--accent-soft: #e8f3ed" in active_theme
    assert "--accent-warm: #c5a46a" in active_theme
    assert "--success-bg: #e5f2eb" in active_theme
    assert "--warning-bg: #fbf3e2" in active_theme
    assert "--danger-bg: #fce9e5" in active_theme
    assert "--jade: #73ad99" in active_theme
    assert "--jade-strong: #2d7662" in active_theme
    assert "--jade-soft: #e8f3ed" in active_theme


def test_original_space_background_is_available_and_accessibly_faded_behind_content():
    with TestClient(app) as client:
        space = client.get("/static/images/family-finance-space.svg")
        styles = client.get("/static/styles.css").text

    active_theme = styles.rsplit("Soft scenic family theme", 1)[-1]
    assert space.status_code == 200
    assert "<svg" in space.text
    assert '<radialGradient id="nebula"' in space.text
    assert "spiral galaxy" in space.text
    assert 'background-image: url("/static/images/family-finance-space.svg")' in active_theme
    assert "mask-image: linear-gradient" in active_theme
    assert "height: 430px" in active_theme
    assert "opacity: .56" in active_theme


def test_primary_action_uses_soft_jade_with_champagne_reserved_for_details():
    with TestClient(app) as client:
        styles = client.get("/static/styles.css").text

    active_theme = styles.rsplit("Soft scenic family theme", 1)[-1]
    assert "--accent: #3f826a" in active_theme
    assert "--accent-strong: #326f5a" in active_theme
    assert "background: #3f826a" in active_theme
    assert "background: #326f5a" in active_theme
    assert ".primary {\n  background: #c5a46a" not in active_theme
    assert ".secondary {\n  background: #c5a46a" not in active_theme



def test_kawaii_workspace_illustrations_cover_function_tiles_and_workspace_headers():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css").text
        icons = client.get("/static/images/family-finance-kawaii-icons.svg")

    assert page.status_code == 200
    assert icons.status_code == 200
    assert "<svg" in icons.text
    assert "家庭記帳系統 Q 版功能圖示組" in icons.text
    assert '/static/images/family-finance-kawaii-icons.svg' in styles
    for selector in (
        "#open-accounts .quick-icon",
        "#open-transactions .quick-icon",
        "#open-bills .quick-icon",
        "#open-reports .quick-icon",
        "#open-bank-reconciliation .quick-icon",
        "#open-family-members .quick-icon",
    ):
        assert selector in styles
    for workspace in (
        "accounts-view",
        "transactions-view",
        "transfers-view",
        "credit-card-payments-view",
        "bills-view",
        "recurring-bills-view",
        "reports-view",
        "bank-imports-view",
        "bank-reconciliation-view",
        "attachments-view",
        "notifications-exports-view",
        "family-members-view",
        "family-roles-view",
        "audit-logs-view",
    ):
        assert f"section#{workspace} .accounts-heading" in styles


def test_kawaii_workspace_illustrations_keep_controls_and_mobile_layout_readable():
    with TestClient(app) as client:
        styles = client.get("/static/styles.css").text
        page = client.get("/")

    assert page.status_code == 200
    assert "prefers-reduced-motion: reduce" in styles
    assert "@media (max-width: 760px)" in styles
    assert "font-size: 0" in styles
    assert "min-height: 0" in styles
    assert 'id="transaction-amount"' in page.text
    assert 'id="transaction-date"' in page.text
    assert 'id="transaction-form"' in page.text


def test_prominent_kawaii_mascots_are_visible_on_login_dashboard_and_workspaces():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css").text
        mascots = client.get("/static/images/family-finance-kawaii-mascots.svg")

    assert page.status_code == 200
    assert mascots.status_code == 200
    assert "家庭理財 Q 版小夥伴" in mascots.text
    assert 'class="kawaii-intro-art"' in page.text
    assert 'class="kawaii-dashboard-banner"' in page.text
    assert "/static/images/family-finance-kawaii-mascots.svg" in page.text
    assert "/static/images/family-finance-kawaii-mascots.svg" in styles
    assert ".kawaii-dashboard-banner" in styles
    assert "#transactions-view > .accounts-heading::after" in styles
    assert "#bank-reconciliation-view > .accounts-heading::after" in styles


def test_prominent_kawaii_mascots_keep_mobile_workspace_controls_readable():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert "@media (max-width: 760px)" in styles
    assert ".kawaii-dashboard-art { max-height: 118px; }" in styles
    assert "padding-left: 69px" in styles
    assert 'id="transaction-amount"' in page.text
    assert 'id="transaction-date"' in page.text


def test_mobile_email_fields_are_visible_before_google_login():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js").text
        styles = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert "/static/app.js?v=20261215-01" in page.text
    assert "/static/styles.css?v=20261208-01" in page.text
    assert "#auth-view > .auth-panel{" in styles
    assert "#auth-view #auth-form{order:2}" in styles
    assert "#auth-view #google-area{order:4;display:block;margin:0}" in styles
    assert "#auth-view #auth-form{position:relative;z-index:2;pointer-events:auto}" in styles
    assert "#auth-view #google-area{position:relative;z-index:1}" in styles
    assert "const renderGoogleButton=()=>" in script
    assert "googleButtonResizeObserver=new ResizeObserver(renderGoogleButton)" in script



def test_transaction_duplicate_shortcut_prefills_a_safe_new_record_without_reusing_receipt_data():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    assert "function startDuplicateTransaction(item)" in script
    start = script.index("function startDuplicateTransaction(item)")
    end = script.index("function startEditTransaction(item)", start)
    duplicate = script[start:end]

    assert 'item.transaction_type!=="income"&&item.transaction_type!=="expense"' in duplicate
    assert "item.is_voided" in duplicate
    assert "if(managed) return;" in duplicate
    assert '$(\"transaction-date\").value=localDateString();' in duplicate
    assert '$(\"transaction-amount\").value=String(item.amount);' in duplicate
    assert '$(\"transaction-description\").value=item.description||"";' in duplicate
    assert '$(\"transaction-reference\").value="";' in duplicate
    assert '$(\"transaction-note\").value="";' in duplicate
    assert 'copy.textContent="複製"' in script
    assert "startDuplicateTransaction(item)" in script
    assert "method:\"POST\"" in script


def test_transaction_edit_review_previews_material_changes_and_confirms_before_patch():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js").text
        styles = client.get("/static/transaction-list.css").text

    assert page.status_code == 200
    assert 'id="transaction-edit-review"' in page.text
    assert 'id="transaction-edit-review-rows"' in page.text
    assert "function getTransactionEditReviewRows()" in script
    assert "function renderTransactionEditReview()" in script
    assert "editingTransactionOriginal={" in script
    assert "transactionEditAmountLabel(original.amount, original.currency_code)" in script
    assert 'label: "收支類型"' in script
    assert 'label: "日期"' in script
    assert 'label: "分類"' in script
    assert "const importantChanges=getTransactionEditReviewRows().filter(row=>row.changed);" in script
    assert "if(!window.confirm(confirmation))return;" in script
    assert "帳戶維持原帳戶" in page.text
    assert "transaction-edit-review-item.is-changed" in styles
    assert "@media (max-width: 420px)" in styles


def test_transaction_edit_confirmation_ignores_description_only_changes():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    start = script.index("function getTransactionEditReviewRows()")
    end = script.index("function renderTransactionEditReview()", start)
    review = script[start:end]

    assert 'label: "金額"' in review
    assert 'label: "收支類型"' in review
    assert 'label: "日期"' in review
    assert 'label: "分類"' in review
    assert "description" not in review
    assert "external_reference" not in review
    assert "transaction-account" not in review


def test_transaction_save_failure_keeps_edit_form_open_and_explains_no_change():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js").text

    assert 'id="transaction-form-notice"' in page.text
    assert 'role="status" aria-live="polite"' in page.text
    assert 'const failedWhileEditing=Boolean(editingTransactionId);' in script
    assert '修改未成功，原紀錄沒有變更。' in script
    assert '$("transaction-form-panel").classList.remove("hidden");' in script
    assert 'notice("transaction-form-notice",message,"error");' in script
    assert '$("transaction-form-notice").scrollIntoView({behavior:"smooth",block:"center"});' in script


def test_transaction_update_confirmation_returns_user_to_the_updated_row():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    assert 'const savedTransactionId=wasEditing?Number(editingTransactionId):null;' in script
    assert 'successMessage = "收支紀錄 #" + savedTransactionId + " 已成功更新。";' in script
    assert "focusUpdatedTransaction(savedTransactionId)" in script
    assert "可清除篩選或載入更多紀錄查看" in script


def test_mobile_transaction_form_pairs_common_fields_and_keeps_touch_targets_comfortable():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert "/static/styles.css?v=20261208-01" in page.text
    assert 'class="field transaction-field-type"' in page.text
    assert 'class="field transaction-field-account"' in page.text
    assert 'class="field transaction-field-amount"' in page.text
    assert 'class="field transaction-field-date"' in page.text
    assert 'class="field transaction-field-category"' in page.text
    assert 'class="field transaction-field-description"' in page.text
    assert 'class="field transaction-field-reference"' in page.text
    assert "@media (min-width: 381px) and (max-width: 760px)" in styles
    assert "#transaction-form .account-form-grid" in styles
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in styles
    assert "#transaction-form .transaction-field-category" in styles
    assert "#transaction-form .transaction-field-description" in styles
    assert "#transaction-form .transaction-field-reference" in styles
    assert "min-height: 46px" in styles
    assert "font-size: 16px" in styles
    assert "@media (max-width: 380px)" in styles
    assert "#transaction-form .form-actions button" in styles
