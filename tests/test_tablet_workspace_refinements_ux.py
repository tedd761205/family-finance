from fastapi.testclient import TestClient

from main import app


def _tablet_workspace_assets():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/tablet-workspace-refinements.css").text
    return html, css


def test_tablet_workspace_stylesheet_loads_after_existing_workspace_assets():
    html, css = _tablet_workspace_assets()
    stylesheet = 'href="/static/tablet-workspace-refinements.css?v=20261216-02"'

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
    assert css.count("grid-template-columns: repeat(2, minmax(0, 1fr))") == 2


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

