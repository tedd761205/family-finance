from fastapi.testclient import TestClient

from main import app


def test_workspace_has_a_persistent_return_home_control():
    with TestClient(app) as client:
        html = client.get("/").text

    assert 'id="workspace-home-button"' in html
    assert 'aria-label="返回家庭總覽"' in html
    assert 'href="/static/navigation-ux.css?v=20261214-01"' in html


def test_return_home_hides_workspaces_and_restores_family_overview():
    with TestClient(app) as client:
        javascript = client.get("/static/app.js").text
        css = client.get("/static/navigation-ux.css").text

    assert 'addEventListener("click", returnToFamilyOverview)' in javascript
    assert 'document.querySelectorAll("#app-view > .panel[id$=\'-view\']")' in javascript
    assert "setCompactWorkspaceMode(false)" in javascript
    assert 'document.querySelector(".family-panel")?.scrollIntoView' in javascript
    assert ".workspace-home-button" in css
    assert "@media (max-width: 760px)" in css
