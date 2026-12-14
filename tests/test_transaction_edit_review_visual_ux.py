from fastapi.testclient import TestClient

from main import app


def test_transaction_edit_review_visual_styles_load_after_existing_transaction_styles():
    with TestClient(app) as client:
        page = client.get("/")
        stylesheet = client.get("/static/transaction-edit-review-visual.css")

    assert page.status_code == 200
    assert stylesheet.status_code == 200
    assert 'href="/static/transaction-edit-review-visual.css?v=20261214-01"' in page.text
    assert page.text.index(
        'href="/static/transaction-edit-review-visual.css?v=20261214-01"'
    ) > page.text.index(
        'href="/static/mobile-transaction-readonly-details.css?v=20261214-01"'
    )


def test_transaction_edit_review_visually_distinguishes_changed_and_unchanged_values():
    with TestClient(app) as client:
        stylesheet = client.get("/static/transaction-edit-review-visual.css")

    css = stylesheet.text
    assert ".transaction-edit-review-item.is-changed" in css
    assert '.transaction-edit-review-label::after' in css
    assert 'content: "未變更"' in css
    assert 'content: "已變更"' in css
    assert ".transaction-edit-review-before::before" in css
    assert 'content: "原值"' in css
    assert 'content: "新值"' in css
    assert ".transaction-edit-review-arrow" in css


def test_transaction_edit_review_uses_a_single_column_on_mobile_and_keeps_values_wrappable():
    with TestClient(app) as client:
        stylesheet = client.get("/static/transaction-edit-review-visual.css")

    css = stylesheet.text
    assert "@media (max-width: 560px)" in css
    assert "grid-template-columns: minmax(0, 1fr)" in css
    assert "overflow-wrap: anywhere" in css
    assert "@media (prefers-reduced-motion: reduce)" in css
