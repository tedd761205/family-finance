import inspect

from fastapi.testclient import TestClient

from app.routers.transaction import get_transactions
from main import app


def test_transaction_management_workspace_is_served():
    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert 'id="open-transactions"' in response.text
    assert 'id="transactions-view"' in response.text
    assert 'id="transactions-list"' in response.text
    assert 'id="transaction-form"' in response.text


def test_transaction_workspace_uses_existing_transaction_and_category_apis():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'api("/transactions?"+transactionQuery())' in javascript
    assert 'api("/categories?family_id="+selectedFamilyId)' in javascript
    assert 'method:"POST"' in javascript
    assert 'method:"PATCH"' in javascript
    assert 'method:"DELETE"' in javascript
    assert 'transaction_type:type' in javascript
    assert 'category_id:categoryId?Number(categoryId):null' in javascript


def test_transaction_workspace_protects_managed_transfer_and_payment_rows():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'item.transfer_id!==null||item.credit_card_payment_id!==null||item.bill_payment_id!==null||item.is_einvoice_managed===true' in javascript
    assert "請至對應功能修改或作廢" in javascript
    assert "include_voided" in javascript


def test_transaction_update_does_not_send_create_only_currency_field():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'if(wasEditing) {' in javascript
    assert 'delete payload.currency_code;' in javascript
    assert 'method:"PATCH",body:JSON.stringify(payload)' in javascript


def test_transaction_workspace_includes_mobile_responsive_styles():
    with TestClient(app) as client:
        css = client.get("/static/styles.css").text

    assert ".transactions-list" in css
    assert ".transaction-filters" in css
    assert "@media(max-width:420px)" in css



def test_mobile_transaction_search_quick_ranges_and_pagination_are_served():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js")
        stylesheet = client.get("/static/transaction-list.css")

    assert page.status_code == 200
    assert script.status_code == 200
    assert stylesheet.status_code == 200
    assert 'id="transaction-search"' in page.text
    assert 'id="transaction-search-submit"' in page.text
    assert 'id="transaction-search-clear"' in page.text
    assert 'data-transaction-range="current-month"' in page.text
    assert 'data-transaction-range="previous-month"' in page.text
    assert 'data-transaction-range="last-7-days"' in page.text
    assert 'data-transaction-range="last-30-days"' in page.text
    assert 'data-transaction-type-filter=""' in page.text
    assert 'data-transaction-type-filter="income"' in page.text
    assert 'data-transaction-type-filter="expense"' in page.text
    assert 'id="load-more-transactions"' in page.text
    assert '/static/transaction-list.css?v=20261201-9' in page.text
    assert '/static/app.js?v=20261217-02' in page.text
    assert 'id="transaction-sort"' in page.text
    assert 'id="transaction-summary"' in page.text
    assert 'value="amount_desc"' in page.text
    assert "TRANSACTION_PAGE_SIZE = 50" in script.text
    assert 'params.set("search",search)' in script.text
    assert "function applyTransactionQuickRange(range)" in script.text
    assert 'range === "last-7-days"' in script.text
    assert "function applyTransactionQuickType(type)" in script.text
    assert "function setTransactionQuickTypeSelection(type)" in script.text
    assert 'addEventListener("click",()=>applyTransactionQuickType(button.dataset.transactionTypeFilter))' in script.text
    assert "function renderTransactionActiveFilters()" in script.text
    assert "renderTransactionActiveFilters();" in script.text
    assert 'id="transaction-active-filters"' in page.text
    assert ".transaction-active-filter-chip" in stylesheet.text
    assert ".transaction-summary-card" in stylesheet.text
    assert "transaction-card-heading" in script.text
    assert "transaction-type-badge" in script.text
    assert "transaction-card-meta-item" in script.text
    assert "transaction-category-badge" in script.text
    assert ".transaction-card-bottom" in stylesheet.text
    assert ".transaction-card-actions button" in stylesheet.text
    assert ".transaction-card-meta .transaction-card-badges" in stylesheet.text
    assert "flex: 1 1 0;" in stylesheet.text
    assert "meta.append(badges);" in script.text
    assert "if(bottom.childElementCount)card.append(bottom);" in script.text
    assert 'addEventListener("click",loadMoreTransactions)' in script.text
    assert ".transaction-searchbar" in stylesheet.text
    assert ".transaction-quick-types" in stylesheet.text
    assert ".transaction-quick-type[aria-pressed=\"true\"]" in stylesheet.text
    assert "@media (max-width: 600px)" in stylesheet.text


