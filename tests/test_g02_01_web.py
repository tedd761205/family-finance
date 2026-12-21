import logging

from fastapi.testclient import TestClient

from main import app


def test_home_serves_family_finance_web_interface():
    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert "家庭記帳系統" in response.text
    assert 'id="auth-form"' in response.text
    assert 'id="app-view"' in response.text


def test_frontend_assets_are_served():
    with TestClient(app) as client:
        css = client.get("/static/styles.css")
        javascript = client.get("/static/app.js")

    assert css.status_code == 200
    assert "auth-layout" in css.text
    assert javascript.status_code == 200
    assert "/auth/login" in javascript.text
    assert "/families/mine" in javascript.text


def test_app_config_exposes_only_public_frontend_settings(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "public-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("PURCHASE_LINE_ITEMS_ENABLED", "false")
    monkeypatch.delenv("MONTHLY_BUDGETS_ENABLED", raising=False)

    with TestClient(app) as client:
        response = client.get("/app-config")

    assert response.status_code == 200
    assert response.json() == {
        "google_client_id": "public-client-id.apps.googleusercontent.com",
        "purchase_line_items_enabled": False,
        "monthly_budgets_enabled": False,
    }


def test_app_config_can_enable_purchase_items_after_migration(monkeypatch):
    monkeypatch.setenv("PURCHASE_LINE_ITEMS_ENABLED", "true")

    with TestClient(app) as client:
        response = client.get("/app-config")

    assert response.status_code == 200
    assert response.json()["purchase_line_items_enabled"] is True


def test_android_line_webview_uses_user_tap_for_chrome_handoff_without_reloading_login():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    assert 'id="android-browser-help"' in page.text
    assert 'id="open-in-chrome"' in page.text
    assert 'panel.classList.remove("hidden");' in page.text
    assert 'authPanel.insertBefore(panel, authPanel.firstChild);' in page.text
    assert 'link.textContent = "點一下在 Chrome 開啟，並在 Chrome 完成登入";' in page.text
    assert 'window.location.replace(link.href)' not in page.text
    assert 'sessionStorage.getItem(handoffKey)' not in page.text


def test_google_login_same_session_race_does_not_skip_family_loading():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        css = client.get("/static/styles.css").text

    # A newer load only supersedes this response when the bearer session changed.
    assert "if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken){" in javascript
    assert "await loadFamilies(preloadedFamilies);" in javascript
    assert "if(loadGeneration!==appLoadGeneration)return;" not in javascript

    # The direct form is placed above the Google iframe on narrow screens.
    assert "#auth-view #auth-form{order:2}" in css
    assert "#auth-view #auth-form{position:relative;z-index:2;pointer-events:auto}" in css
    assert "#auth-view #google-area{order:4;display:block;margin:0}" in css
    assert "#auth-view #google-area{position:relative;z-index:1}" in css



def test_google_button_is_not_recreated_by_unrelated_window_focus_changes():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    # Clipboard and other browser focus changes must not replace the live GSI iframe.
    assert "refreshGoogleButtonAfterReturn" not in javascript
    assert 'window.addEventListener("focus"' not in javascript
    assert 'document.addEventListener("visibilitychange"' not in javascript
    assert "google.accounts.id.renderButton(slot" in javascript


def test_login_interaction_diagnostic_has_copy_button_and_focus_trace():
    with TestClient(app) as client:
        page = client.get("/?interaction-check=1")

    assert page.status_code == 200
    assert 'copyButton.textContent = "複製診斷內容"' in page.text
    assert 'navigator.clipboard.writeText(value)' in page.text
    assert 'lastFocusEvent = "視窗重新取得焦點"' in page.text
    assert '"視窗焦點：" + lastFocusEvent' in page.text



def test_google_login_continues_with_the_exact_issued_token_and_records_phases():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "async function loadApp(authenticatedToken=null,preloadedFamilies=null)" in javascript
    assert "await loadApp(result.access_token,familyBootstrap)" in javascript
    assert 'recordLoginTrace("google-auth-success")' in javascript
    assert 'recordLoginTrace("auth-me-success")' in javascript
    assert 'recordLoginTrace("auth-me-skipped; fresh-google-token")' in javascript
    assert 'recordLoginTrace(preloadedFamilies?"families-bootstrap-start":"families-request-start");' in javascript
    assert 'recordLoginTrace("families-loaded")' in javascript
    load_app = javascript.split("async function loadApp(authenticatedToken=null,preloadedFamilies=null){", 1)[1].split("\nfunction updateWorkspaceFamilyLabel", 1)[0]
    assert load_app.index("showApp();") < load_app.index("await loadFamilies(preloadedFamilies);")
    assert 'notice("notice-app","登入成功，正在準備家庭工作區…","success");' in load_app


def test_google_auth_success_reveals_workspace_before_session_bootstrap():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    expected = (
        'recordLoginTrace("google-auth-success");storeToken(result.access_token);'
        'clearNotice("notice");clearNotice("notice-app");showApp();'
        'notice("notice-app","Google 已驗證，正在接續登入…","success");'
        'recordLoginTrace("workspace-shown-after-google-auth");'
        'const familyBootstrap=Array.isArray(result.families)?{success:true,total:Number(result.total||0),families:result.families}:null;'
        'recordLoginTrace(familyBootstrap?"families-preloaded-from-google":"families-bootstrap-missing");'
        'await loadApp(result.access_token,familyBootstrap);'
    )
    assert expected in javascript


def test_fresh_google_login_cannot_be_cancelled_by_stale_load_generation():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    load_app = javascript.split("async function loadApp(authenticatedToken=null,preloadedFamilies=null){", 1)[1].split("\\nfunction updateWorkspaceFamilyLabel", 1)[0]
    assert "const isFreshGoogleLogin=Boolean(authenticatedToken);" in load_app
    assert "if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken){" in load_app
    assert 'recordLoginTrace(preloadedFamilies?"families-bootstrap-start":"families-request-start");' in load_app
    assert 'notice("notice-app",preloadedFamilies?"帳戶驗證完成，正在準備家庭清單…":"帳戶驗證完成，正在讀取家庭清單…","success");' in load_app
    assert "if(isFreshGoogleLogin){" in load_app
    assert "currentUser=null;" in load_app
    assert 'currentUser=await api("/auth/me");' in load_app
    assert load_app.index("if(isFreshGoogleLogin){") < load_app.index("await loadFamilies(preloadedFamilies);")


def test_fresh_google_login_skips_redundant_profile_request_before_family_loading():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    load_app = javascript.split("async function loadApp(authenticatedToken=null,preloadedFamilies=null){", 1)[1].split("\\nfunction updateWorkspaceFamilyLabel", 1)[0]
    assert 'if(isFreshGoogleLogin){' in load_app
    assert 'recordLoginTrace("auth-me-skipped; fresh-google-token");' in load_app
    assert 'currentUser=await api("/auth/me");' in load_app
    assert load_app.index('recordLoginTrace("auth-me-skipped; fresh-google-token");') < load_app.index('await loadFamilies(preloadedFamilies);')
    assert 'notice("notice-app",preloadedFamilies?"帳戶驗證完成，正在準備家庭清單…":"帳戶驗證完成，正在讀取家庭清單…","success");' in load_app
    assert 'recordLoginTrace(preloadedFamilies?"families-bootstrap-start":"families-request-start");' in load_app

def test_login_page_releases_new_app_js_cache_version():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    assert "/static/app.js?v=20261221-03" in page.text

def test_google_login_preloads_family_list_without_a_second_browser_request():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "async function loadApp(authenticatedToken=null,preloadedFamilies=null)" in javascript
    assert "async function loadFamilies(preloadedResult=null)" in javascript
    assert "async function refreshFamilyNavigationPermissions(preloadedCodes=null)" in javascript
    assert "Array.isArray(selectedFamily?.permission_codes)?selectedFamily.permission_codes:null" in javascript
    assert 'await refreshFamilyNavigationPermissions();' in javascript
    permission_bootstrap = javascript.split("async function refreshFamilyNavigationPermissions(preloadedCodes=null){", 1)[1].split("\\nfunction setCompactWorkspaceMode", 1)[0]
    assert "if(Array.isArray(preloadedCodes)){" in permission_bootstrap
    assert 'currentFamilyPermissionCodes=new Set(preloadedCodes);' in permission_bootstrap
    assert permission_bootstrap.index("if(Array.isArray(preloadedCodes)){") < permission_bootstrap.index('const result=await api("/families/"+selectedFamilyId+"/my-permissions");')
    assert 'preloadedResult&&Array.isArray(preloadedResult.families)?preloadedResult:await api("/families/mine")' in javascript
    assert "await loadFamilies(preloadedFamilies);" in javascript
    assert "await loadApp(result.access_token,familyBootstrap);" in javascript
    assert 'recordLoginTrace(familyBootstrap?"families-preloaded-from-google":"families-bootstrap-missing");' in javascript


def test_google_login_response_schema_carries_the_active_family_list():
    from app.schemas.google_auth import GoogleLoginResponse

    response = GoogleLoginResponse(
        access_token="test-access-token",
        total=1,
        families=[
            {
                "family_id": 12,
                "family_name": "測試家庭",
                "currency": "TWD",
                "family_member_id": 34,
                "status": "active",
                "permission_codes": ["accounts.read", "transactions.read"],
            }
        ],
    )

    payload = response.model_dump()
    assert payload["access_token"] == "test-access-token"
    assert payload["total"] == 1
    assert payload["families"][0]["family_id"] == 12
    assert payload["families"][0]["family_member_id"] == 34
    assert payload["families"][0]["permission_codes"] == ["accounts.read", "transactions.read"]


def test_frontend_handles_session_and_family_loading_errors_safely():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert "已通過 Google 驗證，但載入家庭資料時發生問題：" in javascript
    assert "伺服器端 Token 撤銷未確認" in javascript
    assert "let revoked=false" in javascript


def test_optional_feature_401_does_not_clear_authenticated_session():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    # Optional feature checks (for example invoice persistence availability)
    # may return 401 before or during login and must not force the whole app
    # back to the login screen. Only the session validation endpoint can do so.
    assert 'response.status===401&&path==="/auth/me"&&requestToken&&token()===requestToken' in javascript


def test_login_page_uses_new_app_js_cache_version_after_session_guard_fix():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    assert "/static/app.js?v=20261221-03" in page.text


def test_mobile_ux_foundation_uses_comfortable_touch_targets_and_accessible_motion():
    with TestClient(app) as client:
        css = client.get("/static/styles.css")

    assert css.status_code == 200
    assert "System-wide comfort baseline" in css.text
    assert "min-height: 46px" in css.text
    assert 'font-size: 16px' in css.text
    assert "prefers-reduced-motion: reduce" in css.text
    assert "touch-action: manipulation" in css.text






def test_client_diagnostics_accepts_only_sanitized_ui_state(caplog):
    payload = {
        "event": "window-focus",
        "viewport_width": 950,
        "viewport_height": 940,
        "visibility": "visible",
        "has_focus": True,
        "auth_display": "grid",
        "app_display": "none",
        "active_element": "iframe#gsi_123",
        "login_tab_hit": "#login-tab@button#login-tab.tab.active",
        "google_hit": "#google-button@iframe#gsi_123",
        "iframe_summary": "iframe#gsi_123:320x44@566,588:zauto:pauto:accounts.google.com",
        "overlay_summary": "iframe#gsi_123:zauto:pauto:320x44",
        "last_interaction": "pointerdown:iframe#gsi_123",
        "last_focus_event": "window-focus",
        "login_trace": ["google-credential-received", "google-auth-success"],
        "error_types": ["window-error:TypeError"],
        # These deliberately sensitive-looking keys must be ignored.
        "email": "private@example.com",
        "access_token": "never-log-this-token",
        "family_name": "Private family",
        "input_values": {"password": "never-log-this-password"},
    }

    with TestClient(app) as client:
        with caplog.at_level(logging.WARNING, logger="family_finance.login_diagnostics"):
            response = client.post("/client-diagnostics", json=payload)

    assert response.status_code == 202
    assert response.json() == {"accepted": True}
    assert "LOGIN_CLIENT_DIAGNOSTIC" in caplog.text
    assert "window-focus" in caplog.text
    assert "private@example.com" not in caplog.text
    assert "never-log-this-token" not in caplog.text
    assert "never-log-this-password" not in caplog.text
    assert "Private family" not in caplog.text


def test_client_diagnostics_rejects_cross_origin_requests():
    with TestClient(app) as client:
        response = client.post(
            "/client-diagnostics",
            headers={"Origin": "https://untrusted.example"},
            json={"event": "page-start"},
        )

    assert response.status_code == 403


def test_login_diagnostic_page_auto_reports_without_requiring_copy_button():
    with TestClient(app) as client:
        response = client.get("/?interaction-check=1")

    assert response.status_code == 200
    assert 'fetch("/client-diagnostics"' in response.text
    assert 'credentials: "omit"' in response.text
    assert 'report("window-focus")' in response.text
    assert 'report("visibility")' in response.text
    assert 'report("heartbeat")' in response.text
    assert "不含帳號資料" in response.text

def test_login_diagnostic_inline_script_has_valid_line_breaks():
    with TestClient(app) as client:
        page = client.get("/?interaction-check=1")

    assert page.status_code == 200
    broken = (
        "const value = output.textContent || status.textContent;"
        + chr(92)
        + "n            await"
    )
    assert broken not in page.text
    assert (
        "const value = output.textContent || status.textContent;\n"
        "            await navigator.clipboard.writeText(value);"
    ) in page.text


def test_bill_workspace_compacts_filters_and_optional_fields_without_hiding_existing_values():
    with TestClient(app) as client:
        page = client.get("/")
        javascript = client.get("/static/app.js").text
        css = client.get("/static/styles.css").text

    assert page.status_code == 200
    assert 'id="bill-filter-fold"' in page.text
    assert 'id="apply-bill-filters"' in page.text
    assert 'id="bill-advanced-fields"' in page.text
    for field_id in (
        "bill-number",
        "bill-period-start",
        "bill-period-end",
        "bill-tax",
        "bill-discount",
        "bill-note",
    ):
        assert f'id="{field_id}"' in page.text
    assert '$("bill-advanced-fields").open=false;' in javascript
    assert 'const hasSupplementalFields=Boolean(' in javascript
    assert '$("bill-advanced-fields").open=hasSupplementalFields;' in javascript
    assert ".workspace-filter-fold > summary" in css
    assert ".workspace-form-fold > summary" in css


def test_home_sets_google_popup_compatible_coop_policy():
    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert response.headers.get("cross-origin-opener-policy") == "same-origin-allow-popups"


def test_invoice_availability_is_only_checked_after_family_permissions_ready():
    with TestClient(app) as client:
        script = client.get("/static/invoice-csv-import.js").text
        page = client.get("/")

    assert 'window.addEventListener("family-finance:permissions-updated"' in script
    assert "await refreshPersistenceAvailability();" in script
    assert "    refreshPersistenceAvailability();" not in script
    assert "/static/invoice-csv-import.js?v=20261203-8" in page.text

def test_login_coop_trace_is_lightweight_and_opt_in():
    with TestClient(app) as client:
        response = client.get("/?login-coop=20261203-02")

    assert response.status_code == 200
    assert 'get("login-coop") !== "20261203-02"' in response.text
    assert 'window.__familyFinanceReportLoginDiagnostic = stage => report("app-stage", { stage });' in response.text
    assert 'const maxReports = 60;' in response.text
    assert 'observer.observe({ entryTypes: ["longtask"] });' in response.text
    assert 'entry.duration >= 250' in response.text
    assert 'report("app-stage", { stage });' in response.text
    trace_script = response.text.split('const maxReports = 60;', 1)[1].split('</script>', 1)[0]
    assert 'addEventListener("focus"' not in trace_script
    assert 'addEventListener("visibilitychange"' not in trace_script
    assert 'fetch("/client-diagnostics"' in response.text
    assert 'credentials: "omit"' in response.text
    assert "document.querySelectorAll(\"body *\")" not in response.text


def test_google_login_traces_completion_and_optional_receipt_return_branch():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    load_app = javascript.split(
        "async function loadApp(authenticatedToken=null,preloadedFamilies=null){", 1
    )[1].split("\\nfunction updateWorkspaceFamilyLabel", 1)[0]
    assert 'recordLoginTrace("receipt-return-check;present="+Boolean(pendingReceiptReturn)' in load_app
    assert 'activeTransactionDiagnosticSource="receipt-return";' in load_app
    assert "await showTransactions();" in load_app
    assert 'recordLoginTrace("receipt-return-transactions-done");' in load_app
    assert 'recordLoginTrace("loadApp-complete");' in load_app

    show_transactions = javascript.split(
        "async function showTransactions() {", 1
    )[1].split("\\n\\nlet purchaseAmountAuto", 1)[0]
    assert "const diagnosticSource=activeTransactionDiagnosticSource;" in show_transactions
    assert "await loadTransactionSupportData();" in show_transactions
    assert "await loadTransactions();" in show_transactions
    assert 'recordLoginTrace("receipt-return-transactions-finished");' in show_transactions

    transaction_loader = javascript.split(
        "async function loadTransactions() {", 1
    )[1].split("\\nfunction focusUpdatedTransaction", 1)[0]
    assert 'recordLoginTrace("receipt-return-list-response;rows="+transactionRows.length)' in transaction_loader
    assert 'const diagnosticSource=activeTransactionDiagnosticSource;' in transaction_loader
    assert 'recordLoginTrace("receipt-return-render-done")' in transaction_loader
