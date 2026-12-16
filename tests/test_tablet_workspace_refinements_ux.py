from fastapi.testclient import TestClient

from main import app


def _tablet_workspace_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/tablet-workspace-refinements.css").text
    return html, css


def test_tablet_workspace_stylesheet_loads_after_existing_workspace_assets():
    html, css = _tablet_workspace_assets()
    stylesheet = 'href="/static/tablet-workspace-refinements.css?v=20261216-04"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/pwa-install.css?v=20261215-03"'
    )
    assert "@media (min-width: 761px) and (max-width: 840px)" in css


def test_ipad_portrait_transaction_and_report_filters_use_two_columns():
    html, css = _tablet_workspace_assets()

    assert 'id="transactions-view"' in html
    assert 'id="reports-view"' in html
    assert "#transactions-view .transaction-filters" in css
    assert "#reports-view .report-filter-grid" in css
    assert css.count("grid-template-columns: repeat(2, minmax(0, 1fr))") >= 2


def test_tablet_workspace_actions_wrap_and_keep_comfortable_touch_targets():
    _, css = _tablet_workspace_assets()

    assert ".accounts-heading" in css
    assert "flex-wrap: wrap" in css
    assert ".heading-actions > button" in css
    assert "min-height: 44px" in css
    assert "white-space: normal" in css


def test_tablet_refinements_do_not_add_fixed_or_sticky_overlays():
    _, css = _tablet_workspace_assets()

    assert "position: fixed" not in css
    assert "position: sticky" not in css

def test_ipad_portrait_bill_filters_use_two_columns_and_full_width_apply_action():
    html, css = _tablet_workspace_assets()

    assert 'id="bill-filter-fold"' in html
    assert "#bills-view .workspace-filter-fold .transaction-filters" in css
    assert "#bills-view .workspace-filter-fold .transaction-filters > button" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "min-height: 44px" in css


def test_single_option_bill_filters_use_one_clear_tablet_row():
    html, css = _tablet_workspace_assets()

    assert 'id="bill-payment-filter-fold"' in html
    assert 'id="recurring-bill-include-inactive"' in html
    assert "#bill-payments-view .workspace-filter-fold .transaction-filters" in css
    assert "#recurring-bills-view > .transaction-filters" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css

def test_ipad_portrait_reconciliation_form_sessions_and_summary_are_readable():
    html, css = _tablet_workspace_assets()

    assert 'id="bank-reconciliation-view"' in html
    assert 'id="reconciliation-session-form"' in html
    assert 'id="reconciliation-detail-panel"' in html
    assert "#bank-reconciliation-view .account-form-grid" in css
    assert "#bank-reconciliation-view .reconciliation-session-card" in css
    assert "#bank-reconciliation-view .reconciliation-kpis" in css
    assert "grid-template-columns: repeat(3, minmax(0, 1fr))" in css
    assert "#bank-reconciliation-view .reconciliation-advanced-grid" in css
    assert "min-height: 44px" in css


def test_ipad_portrait_attachments_keep_targets_and_cards_readable():
    html, css = _tablet_workspace_assets()

    assert 'id="attachments-view"' in html
    assert 'id="attachment-target-type"' in html
    assert 'id="attachment-target-record"' in html
    assert 'id="attachment-upload-form"' in html
    assert 'id="attachments-list"' in html
    assert "#attachments-view .attachment-target-grid" in css
    assert "#attachments-view .attachment-admin-card" in css
    assert "#attachments-view .attachment-admin-actions button" in css
    assert "#attachments-view .ocr-extracted-text" in css
    assert "overflow-wrap: anywhere" in css


def test_ipad_attachment_and_reconciliation_controls_remain_touch_friendly():
    _, css = _tablet_workspace_assets()

    assert "#attachments-view .attachment-admin-actions button" in css
    assert "#bank-reconciliation-view .reconciliation-session-actions > button" in css
    assert "#bank-reconciliation-view .reconciliation-manual-select" in css
    assert "min-height: 44px" in css
    assert "position: fixed" not in css
    assert "position: sticky" not in css

def test_ipad_portrait_notifications_and_export_cards_are_readable():
    html, css = _tablet_workspace_assets()

    assert 'id="notifications-exports-view"' in html
    assert 'id="notifications-list"' in html
    assert 'id="notification-unread-count"' in html
    assert "#notifications-exports-view .notification-admin-card" in css
    assert "#notifications-exports-view .notification-admin-card > button" in css
    assert "grid-template-columns: repeat(3, minmax(0, 1fr))" in css
    assert "#notifications-exports-view .export-admin-actions" in css
    assert "#notifications-exports-view .export-admin-card > button" in css


def test_ipad_portrait_export_template_and_schedule_forms_keep_touch_targets():
    html, css = _tablet_workspace_assets()

    assert 'id="export-templates-fold"' in html
    assert 'id="export-template-form"' in html
    assert 'id="export-template-columns"' in html
    assert 'id="export-schedules-fold"' in html
    assert 'id="export-schedule-form"' in html
    assert "#notifications-exports-view #export-template-form .account-form-grid" in css
    assert "#notifications-exports-view #export-schedule-form .account-form-grid" in css
    assert "#notifications-exports-view .export-column-option" in css
    assert "min-height: 44px" in css


def test_ipad_portrait_export_run_history_and_fold_headers_wrap_cleanly():
    html, css = _tablet_workspace_assets()

    assert 'id="export-runs-fold"' in html
    assert 'id="export-runs-list"' in html
    assert 'id="export-runs-summary"' in html
    assert "#notifications-exports-view .family-admin-export-fold > summary" in css
    assert "#notifications-exports-view #export-runs-summary" in css
    assert "overflow-wrap: anywhere" in css
    assert "position: fixed" not in css
    assert "position: sticky" not in css

def test_ipad_portrait_family_member_invites_and_member_cards_are_clear():
    html, css = _tablet_workspace_assets()

    assert 'id="family-members-view"' in html
    assert 'id="family-member-invite-form"' in html
    assert 'id="family-members-list"' in html
    assert 'id="family-invitations-list"' in html
    assert "#family-members-view .member-invite-form" in css
    assert "#family-members-view .family-member-card" in css
    assert "#family-members-view .family-member-roles" in css
    assert "#family-members-view .family-invitation-row" in css
    assert "min-height: 44px" in css


def test_ipad_portrait_role_permissions_and_member_assignment_are_touch_friendly():
    html, css = _tablet_workspace_assets()

    assert 'id="family-roles-view"' in html
    assert 'id="family-role-permissions"' in html
    assert 'id="family-role-scopes"' in html
    assert 'id="family-role-members"' in html
    assert "#family-roles-view .family-role-card" in css
    assert "#family-roles-view .role-permission-groups" in css
    assert "#family-roles-view .role-scope-grid" in css
    assert "#family-roles-view .family-role-member-controls select" in css
    assert "min-height: 104px" in css
    assert "min-height: 44px" in css


def test_ipad_portrait_audit_filters_records_and_pagination_are_readable():
    html, css = _tablet_workspace_assets()

    assert 'id="audit-logs-view"' in html
    assert 'id="audit-log-filter-form"' in html
    assert 'id="audit-logs-list"' in html
    assert 'id="audit-log-page-label"' in html
    assert "#audit-logs-view .audit-log-filters" in css
    assert "#audit-logs-view .audit-log-card-top" in css
    assert "#audit-logs-view .audit-log-time" in css
    assert "#audit-logs-view .audit-log-pagination" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert "position: fixed" not in css
    assert "position: sticky" not in css
