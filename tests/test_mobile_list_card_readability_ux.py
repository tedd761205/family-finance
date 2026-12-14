from fastapi.testclient import TestClient

from main import app


def test_mobile_list_card_readability_stylesheet_is_loaded_after_form_layout_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-list-readability.css").text

    stylesheet = 'href="/static/mobile-list-readability.css?v=20261214-01"'
    assert stylesheet in html
    assert html.index(stylesheet) > html.index(
        'href="/static/mobile-form-layout.css?v=20261214-01"'
    )
    assert "@media (max-width: 600px)" in css
    assert "@media (max-width: 380px)" in css


def test_mobile_bill_and_payment_cards_keep_titles_and_metadata_on_full_rows():
    with TestClient(app) as client:
        css = client.get("/static/mobile-list-readability.css").text

    for selector in (
        ".bill-card-top",
        ".bill-payment-top",
        ".recurring-bill-top",
    ):
        assert selector in css

    assert "grid-template-columns: minmax(0, 1fr)" in css
    assert "overflow-wrap: anywhere" in css
    assert ".bill-card-top > div:first-child > p" in css
    assert ".bill-payment-top > div:first-child > p" in css


def test_mobile_list_card_amounts_and_statuses_can_wrap_without_clipping():
    with TestClient(app) as client:
        css = client.get("/static/mobile-list-readability.css").text

    assert ".bill-amount-wrap" in css
    assert ".recurring-bill-amount" in css
    assert ".bill-payment-amount" in css
    assert ".bill-card-details" in css
    assert "flex-wrap: wrap" in css
    assert "font-variant-numeric: tabular-nums" in css
    assert ".bill-card-details .bill-status" in css
