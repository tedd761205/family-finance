from fastapi.testclient import TestClient

from main import app


def test_primary_navigation_prioritizes_accounts_and_keeps_frequent_tasks_visible():
    with TestClient(app) as client:
        html = client.get("/").text

    assert 'href="/static/mobile-primary-navigation.css?v=20261214-01"' in html
    assert 'data-nav-key="overview" data-nav-action="overview"' in html
    assert 'data-nav-key="entry" data-nav-target="open-transactions" data-permissions="transactions.view"' in html
    assert 'data-nav-key="accounts" data-nav-target="open-accounts" data-permissions="accounts.view"' in html
    assert 'data-nav-key="bills" data-nav-target="open-bills" data-permissions="bills.view"' in html
    assert 'data-nav-key="reconcile" data-nav-target="open-bank-reconciliation" data-permissions="reconciliation.view"' in html
    assert 'data-nav-key="more" data-nav-action="more"' in html


def test_invoice_and_bank_import_remain_available_in_more_tools():
    with TestClient(app) as client:
        html = client.get("/").text

    assert 'id="open-einvoice-csv"' in html
    assert 'id="open-bank-imports"' in html
    assert 'class="quick-card quick-card-button hidden" id="open-einvoice-csv" type="button" data-permissions="imports.view"' in html
    assert 'id="open-bank-imports" type="button" data-permissions="imports.view"' in html
    assert 'data-target="open-bank-imports" data-permissions="imports.view"' in html
    assert html.count('id="open-einvoice-csv"') == 1
    assert 'data-nav-key="invoice"' not in html.split('<nav class="app-navigation hidden" id="app-navigation"', 1)[1].split("</nav>", 1)[0]
