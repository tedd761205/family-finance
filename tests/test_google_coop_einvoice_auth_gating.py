from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_home_sets_google_popup_compatible_coop_policy():
    source = (ROOT / "main.py").read_text(encoding="utf-8")

    assert '"Cross-Origin-Opener-Policy": "same-origin-allow-popups"' in source


def test_invoice_availability_is_only_checked_after_family_permissions_ready():
    source = (ROOT / "static" / "invoice-csv-import.js").read_text(encoding="utf-8")

    assert 'window.addEventListener("family-finance:permissions-updated"' in source
    assert "await refreshPersistenceAvailability();" in source
    assert "    refreshPersistenceAvailability();" not in source


def test_invoice_script_cache_version_is_bumped():
    source = (ROOT / "static" / "index.html").read_text(encoding="utf-8")

    assert "/static/invoice-csv-import.js?v=20261203-8" in source
