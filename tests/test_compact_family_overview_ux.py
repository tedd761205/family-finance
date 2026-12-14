from fastapi.testclient import TestClient

from main import app


def test_family_creation_form_is_collapsible_but_keeps_the_existing_form_contract():
    with TestClient(app) as client:
        html = client.get("/").text
        javascript = client.get("/static/app.js").text
        css = client.get("/static/compact-family-overview.css").text

    assert 'id="create-family-details"' in html
    assert '<summary>＋ 建立另一個家庭</summary>' in html
    assert 'id="create-family-form"' in html
    assert 'id="family-name"' in html
    assert 'id="family-currency"' in html
    assert '$("create-family-details").open=families.length===0;' in javascript
    assert ".create-family-details > summary:focus-visible" in css
    assert '#app-view.workspace-mode.workspace-family-open #create-family-details' in css


def test_family_cards_expose_the_selected_family_state_accessibly():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text

    assert 'card.setAttribute("aria-pressed",String(selectedFamilyId===family.family_id));' in javascript
    assert 'node.setAttribute("aria-pressed","false");' in javascript
    assert 'card.setAttribute("aria-pressed","true");' in javascript


def test_mobile_family_overview_uses_compact_hero_and_horizontal_family_cards():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/compact-family-overview.css").text

    assert 'href="/static/compact-family-overview.css?v=20261214-01"' in html
    assert ".kawaii-dashboard-copy p" in css
    assert ".family-list" in css
    assert "overflow-x: auto" in css
    assert "scroll-snap-type: x proximity" in css
    assert "@media (max-width: 380px)" in css
