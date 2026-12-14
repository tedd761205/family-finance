from fastapi.testclient import TestClient

from main import app


def test_mobile_comfort_stylesheet_is_loaded_after_workspace_styles():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-comfort.css").text

    assert 'href="/static/mobile-comfort.css?v=20261214-01"' in html
    assert html.index('href="/static/mobile-comfort.css?v=20261214-01"') > html.index(
        'href="/static/navigation-ux.css?v=20261214-01"'
    )
    assert "workspace-family-actions button" in css
    assert "min-height: 42px" in css
    assert "workspace-shortcut" in css
    assert "min-height: 40px" in css
    assert "scroll-snap-type: x proximity" in css
    assert "scroll-margin-top: 120px" in css


def test_mobile_quick_switch_has_a_visible_swipe_hint():
    with TestClient(app) as client:
        html = client.get("/").text
        css = client.get("/static/mobile-comfort.css").text

    assert '快速切換 ↔' in html
    assert "workspace-shortcuts-label" in css
    assert "display: inline-flex" in css
    assert "scrollbar-width: thin" in css
