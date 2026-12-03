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



def test_opt_in_login_diagnostics_include_independent_worker_liveness():
    root = Path(__file__).resolve().parents[1]
    html = (root / "static" / "index.html").read_text(encoding="utf-8")
    worker = (root / "static" / "login-diagnostic-worker.js").read_text(encoding="utf-8")
    main = (root / "main.py").read_text(encoding="utf-8")

    assert 'new Worker("/static/login-diagnostic-worker.js?v=20261203-01")' in html
    assert 'execution_mode: "main"' in html
    assert 'event: "worker-heartbeat"' in worker
    assert '"page_id": safe_text(payload.get("page_id"), 64)' in main
    assert '"execution_mode": safe_text(payload.get("execution_mode"), 16)' in main
    assert '"active_loads": safe_text(payload.get("active_loads"), 200)' in main



def test_workspace_mode_observer_is_coalesced_and_has_runaway_guard():
    app_js = (Path(__file__).resolve().parents[1] / "static" / "app.js").read_text(encoding="utf-8")

    assert "scheduledSync=window.requestAnimationFrame" in app_js
    assert "workspace-observer-loop-guard" in app_js
    assert "observerWindowCount>120" in app_js
    assert 'appView.classList.contains("workspace-mode")!==compact' in app_js