def test_transaction_api_exposes_bounded_keyword_search_in_own_family_scope():
    with TestClient(app) as client:
        schema = client.get("/openapi.json").json()

    parameters = schema["paths"]["/transactions"]["get"]["parameters"]
    search_parameter = next(item for item in parameters if item["name"] == "search")
    assert search_parameter["in"] == "query"
    assert search_parameter["required"] is False
    def contains_max_length(schema):
        if isinstance(schema, dict):
            return schema.get("maxLength") == 100 or any(
                contains_max_length(value) for value in schema.values()
            )
        if isinstance(schema, list):
            return any(contains_max_length(value) for value in schema)
        return False

    assert contains_max_length(search_parameter["schema"])

    source = inspect.getsource(get_transactions)
    assert "Transaction.description.ilike(search_pattern)" in source
    assert "Transaction.external_reference.ilike(search_pattern)" in source
    assert "Transaction.note.ilike(search_pattern)" in source
    assert "Account.name.ilike(search_pattern)" in source
    assert "Category.name.ilike(search_pattern)" in source



def test_transaction_sort_and_currency_summary_use_all_matching_non_voided_rows():
    with TestClient(app) as client:
        schema = client.get("/openapi.json").json()
        javascript = client.get("/static/app.js").text

    parameters = schema["paths"]["/transactions"]["get"]["parameters"]
    sort_parameter = next(item for item in parameters if item["name"] == "sort")
    assert sort_parameter["in"] == "query"
    assert sort_parameter["required"] is False

    source = inspect.getsource(get_transactions)
    assert 'sort == "date_asc"' in source
    assert 'sort == "amount_desc"' in source
    assert 'sort == "amount_asc"' in source
    assert "Transaction.is_voided.is_(False)" in source
    assert "func.sum(Transaction.amount)" in source
    assert "Transaction.currency_code" in source
    assert '"summary": summary' in source
    assert "function renderTransactionSummary()" in javascript
    assert 'params.set("sort",sort)' in javascript
    assert 'addEventListener("change",()=>loadTransactions())' in javascript
    assert "money(value, item.currency_code)" in javascript



def test_transaction_void_confirmation_shows_record_details_and_prevents_repeat_submission():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    assert 'voidButton.textContent="作廢…"' in script
    assert 'voidTransaction(item,voidButton)' in script
    start = script.index("async function voidTransaction(item, button=null)")
    end = script.index("// G-02-04", start)
    void_function = script[start:end]

    assert "if(button?.disabled)return;" in void_function
    assert '"類型："+transactionTypeLabel(item.transaction_type)' in void_function
    assert '"日期："+transactionDateInput(item.transaction_date)' in void_function
    assert '"說明："+(item.description||"（未填寫）")' in void_function
    assert '"金額："+money(item.amount,item.currency_code)' in void_function
    assert '"帳戶："+(account?account.name:"帳戶 #"+item.account_id)' in void_function
    assert "不再計入有效帳戶餘額與收支摘要" in void_function
    assert "歷史資料與稽核紀錄仍會保留" in void_function
    assert "按「確定」才會作廢；按「取消」不會變更資料。" in void_function
    assert "button.disabled=true;" in void_function
    assert 'button.textContent="處理中…";' in void_function
    assert "finally {" in void_function


def test_einvoice_managed_transactions_are_flagged_for_the_general_ledger_ui():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        schema = client.get("/openapi.json").json()

    transaction_properties = schema["components"]["schemas"]["TransactionResponse"]["properties"]
    assert "is_einvoice_managed" in transaction_properties

    source = inspect.getsource(get_transactions)
    assert "get_einvoice_managed_transaction_ids(" in source
    assert "item.is_einvoice_managed = item.id in einvoice_managed_ids" in source
    helper_source = inspect.getsource(
        __import__("app.routers.transaction", fromlist=["get_einvoice_managed_transaction_ids"]).get_einvoice_managed_transaction_ids
    )
    assert "EInvoicePayment.transaction_id.in_(normalized_ids)" in helper_source
    assert "item.is_einvoice_managed===true" in javascript
    assert "此筆紀錄由電子發票付款管理" in javascript
    assert "請至「電子發票」功能的入帳／付款紀錄操作" in javascript


def test_saved_transaction_row_is_focused_and_highlighted_for_verification():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        stylesheet = client.get("/static/transaction-list.css").text

    assert 'card.dataset.transactionId=String(item.id);' in javascript
    assert "function focusUpdatedTransaction(transactionId)" in javascript
    assert 'card.scrollIntoView({behavior:reduceMotion?"auto":"smooth",block:"center"});' in javascript
    assert 'window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true' in javascript
    assert 'marker.textContent = "剛剛更新";' in javascript
    assert 'card.classList.add("transaction-card-recently-updated");' in javascript
    assert "目前清單未顯示此筆紀錄" in javascript
    assert ".transaction-card-recently-updated" in stylesheet
    assert ".transaction-updated-badge" in stylesheet



