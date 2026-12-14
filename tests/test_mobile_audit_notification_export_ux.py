from fastapi.testclient import TestClient

from main import app


def _audit_notification_export_mobile_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-audit-notification-export.css").text
    return html, css


def test_audit_notification_export_stylesheet_loads_after_family_admin_styles():
    html, css = _audit_notification_export_mobile_assets()
    stylesheet = 'href="/static/mobile-audit-notification-export.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-family-access-attachments.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 420px)" in css


def test_audit_filters_cards_and_pagination_are_touch_friendly():
    html, css = _audit_notification_export_mobile_assets()

    assert 'id="audit-logs-view"' in html
    assert 'id="audit-log-filter-form"' in html
    assert 'id="audit-log-prev"' in html
    assert "#audit-logs-view .audit-log-filters input" in css
    assert "#audit-logs-view .audit-log-card" in css
    assert "#audit-logs-view .audit-log-pagination button" in css
    assert "min-height: 46px" in css
    assert "min-height: 44px" in css


def test_notifications_and_export_actions_fit_narrow_screens():
    html, css = _audit_notification_export_mobile_assets()

    assert 'id="notifications-exports-view"' in html
    assert 'id="notifications-list"' in html
    assert 'id="export-template-form"' in html
    assert 'id="export-schedule-form"' in html
    assert 'id="export-runs-list"' in html
    assert "#notifications-exports-view .notification-admin-card > button" in css
    assert "#notifications-exports-view .export-admin-actions button" in css
    assert "#notifications-exports-view .export-columns" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css


def test_export_folds_and_schedule_controls_keep_comfortable_mobile_targets():
    html, css = _audit_notification_export_mobile_assets()

    assert 'id="export-templates-fold"' in html
    assert 'id="export-schedules-fold"' in html
    assert 'id="export-runs-fold"' in html
    assert "#notifications-exports-view .family-admin-export-fold > summary" in css
    assert "#notifications-exports-view #export-schedule-form select" in css
    assert "min-height: 54px" in css
    assert "min-height: 46px" in css


def test_audit_notification_export_mobile_styles_add_no_fixed_or_sticky_overlays():
    _, css = _audit_notification_export_mobile_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css
