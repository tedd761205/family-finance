from fastapi.testclient import TestClient

from main import app


def test_narrow_mobile_transaction_card_stylesheet_loads_after_existing_card_details():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/mobile-transaction-card-density.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    assert 'href="/static/mobile-transaction-card-density.css?v=20261215-01"' in page.text
    assert page.text.index(
        'href="/static/mobile-transaction-card-density.css?v=20261215-01"'
    ) > page.text.index(
        'href="/static/mobile-transaction-readonly-details.css?v=20261214-01"'
    )


def test_very_narrow_phone_cards_keep_the_amount_next_to_the_description():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-card-density.css")

    css = stylesheet.text
    assert "@media (max-width: 380px)" in css
    assert "#transactions-view .transaction-card-top" in css
    assert "grid-template-columns: minmax(0, 1fr) minmax(88px, 38%)" in css
    assert "#transactions-view .transaction-amount" in css
    assert "justify-self: end" in css
    assert "max-width: 100%" in css
    assert "min-width: 0" in css


def test_narrow_transaction_cards_allow_long_descriptions_and_amounts_to_wrap():
    with TestClient(app) as client:
        stylesheet = client.get("/static/mobile-transaction-card-density.css")

    css = stylesheet.text
    assert "overflow-wrap: anywhere" in css
    assert "font-size: clamp(13px, 3.9vw, 15px)" in css
    assert "position: fixed" not in css
    assert "position: sticky" not in css


def test_transaction_actions_and_readonly_details_remain_on_the_original_page():
    with TestClient(app) as client:
        page = client.get("/")

    assert page.status_code == 200
    for selector in (
        'id="transactions-list"',
        'id="transaction-filter-type"',
        'id="transaction-sort"',
    ):
        assert selector in page.text
