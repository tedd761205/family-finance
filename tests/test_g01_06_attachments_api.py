from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image


@pytest.fixture(scope="session", autouse=True)
def ensure_attachment_schema():
    from app.database import Base, engine
    from app import models  # noqa: F401
    Base.metadata.create_all(bind=engine)


@pytest.fixture
def attachment_client(monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session
    from main import app
    from app.database import engine, get_db
    from app.services import attachment_storage

    monkeypatch.setenv("JWT_SECRET_KEY", "g01-06-attachment-test-secret-key-32-bytes")
    stored = {}

    def fake_upload(key, content, content_type, sha256):
        stored[key] = (content, content_type, sha256)

    def fake_download(key):
        return stored[key][0]

    def fake_delete(key):
        stored.pop(key, None)

    monkeypatch.setattr(attachment_storage, "upload_object", fake_upload)
    monkeypatch.setattr(attachment_storage, "download_object", fake_download)
    monkeypatch.setattr(attachment_storage, "delete_object", fake_delete)

    def override_get_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client, stored
    finally:
        app.dependency_overrides.pop(get_db, None)


def _seed_permissions():
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.permission import Permission
    from app.permission_catalog import PERMISSION_CATALOG

    with Session(engine) as db:
        existing = {item.code for item in db.query(Permission).all()}
        for item in PERMISSION_CATALOG:
            if item["code"] not in existing:
                db.add(Permission(**item))
        db.commit()


def _setup_family(client, suffix):
    _seed_permissions()
    email = f"g0106-{suffix}@example.com"
    password = "G01-06-attachment-test-password-123!"
    registered = client.post("/auth/register", json={
        "email": email, "password": password, "display_name": "G-01-06 附件測試",
    })
    assert registered.status_code == 201, registered.text
    login = client.post("/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    family = client.post("/families", headers=headers, json={
        "name": f"G-01-06 附件測試家庭 {suffix}", "currency": "TWD",
    })
    assert family.status_code == 201, family.text
    family_id = family.json()["family_id"]

    bill = client.post(f"/bills?family_id={family_id}", headers=headers, json={
        "bill_number": f"ATT-{suffix[:8]}", "title": "測試水電帳單",
        "bill_date": "2026-11-01", "due_date": "2026-11-30",
        "original_amount": "800.0000", "tax_amount": "0",
        "discount_amount": "0", "currency_code": "TWD",
    })
    assert bill.status_code == 201, bill.text
    return headers, family_id, bill.json()["id"]


def _png_bytes(color=(30, 90, 150, 255)):
    image = Image.new("RGBA", (24, 16), color)
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def _pdf_bytes():
    # Minimal PDF-like document for upload/content-type handling tests.
    return (
        b"%PDF-1.4\n"
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
        b"2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n"
        b"trailer\n<< /Root 1 0 R /Size 3 >>\n"
        b"startxref\n0\n%%EOF\n"
    )


def test_upload_and_download_pdf_attachment(attachment_client):
    client, stored = attachment_client
    headers, family_id, bill_id = _setup_family(client, uuid4().hex)
    pdf = _pdf_bytes()

    uploaded = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("電費帳單.pdf", pdf, "application/pdf")},
    )
    assert uploaded.status_code == 201, uploaded.text
    item = uploaded.json()
    assert item["content_type"] == "application/pdf"
    assert item["file_size"] == len(pdf)
    assert len(stored) == 1
    object_key, saved = next(iter(stored.items()))
    assert object_key.endswith(".pdf")
    assert saved[0] == pdf
    assert saved[1] == "application/pdf"

    downloaded = client.get(
        f"/attachments/{item['id']}/content?family_id={family_id}",
        headers=headers,
    )
    assert downloaded.status_code == 200
    assert downloaded.headers["content-type"] == "application/pdf"
    assert downloaded.headers["content-disposition"].startswith("attachment;")
    assert downloaded.headers["x-content-type-options"] == "nosniff"
    assert downloaded.content == pdf


