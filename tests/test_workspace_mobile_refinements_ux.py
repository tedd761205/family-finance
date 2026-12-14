from fastapi.testclient import TestClient

from main import app


def _workspace_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/workspace-mobile-refinements.css").text
    return html, css


def test_workspace_mobile_refinements_load_after_existing_mobile_styles():
    html, css = _workspace_assets()
    stylesheet = 'href="/static/workspace-mobile-refinements.css?v=20261214-01"'

    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/home-overview-refinements.css?v=20261214-01"'
    )
    assert "@media (max-width: 760px)" in css
    assert "@media (max-width: 380px)" in css


def test_account_workspace_keeps_summary_compact_and_actions_easy_to_tap():
    _, css = _workspace_assets()

    assert "#accounts-view .accounts-summary" in css
    assert "#accounts-view .account-card-top" in css
    assert "#accounts-view .account-actions button" in css
    assert "min-height: 44px" in css
    assert "font-variant-numeric: tabular-nums" in css


def test_bill_workspace_keeps_filters_and_card_actions_clear():
    _, css = _workspace_assets()

    assert "#bills-view #bill-filter-fold > summary" in css
    assert "#bills-view .bill-card-details" in css
    assert "#bills-view .bill-card .account-actions button" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css


def test_reconciliation_workspace_prioritizes_main_action_and_readability():
    _, css = _workspace_assets()

    assert "#bank-reconciliation-view > .subpanel > form .form-actions button" in css
    assert "#bank-reconciliation-view .reconciliation-kpi strong" in css
    assert "#bank-reconciliation-view #reconciliation-detail-panel .heading-actions button" in css
    assert "min-height: 46px" in css


def test_mobile_workspace_refinements_do_not_add_sticky_overlays_or_positioning():
    _, css = _workspace_assets()

    assert "position: sticky" not in css
    assert "position: fixed" not in css