def test_workspace_mode_compacts_dashboard_and_preserves_family_switch_access():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/styles.css")
        script = client.get("/static/app.js")

    assert page.status_code == 200
    assert 'id="workspace-family-bar"' in page.text
    assert 'id="workspace-family-name"' in page.text
    assert 'id="workspace-family-toggle"' in page.text
    assert 'id="family-panel"' in page.text
    assert '/static/styles.css?v=20261217-02' in page.text
    assert '/static/app.js?v=20261217-02' in page.text
    assert "#app-view.workspace-mode .kawaii-dashboard-banner" in stylesheet.text
    assert "#app-view.workspace-mode .family-panel" in stylesheet.text
    assert "#app-view.workspace-mode.workspace-family-open .family-panel" in stylesheet.text
    assert "#app-view:not(.workspace-mode) .more-tools-panel.hidden" in stylesheet.text
    assert "function setCompactWorkspaceMode(enabled)" in script.text
    assert 'document.querySelectorAll("#app-view > .panel[id$=\'-view\']")' in script.text
    assert "workspaceModeObserver=new MutationObserver(scheduleWorkspaceModeSync)" in script.text
    assert "const scheduleWorkspaceModeSync=()=>" in script.text
    assert "observerWindowCount>120" in script.text
    assert "workspaceModeObserver.observe(appViewForObserver" in script.text
    assert 'if(!appView||appView.classList.contains("hidden"))return;' in script.text
    assert "setCompactWorkspaceMode(true);" in script.text
    assert "const requestToken=token();" in script.text
    assert 'response.status===401&&path==="/auth/me"&&requestToken&&token()===requestToken' in script.text
    assert 'recordLoginTrace("google-auth-success");storeToken(result.access_token);clearNotice("notice");clearNotice("notice-app");showApp();notice("notice-app","Google 已驗證，正在接續登入…","success");recordLoginTrace("workspace-shown-after-google-auth");const familyBootstrap=Array.isArray(result.families)?{success:true,total:Number(result.total||0),families:result.families}:null;recordLoginTrace(familyBootstrap?"families-preloaded-from-google":"families-bootstrap-missing");await loadApp(result.access_token,familyBootstrap);' in script.text
    assert "let appLoadGeneration = 0;" in script.text
    assert "let accessTokenMemory = null;" in script.text
    assert "function storeToken(value)" in script.text
    assert "function clearToken()" in script.text
    assert "if(!token()&&requestToken)storeToken(requestToken);" in script.text
    assert 'if(token()!==requestToken)throw new Error("登入工作階段已被另一個登入程序更新，請重新選擇帳戶。");' in script.text
    assert "storeToken(result.access_token);" in script.text
    assert "clearToken();" in script.text
    assert "appLoadGeneration+=1;" in script.text
    load_app = script.text.split("async function loadApp(authenticatedToken=null,preloadedFamilies=null){", 1)[1].split("\nfunction updateWorkspaceFamilyLabel", 1)[0]
    assert "const loadGeneration=++appLoadGeneration;" in load_app
    assert "if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken){" in load_app
    greeting_index = load_app.index('const greeting=$("user-greeting");')
    assert greeting_index < load_app.index("showApp();", greeting_index) < load_app.index("await loadFamilies(preloadedFamilies);")
    assert "if(!token()&&requestToken)storeToken(requestToken);" in load_app
    assert 'if(token()!==requestToken)throw new Error("登入工作階段已被另一個登入程序更新，請重新選擇帳戶。");' in load_app
    assert '已通過 Google 驗證，但載入家庭資料時發生問題：' in load_app
    assert 'notice("notice-app","Google 已驗證，但登入資料載入失敗："+error.message,"error");' in script.text
    assert "setCompactWorkspaceMode(false);" in script.text
    assert 'document.getElementById("family-panel")?.scrollIntoView' in script.text
    assert 'classList.toggle("workspace-family-open")' in script.text
    assert "setCompactWorkspaceMode(false);showAuth();" in script.text
    assert "#app-view.workspace-mode .workspace-family-bar {\n  display: flex !important;" in stylesheet.text
    assert 'aria-controls="family-panel"' in page.text
    assert 'id="app-view-title"' in page.text



