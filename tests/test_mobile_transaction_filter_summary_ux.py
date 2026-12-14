from fastapi.testclient import TestClient

from main import app


def test_mobile_transaction_filter_summary_stylesheet_loads_after_transaction_actions_styles():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-filter-summary.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    assert 'href="/static/mobile-transaction-filter-summary.css?v=20261214-02"' in page.text
    assert page.text.index(
        'href="/static/mobile-transaction-filter-summary.css?v=20261214-02"'
    ) > page.text.index(
        'href="/static/mobile-transaction-list-actions.css?v=20261214-01"'
    )


def test_mobile_transaction_search_and_filters_keep_large_touch_targets_and_focus():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-filter-summary.css")

    css = stylesheet.text
    assert "#transactions-view .transaction-searchbar button" in css
    assert "#transactions-view .transaction-quick-types button" in css
    assert "#transactions-view .transaction-quick-ranges button" in css
    assert "min-height: 46px" in css
    assert "min-height: 44px" in css
    assert "button:focus-visible" in css
    assert "input[type=\"date\"]" in css
    assert "font-size: 16px" in css
    assert ".transaction-active-filter-chip" in css


def test_narrow_mobile_transaction_count_and_sort_controls_use_separate_rows():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-filter-summary.css")

    css = stylesheet.text
    assert "@media (max-width: 420px)" in css
    assert "#transactions-view .transaction-list-toolbar" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css
    assert "#transactions-view .transaction-sort-control select" in css
    assert "max-width: none" in css
    assert "min-height: 46px" in css


def test_mobile_transaction_filter_summary_controls_remain_present_and_unmodified():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    for element_id in (
        "transaction-search",
        "transaction-search-submit",
        "transaction-search-clear",
        "transaction-filter-type",
        "transaction-filter-account",
        "transaction-filter-start",
        "transaction-filter-end",
        "transaction-include-voided",
        "apply-transaction-filters",
        "clear-transaction-filters",
        "transaction-active-filters",
        "transaction-sort",
        "transaction-summary",
    ):
        assert f'id="{element_id}"' in page.text


def test_mobile_transaction_filter_summary_refinements_do_not_add_fixed_or_sticky_overlays():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-filter-summary.css")

    assert "position: fixed" not in stylesheet.text
    assert "position: sticky" not in stylesheet.text