def test_upload_list_download_and_void_attachment(attachment_client):
    from sqlalchemy import select, func
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.attachment import Attachment
    from app.models.audit_log import AuditLog

    client, stored = attachment_client
    headers, family_id, bill_id = _setup_family(client, uuid4().hex)
    image = _png_bytes()

    uploaded = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("../../帳單照片.png", image, "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    item = uploaded.json()
    assert item["bill_id"] == bill_id
    assert item["transaction_id"] is None
    assert item["content_type"] == "image/png"
    assert item["file_size"] > 0
    assert "/" not in item["original_filename"]
    assert len(item["sha256"]) == 64
    assert len(stored) == 1

    listed = client.get(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    downloaded = client.get(
        f"/attachments/{item['id']}/content?family_id={family_id}",
        headers=headers,
    )
    assert downloaded.status_code == 200
    assert downloaded.headers["content-type"] == "image/png"
    assert downloaded.headers["x-content-type-options"] == "nosniff"
    assert downloaded.content == stored[next(iter(stored))][0]

    with Session(engine) as db:
        audit_downloads = db.scalar(select(func.count(AuditLog.id)).where(
            AuditLog.family_id == family_id,
            AuditLog.entity_type == "attachment",
            AuditLog.action == "download",
        ))
        assert audit_downloads == 1

    # 即使父帳單已作廢，附件仍可由授權人員作廢；原始物件仍保留。
    bill_void = client.delete(
        f"/bills/{bill_id}?family_id={family_id}",
        headers=headers,
    )
    assert bill_void.status_code == 200, bill_void.text

    voided = client.delete(
        f"/attachments/{item['id']}?family_id={family_id}&reason=duplicate",
        headers=headers,
    )
    assert voided.status_code == 200, voided.text
    assert voided.json()["attachment"]["is_voided"] is True
    assert len(stored) == 1  # 作廢只保留檔案，不刪除財務證據

    hidden = client.get(
        f"/attachments/{item['id']}/content?family_id={family_id}",
        headers=headers,
    )
    assert hidden.status_code == 404

    with Session(engine) as db:
        saved = db.get(Attachment, item["id"])
        assert saved is not None and saved.is_voided
        void_logs = db.scalar(select(func.count(AuditLog.id)).where(
            AuditLog.family_id == family_id,
            AuditLog.entity_type == "attachment",
            AuditLog.action == "void",
        ))
        assert void_logs == 1


def test_rejects_fake_image_and_oversized_upload(attachment_client):
    client, stored = attachment_client
    headers, family_id, bill_id = _setup_family(client, uuid4().hex)

    fake = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("fake.jpg", b"this is not an image", "image/jpeg")},
    )
    assert fake.status_code == 422
    assert stored == {}

    truncated_pdf = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("truncated.pdf", b"%PDF-1.7\nno-eof", "application/pdf")},
    )
    assert truncated_pdf.status_code == 422
    assert stored == {}

    too_large = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("large.png", b"x" * (10 * 1024 * 1024 + 1), "image/png")},
    )
    assert too_large.status_code == 413
    assert stored == {}


def test_rejects_cross_family_bill_and_requires_one_parent(attachment_client):
    client, stored = attachment_client
    headers_a, family_a, bill_a = _setup_family(client, f"{uuid4().hex}-a")
    _, family_b, bill_b = _setup_family(client, f"{uuid4().hex}-b")
    image = _png_bytes()

    cross_family = client.post(
        f"/attachments?family_id={family_a}&bill_id={bill_b}",
        headers=headers_a,
        files={"file": ("receipt.png", image, "image/png")},
    )
    assert cross_family.status_code == 404
    assert stored == {}

    missing_parent = client.post(
        f"/attachments?family_id={family_a}",
        headers=headers_a,
        files={"file": ("receipt.png", image, "image/png")},
    )
    assert missing_parent.status_code == 422
    assert stored == {}

    both_parents = client.post(
        f"/attachments?family_id={family_a}&bill_id={bill_a}&transaction_id=1",
        headers=headers_a,
        files={"file": ("receipt.png", image, "image/png")},
    )
    assert both_parents.status_code == 422
    assert stored == {}



