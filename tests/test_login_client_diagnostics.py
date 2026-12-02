import logging

from fastapi.testclient import TestClient

from main import app


def test_client_diagnostics_accepts_only_sanitized_ui_state(caplog):
    payload = {
        "event": "window-focus",
        "viewport_width": 950,
        "viewport_height": 940,
        "visibility": "visible",
        "has_focus": True,
        "auth_display": "grid",
        "app_display": "none",
        "active_element": "iframe#gsi_123",
        "login_tab_hit": "#login-tab@button#login-tab.tab.active",
        "google_hit": "#google-button@iframe#gsi_123",
        "iframe_summary": "iframe#gsi_123:320x44@566,588:zauto:pauto:accounts.google.com",
        "overlay_summary": "iframe#gsi_123:zauto:pauto:320x44",
        "last_interaction": "pointerdown:iframe#gsi_123",
        "last_focus_event": "window-focus",
        "login_trace": ["google-credential-received", "google-auth-success"],
        "error_types": ["window-error:TypeError"],
        # These deliberately sensitive-looking keys must be ignored.
        "email": "private@example.com",
        "access_token": "never-log-this-token",
        "family_name": "Private family",
        "input_values": {"password": "never-log-this-password"},
    }

    with TestClient(app) as client:
        with caplog.at_level(logging.WARNING, logger="family_finance.login_diagnostics"):
            response = client.post("/client-diagnostics", json=payload)

    assert response.status_code == 202
    assert response.json() == {"accepted": True}
    assert "LOGIN_CLIENT_DIAGNOSTIC" in caplog.text
    assert "window-focus" in caplog.text
    assert "private@example.com" not in caplog.text
    assert "never-log-this-token" not in caplog.text
    assert "never-log-this-password" not in caplog.text
    assert "Private family" not in caplog.text


def test_client_diagnostics_rejects_cross_origin_requests():
    with TestClient(app) as client:
        response = client.post(
            "/client-diagnostics",
            headers={"Origin": "https://untrusted.example"},
            json={"event": "page-start"},
        )

    assert response.status_code == 403


def test_login_diagnostic_page_auto_reports_without_requiring_copy_button():
    with TestClient(app) as client:
        response = client.get("/?interaction-check=1")

    assert response.status_code == 200
    assert 'fetch("/client-diagnostics"' in response.text
    assert 'credentials: "omit"' in response.text
    assert 'report("window-focus")' in response.text
    assert 'report("visibility")' in response.text
    assert 'report("heartbeat")' in response.text
    assert "不含帳號資料" in response.text