def test_mobile_transaction_workspace_keeps_quick_add_and_compacts_receipt_tools():
    with TestClient(app) as client:
        page = client.get("/")
        javascript = client.get("/static/app.js").text
        stylesheet = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert 'id="local-receipt-details"' in page.text
    assert 'class="local-receipt-summary"' in page.text
    assert 'id="mobile-transaction-quick-add"' in page.text
    assert 'localReceiptDetails.open=false' in javascript
    assert 'mobileTransactionQuickAdd.addEventListener("click",()=>$("add-transaction-button").click())' in javascript
    assert 'quickAddObserver.observe(transactionFormPanel' in javascript
    assert '.mobile-transaction-quick-add:not(.hidden)' in stylesheet
    assert '.transactions-panel .transaction-card-title{font-size:16px' in stylesheet


def test_workspace_pages_keep_primary_actions_reachable_and_collapse_long_secondary_sections():
    with TestClient(app) as client:
        page = client.get("/")
        javascript = client.get("/static/app.js").text
        stylesheet = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert 'id="workspace-back-to-top"' in page.text
    assert 'aria-label="回到本頁頂端"' in page.text
    assert "const getActiveWorkspace=()" in javascript
    assert 'button.addEventListener("click",()=>{' in javascript
    # Scroll the non-sticky workspace section, not its sticky heading.
    assert 'const target=activeWorkspace;' in javascript
    assert 'target.scrollIntoView({behavior:reduceMotion?"auto":"smooth",block:"start"});' in javascript
    assert 'activeWorkspace?.querySelector(".accounts-heading")' not in javascript
    assert '#app-view.workspace-mode > .panel[id$="-view"] > .accounts-heading' in stylesheet
    assert '#app-view.workspace-mode > .panel[id$="-view"] > .accounts-heading {\n  position: relative;\n  top: auto;\n  z-index: auto;' in stylesheet
    assert '#app-view.workspace-mode > .panel[id$="-view"] {\n  scroll-margin-top: 110px;' in stylesheet
    assert 'scroll-margin-top: 96px;' in stylesheet
    assert ".workspace-back-to-top" in stylesheet
    assert 'id="report-daily-fold"' in page.text
    assert 'id="report-yearly-fold"' in page.text
    assert 'id="report-category-fold"' in page.text
    assert 'id="bank-import-batches-fold"' in page.text
    assert 'id="reconciliation-advanced-fold"' in page.text
    assert 'class="workspace-compact-fold-summary"' in page.text
    assert ".workspace-compact-fold > summary" in stylesheet
    assert "進階核對與結案報告" in page.text

    # Transaction entry keeps its dedicated sticky quick-add control, so the title is not pinned over it.
    assert '#app-view.workspace-mode > #transactions-view > .accounts-heading' in stylesheet
    assert 'position: relative;' in stylesheet


def test_transaction_form_blocks_duplicate_saves_and_locks_controls_until_request_finishes():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        html = client.get("/").text

    assert 'src="/static/app.js?v=20261217-02" defer' in html
    assert "let transactionSaveInFlight = false;" in javascript
    assert "if (transactionSaveInFlight) {" in javascript
    assert "請勿重複送出" in javascript
    assert 'form.setAttribute("aria-busy", String(saving));' in javascript
    assert "control.disabled = true;" in javascript
    assert "transactionSaveInFlight = false;" in javascript
    handler = javascript.split('$("transaction-form").addEventListener("submit",async(event)=>{', 1)[1].split("\nasync function voidTransaction", 1)[0]
    assert handler.index("transactionSaveInFlight = true;") < handler.index("await api(")
    assert handler.index("setTransactionFormSavingState(true);") < handler.index("await api(")
    assert 'resetTransactionForm({ afterSave: true });' in handler


def test_switching_transaction_edit_targets_confirms_before_discarding_current_changes():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    start = javascript.index("function startEditTransaction(item) {")
    end = javascript.index('$("open-transactions").addEventListener("click",showTransactions);', start)
    edit_function = javascript[start:end]
    assert 'confirmDiscardTransactionForm("放棄目前內容並改為修改其他紀錄")' in edit_function
    assert edit_function.index("confirmDiscardTransactionForm(") < edit_function.index("editingTransactionId=item.id;")
    assert "if (transactionSaveInFlight) return false;" in edit_function


def test_family_switch_cannot_interrupt_an_inflight_transaction_save():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'if (selectedFamilyId !== family.family_id && financialOperationInFlight())' in javascript
    assert "完成前不能切換家庭" in javascript
    assert 'function resetTransactionForm({ afterSave = false } = {})' in javascript
    assert "if (transactionSaveInFlight && !afterSave)" in javascript
