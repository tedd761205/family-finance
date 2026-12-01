import importlib
import json

from fastapi.testclient import TestClient

from app.dependencies.auth import get_current_user
from main import app


def test_invoice_merchant_lookup_prefers_finance_ministry_branch_name_and_caches(monkeypatch):
    einvoice_module = importlib.import_module("app.routers.einvoice")
    monkeypatch.setattr(einvoice_module, "_merchant_name_cache", {})
    monkeypatch.setattr(einvoice_module, "_merchant_address_cache", {})

    calls = []

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, traceback):
            return False

        def read(self, size=-1):
            payload = {
                "data": {
                    "公司名稱": "好市多股份有限公司",
                    "財政部": {
                        "營業人名稱": "好市多股份有限公司北投分公司",
                        "營業地址": "台北市北投區立德路117號",
                        "總機構統一編號": "96972798",
                    },
                }
            }
            return json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def fake_urlopen(request, timeout):
        calls.append((request.full_url, timeout))
        assert request.full_url == "https://company.g0v.ronny.tw/api/show/24794037"
        assert timeout == einvoice_module.MERCHANT_LOOKUP_TIMEOUT_SECONDS
        return FakeResponse()

    monkeypatch.setattr(einvoice_module.request, "urlopen", fake_urlopen)
    previous_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: object()
    try:
        with TestClient(app) as client:
            first = client.get("/einvoices/merchant-lookup?tax_id=24794037")
            second = client.get("/einvoices/merchant-lookup?tax_id=24794037")
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)

    expected = {
        "found": True,
        "tax_id": "24794037",
        "merchant": "好市多股份有限公司北投分公司",
        "merchant_address": "台北市北投區立德路117號",
        "source": "public_registry_g0v",
    }
    assert first.status_code == 200
    assert first.json() == expected
    assert second.status_code == 200
    assert second.json() == expected
    assert len(calls) == 1


def test_invoice_merchant_lookup_falls_back_without_blocking_when_registry_is_unavailable(monkeypatch):
    einvoice_module = importlib.import_module("app.routers.einvoice")
    monkeypatch.setattr(einvoice_module, "_merchant_name_cache", {})
    monkeypatch.setattr(einvoice_module, "_merchant_address_cache", {})

    def failed_urlopen(_request, timeout):
        raise OSError("upstream unavailable")

    monkeypatch.setattr(einvoice_module.request, "urlopen", failed_urlopen)
    previous_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: object()
    try:
        with TestClient(app) as client:
            response = client.get("/einvoices/merchant-lookup?tax_id=24794037")
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)

    assert response.status_code == 200
    assert response.json() == {
        "found": False,
        "tax_id": "24794037",
        "merchant": None,
        "merchant_address": None,
        "source": None,
    }


def test_invoice_merchant_lookup_rejects_invalid_tax_id_before_upstream_call(monkeypatch):
    einvoice_module = importlib.import_module("app.routers.einvoice")
    calls = []

    def fake_urlopen(*args, **kwargs):
        calls.append((args, kwargs))
        raise AssertionError("invalid tax ID must not call the public registry")

    monkeypatch.setattr(einvoice_module.request, "urlopen", fake_urlopen)
    previous_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: object()
    try:
        with TestClient(app) as client:
            response = client.get("/einvoices/merchant-lookup?tax_id=123")
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)

    assert response.status_code == 422
    assert calls == []


def test_invoice_qr_review_looks_up_merchant_name_by_seller_tax_id_without_photo_ocr():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    assert "lookupMerchantNameFromTaxId" in script
    assert '"/einvoices/merchant-lookup?tax_id="' in script
    assert "void lookupMerchantNameFromTaxId(parsed.sellerTaxId)" in script
    assert 'registry: "來源：公開營業登記資料（g0v 彙整）"' in script
    assert "Never replace a name that the user typed while the lookup was in flight." in script
    assert "fetch(" not in script
