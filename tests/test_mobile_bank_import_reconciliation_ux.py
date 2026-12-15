from fastapi.testclient import TestClient

from main import app


def _bank_mobile_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-bank-import-reconciliation.css").text
    return html, css


def test_bank_import_reconciliation_mobile_stylesheet_is_loaded():
    html, css = _bank_mobile_assets()
    stylesheet = 'href="/static/mobile-bank-import-reconciliation.css?v=20261215-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-audit-notification-export.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 420px)" in css


def test_bank_import_mode_and_passbook_controls_are_mobile_friendly():
    html, css = _bank_mobile_assets()

    assert 'id="bank-imports-view"' in html
    assert 'id="bank-import-mode-switch"' not in html
    assert 'data-import-mode="bank"' in html
    assert 'id="bank-import-passbook-camera-button"' in html
    assert 'id="bank-import-passbook-choose"' in html
    assert "#bank-imports-view .bank-import-mode-switch" in css
    assert "#bank-imports-view #bank-import-passbook-panel .form-actions" in css
    assert "min-height: 54px" in css
    assert "min-height: 46px" in css


def test_bank_import_preview_and_confirmation_are_kept_separate():
    html, css = _bank_mobile_assets()

    assert 'id="bank-import-inspect-form"' in html
    assert 'id="bank-import-upload"' in html
    assert 'id="bank-import-confirm"' in html
    assert 'id="bank-import-create-transactions"' in html
    assert "#bank-imports-view .import-table-wrap" in css
    assert "#bank-imports-view #bank-import-create-transactions-wrap" in css
    assert "min-width: 680px" in css


def test_reconciliation_session_and_matching_controls_fit_mobile():
    html, css = _bank_mobile_assets()

    assert 'id="bank-reconciliation-view"' in html
    assert 'id="reconciliation-session-form"' in html
    assert 'id="reconciliation-detail-panel"' in html
    assert 'id="reconciliation-advanced-fold"' in html
    assert "#bank-reconciliation-view .reconciliation-session-actions" in css
    assert "#bank-reconciliation-view .reconciliation-manual-select" in css
    assert "#bank-reconciliation-view .reconciliation-advanced-grid" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css


def test_bank_mobile_styles_do_not_add_fixed_or_sticky_overlays():
    _, css = _bank_mobile_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css



def test_mobile_import_preview_explains_horizontal_table_scrolling():
    html, css = _bank_mobile_assets()

    assert 'class="tiny muted import-preview-scroll-hint"' in html
    assert "手機上可左右滑動預覽表格，查看全部欄位。" in html
    assert "#bank-imports-view .import-preview-scroll-hint" in css
    assert "display: none" in css
    assert "display: block" in css
    assert "-webkit-overflow-scrolling: touch" in css
    assert "overscroll-behavior-x: contain" in css



def test_import_batch_statuses_are_separate_and_have_distinct_mobile_styles():
    html, css = _bank_mobile_assets()
    with TestClient(app) as client:
        app_script = client.get("/static/app.js").text

    assert "狀態說明：待確認匯入＝仍是預覽" in html
    assert "已匯入明細＝可供建立對帳工作階段（不代表已完成配對）" in html
    assert 'const labels={previewed:"待確認匯入",confirmed:"已匯入明細",cancelled:"已取消"}' in app_script
    assert 'const statusClasses={previewed:"import-batch-status-previewed",confirmed:"import-batch-status-confirmed",cancelled:"import-batch-status-cancelled"}' in app_script
    assert 'info.append(title,status,meta)' in app_script
    assert "待確認明細 "+'"+item.ready_rows' in app_script
    assert "#bank-imports-view .import-batch-status-previewed" in css
    assert "#bank-imports-view .import-batch-status-confirmed" in css
    assert "#bank-imports-view .import-batch-status-cancelled" in css


def test_reconciliation_session_draft_and_cancelled_states_are_visually_distinct():
    _, css = _bank_mobile_assets()

    assert "#bank-reconciliation-view .reconciliation-status-draft" in css
    assert "#bank-reconciliation-view .reconciliation-status-cancelled" in css
    assert "#bank-reconciliation-view .reconciliation-status-draft" in css
    assert "#bank-reconciliation-view .reconciliation-status-cancelled" in css
    assert "justify-self: start" in css


def test_reconciliation_progress_summary_is_readable_on_mobile():
    _, css = _bank_mobile_assets()

    assert "#bank-reconciliation-view .reconciliation-kpi-heading" in css
    assert "#bank-reconciliation-view .reconciliation-kpi-note" in css
    assert "#bank-reconciliation-view .reconciliation-kpi-description" in css
    assert "min-height: 88px" in css
    assert "@media (max-width: 760px)" in css


def test_final_report_next_steps_use_clear_two_column_mobile_cards():
    _, css = _bank_mobile_assets()

    assert "#bank-reconciliation-view .reconciliation-report-summary-grid" in css
    assert "#bank-reconciliation-view .reconciliation-report-next-steps" in css
    assert "#bank-reconciliation-view .reconciliation-report-step" in css
    assert "#bank-reconciliation-view .reconciliation-report-ready-note" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "min-height: 46px" in css
