from fastapi.testclient import TestClient

from main import app


def _family_access_attachment_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-family-access-attachments.css").text
    return html, css


def test_family_access_attachment_mobile_stylesheet_loads_after_workspace_styles():
    html, css = _family_access_attachment_assets()
    stylesheet = 'href="/static/mobile-family-access-attachments.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-bill-report-refinements.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_family_member_invites_and_member_cards_have_mobile_touch_targets():
    html, css = _family_access_attachment_assets()

    assert 'id="family-members-view"' in html
    assert 'id="family-member-invite-form"' in html
    assert 'id="family-invitations-fold"' in html
    assert "#family-members-view #family-member-invite-submit" in css
    assert "#family-members-view .family-member-actions button" in css
    assert "min-height: 46px" in css
    assert "min-height: 44px" in css


def test_role_permissions_and_member_assignment_remain_readable_on_mobile():
    html, css = _family_access_attachment_assets()

    assert 'id="family-roles-view"' in html
    assert 'id="family-role-permissions-fold"' in html
    assert 'id="family-role-members-fold"' in html
    assert "#family-roles-view .role-permission-option" in css
    assert "#family-roles-view .family-role-member-controls select[multiple]" in css
    assert "#family-roles-view .family-role-member-controls button" in css


def test_attachment_upload_list_and_ocr_results_fit_small_screens():
    html, css = _family_access_attachment_assets()

    assert 'id="attachments-view"' in html
    assert 'id="attachment-target-record"' in html
    assert 'id="attachment-file"' in html
    assert 'id="ocr-result-panel"' in html
    assert "#attachments-view .attachment-target-grid" in css
    assert "#attachments-view .attachment-admin-actions button" in css
    assert "#attachments-view .ocr-extracted-text" in css


def test_family_access_attachment_styles_do_not_add_fixed_or_sticky_overlays():
    _, css = _family_access_attachment_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css
