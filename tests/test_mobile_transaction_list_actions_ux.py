from fastapi.testclient import TestClient

from main import app


def test_mobile_transaction_list_actions_stylesheet_loads_after_existing_workspace_rules():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-list-actions.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    assert "grid-template-columns: repeat(auto-fit, minmax(min(100%, 76px), 1fr))" in stylesheet.text
    assert stylesheet.text.index("@media (max-width: 760px)") < stylesheet.text.index(
        "@media (max-width: 380px)"
    )
    assert 'href="/static/mobile-transaction-list-actions.css?v=20261214-01"' in page.text
    assert page.text.index(
        'href="/static/mobile-transaction-list-actions.css?v=20261214-01"'
    ) > page.text.index(
        'href="/static/mobile-transaction-entry.css?v=20261214-01"'
    )


def test_mobile_transaction_card_actions_are_evenly_sized_and_comfortable_to_tap():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-list-actions.css")

    css = stylesheet.text
    assert "#transactions-view .transaction-card-actions" in css
    assert "repeat(auto-fit, minmax(min(100%, 76px), 1fr))" in css
    assert "min-height: 46px" in css
    assert "button:focus-visible" in css
    assert "outline-offset: 2px" in css
    assert "overflow-wrap: anywhere" in css
    assert "touch-action: manipulation" in css


def test_mobile_transaction_list_action_refinements_do_not_create_fixed_or_sticky_overlays():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-list-actions.css")

    assert "position: fixed" not in stylesheet.text
    assert "position: sticky" not in stylesheet.text
