from pathlib import Path


def test_opt_in_login_diagnostics_avoid_whole_document_scans():
    html = (Path(__file__).resolve().parents[1] / "static" / "index.html").read_text(encoding="utf-8")

    assert 'get("interaction-check") !== "1"' in html
    assert 'const knownLayerIds = ["app-navigation", "more-tools-panel", "workspace-family-bar", "android-browser-help"];' in html
    assert 'document.querySelectorAll("body *")' not in html
    assert "const maxReports = 24;" in html
    assert 'page_id: pageId' in html
    assert 'document.addEventListener("pointerdown"' in html
    assert 'document.addEventListener("click"' in html
    assert 'center_hit: centerHit()' in html
    assert 'active_loads:' in html