def test_ocr_task_lifecycle_requires_human_confirmation(attachment_client, monkeypatch):
    from sqlalchemy import select, func
    from sqlalchemy.orm import Session
    from app.database import engine
    from app.models.bill import Bill
    from app.models.ocr_task import OcrTask
    from app.services import ocr_tasks

    client, stored = attachment_client
    headers, family_id, bill_id = _setup_family(client, uuid4().hex)
    uploaded = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("utility.png", _png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    attachment_id = uploaded.json()["id"]

    created = client.post(
        f"/ocr/tasks?family_id={family_id}&attachment_id={attachment_id}",
        headers=headers,
    )
    assert created.status_code == 201, created.text
    task = created.json()["task"]
    assert task["status"] == "queued"
    assert task["attempts"] == 0

    monkeypatch.setattr(ocr_tasks, "recognize_image", lambda content, content_type: {
        "text": "台灣電力公司\n帳單編號：ABCD1234\n應繳金額：1,280\n2026年11月18日",
        "suggested_fields": {
            "bill_number_candidate": "ABCD1234",
            "amount_candidate": "1280",
            "date_candidate": "2026-11-18",
        },
    })
    processed = client.post(
        f"/ocr/tasks/{task['id']}/process?family_id={family_id}",
        headers=headers,
    )
    assert processed.status_code == 200, processed.text
    result = processed.json()["task"]
    assert result["status"] == "succeeded"
    assert result["attempts"] == 1
    assert result["suggested_fields"]["amount_candidate"] == "1280"

    # OCR suggestions are not silently converted into a bill or financial transaction.
    with Session(engine) as db:
        assert db.scalar(select(func.count(Bill.id)).where(Bill.family_id == family_id)) == 1

    confirmed = client.post(
        f"/ocr/tasks/{task['id']}/confirm?family_id={family_id}",
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["task"]["status"] == "confirmed"
    assert confirmed.json()["task"]["confirmed_by"] is not None

    repeated = client.post(
        f"/ocr/tasks/{task['id']}/process?family_id={family_id}",
        headers=headers,
    )
    assert repeated.status_code == 409


def test_ocr_provider_missing_key_fails_closed(attachment_client, monkeypatch):
    client, stored = attachment_client
    headers, family_id, bill_id = _setup_family(client, uuid4().hex)
    uploaded = client.post(
        f"/attachments?family_id={family_id}&bill_id={bill_id}",
        headers=headers,
        files={"file": ("utility.png", _png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    task = client.post(
        f"/ocr/tasks?family_id={family_id}&attachment_id={uploaded.json()['id']}",
        headers=headers,
    )
    assert task.status_code == 201, task.text

    from app.services import ocr_provider
    monkeypatch.delenv("GOOGLE_CLOUD_VISION_API_KEY", raising=False)
    monkeypatch.setattr(ocr_provider, "recognize_image", ocr_provider.recognize_image)
    failed = client.post(
        f"/ocr/tasks/{task.json()['task']['id']}/process?family_id={family_id}",
        headers=headers,
    )
    assert failed.status_code == 200, failed.text
    assert failed.json()["task"]["status"] == "failed"
    assert failed.json()["task"]["error_code"] == "OcrProviderNotConfigured"
    assert failed.json()["task"]["attempts"] == 1

    retry = client.post(
        f"/ocr/tasks/{task.json()['task']['id']}/retry?family_id={family_id}",
        headers=headers,
    )
    assert retry.status_code == 200, retry.text
    assert retry.json()["task"]["status"] == "queued"
    retried = client.post(
        f"/ocr/tasks/{task.json()['task']['id']}/process?family_id={family_id}",
        headers=headers,
    )
    assert retried.status_code == 200, retried.text
    assert retried.json()["task"]["status"] == "failed"
    assert retried.json()["task"]["attempts"] == 2



def test_ocr_suggestions_support_taiwan_roc_dates_and_amount_labels():
    from app.services.ocr_provider import _suggest_fields

    result = _suggest_fields("繳費通知\n民國115年11月18日\n應繳金額：1,280\n帳單編號：ABCD1234")
    assert result["date_candidate"] == "2026-11-18"
    assert result["amount_candidate"] == "1280"
    assert result["bill_number_candidate"] == "ABCD1234"
