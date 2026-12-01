import inspect

from fastapi.testclient import TestClient

from app.routers.transaction import get_transactions
from main import app


def test_transaction_search_and_pagination_controls_are_served():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/app.js")
        stylesheet = client.get("/static/transaction-list.css")

    assert page.status_code == 200
    assert script.status_code == 200
    assert stylesheet.status_code == 200
    assert 'id="transaction-search"' in page.text
    assert 'id="transaction-search-submit"' in page.text
    assert 'id="transaction-search-clear"' in page.text
    assert 'data-transaction-range="current-month"' in page.text
    assert 'data-transaction-range="previous-month"' in page.text
    assert 'data-transaction-range="last-30-days"' in page.text
    assert 'id="load-more-transactions"' in page.text
    assert '/static/transaction-list.css?v=20261201-1' in page.text
    assert '/static/app.js?v=20261201-3' in page.text
    assert "TRANSACTION_PAGE_SIZE = 50" in script.text
    assert 'params.set("search",search)' in script.text
    assert "function applyTransactionQuickRange(range)" in script.text
    assert 'addEventListener("click",loadMoreTransactions)' in script.text
    assert ".transaction-searchbar" in stylesheet.text
    assert "@media (max-width: 600px)" in stylesheet.text


def test_transaction_api_exposes_a_bounded_keyword_search_parameter():
    with TestClient(app) as client:
        schema = client.get("/openapi.json").json()

    parameters = schema["paths"]["/transactions"]["get"]["parameters"]
    search_parameter = next(item for item in parameters if item["name"] == "search")
    assert search_parameter["in"] == "query"
    assert search_parameter["required"] is False
    assert search_parameter["schema"]["maxLength"] == 100

    source = inspect.getsource(get_transactions)
    assert "Transaction.description.ilike(search_pattern)" in source
    assert "Transaction.external_reference.ilike(search_pattern)" in source
    assert "Transaction.note.ilike(search_pattern)" in source
    assert "Account.name.ilike(search_pattern)" in source
    assert "Category.name.ilike(search_pattern)" in source
