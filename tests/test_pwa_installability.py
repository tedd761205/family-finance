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
        page = client.get("/").text
        runtime = client.get("/static/pwa.js?v=20261215-01").text

    assert '/static/pwa.js?v=20261215-01' in page
    assert 'navigator.serviceWorker.register("/service-worker.js", { scope: "/" })' in runtime
    assert "目前離線" in runtime
    assert "登入、查帳、儲存及附件功能都需要網路" in runtime
    assert "fetch(" not in runtime
