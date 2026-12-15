from fastapi.testclient import TestClient

from main import app


def test_pwa_manifest_is_linked_and_has_required_install_icons():
    with TestClient(app) as client:
        page = client.get("/")
        manifest_response = client.get("/static/manifest.webmanifest")

    assert page.status_code == 200
    assert 'rel="manifest" href="/static/manifest.webmanifest"' in page.text
    assert 'rel="apple-touch-icon"' in page.text
    assert 'id="pwa-install-button"' in page.text

    assert manifest_response.status_code == 200
    manifest = manifest_response.json()
    assert manifest["name"] == "家庭記帳系統"
    assert manifest["start_url"] == "/"
    assert manifest["scope"] == "/"
    assert manifest["display"] == "standalone"
    assert {icon["sizes"] for icon in manifest["icons"]} >= {"192x192", "512x512"}

    for icon in manifest["icons"]:
        response = client.get(icon["src"])
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("image/png")


def test_root_scoped_service_worker_is_served_with_required_permission():
    with TestClient(app) as client:
        response = client.get("/service-worker.js")

    assert response.status_code == 200
    assert response.headers["service-worker-allowed"] == "/"
    assert response.headers["cache-control"] == "no-cache"
    assert "family-finance-pwa-shell-v1" in response.text
    assert 'url.pathname === "/"' in response.text
    assert 'url.pathname.startsWith("/static/")' in response.text
    assert 'request.method !== "GET"' in response.text


def test_service_worker_cache_is_limited_to_public_shell_and_static_assets():
    with TestClient(app) as client:
        worker = client.get("/service-worker.js").text

    assert 'credentials: "omit"' in worker
    assert "storePublicShell" in worker
    assert "fetchPublicStaticAsset" in worker
    assert "Explicit allowlist" in worker
    assert "/api" in worker
    assert "/auth" in worker
    assert "uploads" in worker
    assert "no-store|private" in worker


def test_pwa_runtime_registers_worker_and_shows_offline_warning_without_data_sync():
    with TestClient(app) as client:
        page = client.get("/")
        runtime = client.get("/static/pwa.js?v=20261215-03")

    assert 'name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"' in page.text
    assert 'rel="stylesheet" href="/static/pwa-install.css?v=20261215-03"' in page.text
    assert 'id="pwa-install-guide"' in page.text
    assert 'id="pwa-install-guide-close"' in page.text
    assert '/static/pwa.js?v=20261215-03' in page.text
    assert runtime.status_code == 200
    assert 'navigator.serviceWorker.register("/service-worker.js", { scope: "/" })' in runtime.text
    assert "目前離線" in runtime.text
    assert "登入、查帳、儲存及附件功能都需要網路" in runtime.text
    assert "fetch(" not in runtime.text


def test_pwa_install_guidance_covers_ios_android_and_standalone_mode():
    with TestClient(app) as client:
        runtime = client.get("/static/pwa.js?v=20261215-03").text
        stylesheet = client.get("/static/pwa-install.css?v=20261215-03").text

    assert "navigator.standalone === true" in runtime
    assert "display-mode: standalone" in runtime
    assert "加入主畫面" in runtime
    assert "Safari" in runtime
    assert "Chrome" in runtime
    assert "appinstalled" in runtime
    assert "replaceChildren()" in runtime
    assert "安裝後會以獨立視窗開啟" not in runtime
    assert "@media (display-mode: standalone)" in stylesheet
    assert "env(safe-area-inset-top" in stylesheet
    assert "@media (max-width: 760px)" in stylesheet
    assert "min-height: 42px" in stylesheet


def test_pwa_update_notice_waits_for_user_and_does_not_force_reload():
    with TestClient(app) as client:
        page = client.get("/")
        runtime = client.get("/static/pwa.js?v=20261215-03")
        stylesheet = client.get("/static/pwa-install.css?v=20261215-03")

    assert 'href="/static/pwa-install.css?v=20261215-03"' in page.text
    assert '/static/pwa.js?v=20261215-03' in page.text
    assert runtime.status_code == 200
    assert 'addEventListener("controllerchange"' in runtime.text
    assert "hadActiveController" in runtime.text
    assert "家庭記帳已更新" in runtime.text
    assert "系統不會自動中斷目前畫面" in runtime.text
    assert 'refreshButton.addEventListener("click", () => window.location.reload())' in runtime.text
    assert 'dismissButton.addEventListener("click", () => notice.remove())' in runtime.text
    assert stylesheet.status_code == 200
    assert ".pwa-update-notice" in stylesheet.text
    assert ".pwa-update-refresh:focus-visible" in stylesheet.text
