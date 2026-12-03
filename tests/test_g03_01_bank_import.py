from datetime import timezone
from decimal import Decimal
import sys
import types
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.routers.bank_import import (
    _fingerprint,
    _parse_amount,
    _parse_date,
    _parse_type,
    _parse_mapped_amount,
    _read_csv,
    _read_pdf,
)
from main import app


def test_import_date_parser_supports_iso_and_common_bank_formats():
    iso = _parse_date("2026-11-19")
    slash = _parse_date("2026/11/19")
    compact = _parse_date("20261119")
    roc = _parse_date("115/11/19")
    assert iso.tzinfo is not None
    assert iso == slash == compact == roc
    assert iso.astimezone(timezone.utc).hour == 16


def test_import_amount_parser_handles_negative_and_parentheses():
    assert _parse_amount("1,234.5000") == (Decimal("1234.5000"), False)
    assert _parse_amount("-88.25") == (Decimal("88.25"), True)
    assert _parse_amount("(NT$ 50.00)") == (Decimal("50.00"), True)
    with pytest.raises(ValueError, match="大於 0"):
        _parse_amount("0")
    with pytest.raises(ValueError, match="小數 4 位"):
        _parse_amount("1.00001")


def test_import_type_parser_uses_bank_debit_credit_labels_or_amount_sign():
    assert _parse_type("", True) == "expense"
    assert _parse_type("", False) == "income"
    assert _parse_type("借方", False) == "expense"
    assert _parse_type("貸方", True) == "income"
    assert _parse_type("D", False) == "expense"
    assert _parse_type("C", True) == "income"
    with pytest.raises(ValueError, match="交易類型"):
        _parse_type("transfer", False)


def test_import_fingerprint_is_stable_and_account_scoped():
    from datetime import datetime
    from zoneinfo import ZoneInfo

    dt = datetime(2026, 11, 19, tzinfo=ZoneInfo("Asia/Taipei"))
    first = _fingerprint(1, dt, "expense", Decimal("100.00"), "TWD", "交通", "REF-1")
    same = _fingerprint(1, dt, "expense", Decimal("100.00"), "TWD", "其他說明", "REF-1")
    other_account = _fingerprint(2, dt, "expense", Decimal("100.00"), "TWD", "交通", "REF-1")
    assert first == same
    assert first != other_account


def test_import_csv_reader_supports_utf8_and_cp950_and_detects_duplicate_headers():
    headers, rows = _read_csv("日期,金額,摘要\n2026-11-19,-100,交通\n".encode("utf-8"))
    assert headers == ["日期", "金額", "摘要"]
    assert rows[0]["摘要"] == "交通"
    headers, rows = _read_csv("日期,金額,摘要\n2026/11/19,200,薪資\n".encode("cp950"))
    assert rows[0]["摘要"] == "薪資"
    with pytest.raises(Exception):
        _read_csv("日期,日期\n2026-11-19,2026-11-20\n".encode("utf-8"))


def test_bank_import_routes_are_registered():
    with TestClient(app) as client:
        schema = client.get("/openapi.json").json()
    assert "/imports/inspect" in schema["paths"]
    assert "/imports/batches" in schema["paths"]
    assert "/imports/batches/{batch_id}/confirm" in schema["paths"]
    assert "/imports/batches/{batch_id}/void" in schema["paths"]
    confirm_parameters = schema["paths"]["/imports/batches/{batch_id}/confirm"]["post"]["parameters"]
    create_transactions = next(
        item for item in confirm_parameters if item["name"] == "create_transactions"
    )
    assert create_transactions["required"] is False
    assert create_transactions["schema"]["default"] is False



def test_pdf_statement_reader_extracts_table_and_preserves_columns(monkeypatch):
    class FakePage:
        def extract_tables(self, table_settings=None):
            return [[
                ["交易日期", "交易摘要", "交易金額"],
                ["2026/11/19", "便利商店", "-100"],
                ["2026/11/20", "薪資", "30000"],
            ]]

    class FakePdf:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setitem(sys.modules, "pdfplumber", types.SimpleNamespace(open=lambda source: FakePdf()))
    headers, rows = _read_pdf(b"%PDF-1.4 test fixture")
    assert headers == ["交易日期", "交易摘要", "交易金額"]
    assert rows == [
        {"交易日期": "2026/11/19", "交易摘要": "便利商店", "交易金額": "-100"},
        {"交易日期": "2026/11/20", "交易摘要": "薪資", "交易金額": "30000"},
    ]


def test_pdf_statement_reader_accepts_pdf_header_after_leading_metadata(monkeypatch):
    opened = {}

    class FakePage:
        def extract_tables(self, table_settings=None):
            return [[
                ["交易日期", "交易摘要", "交易金額"],
                ["2026/11/19", "便利商店", "-100"],
            ]]

    class FakePdf:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_open(source):
        opened["raw"] = source.read()
        return FakePdf()

    monkeypatch.setitem(sys.modules, "pdfplumber", types.SimpleNamespace(open=fake_open))
    raw = b"\xef\xbb\xbf\n" + b"%PDF-1.4 test fixture"
    headers, rows = _read_pdf(raw)
    assert opened["raw"] == raw
    assert headers == ["交易日期", "交易摘要", "交易金額"]
    assert rows[0]["交易摘要"] == "便利商店"


def test_pdf_statement_reader_rejects_scanned_image_without_readable_table(monkeypatch):
    class FakePage:
        def extract_tables(self, table_settings=None):
            return []

    class FakePdf:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setitem(sys.modules, "pdfplumber", types.SimpleNamespace(open=lambda source: FakePdf()))
    with pytest.raises(HTTPException) as exc:
        _read_pdf(b"%PDF-1.4 scanned fixture")
    assert "掃描影像版暫不支援 OCR" in exc.value.detail


def test_pdf_statement_reader_rejects_non_pdf_content():
    with pytest.raises(HTTPException) as exc:
        _read_pdf(b"not a PDF")
    assert exc.value.status_code == 415


def test_bank_import_workspace_advertises_csv_and_pdf_upload():
    root = Path(__file__).resolve().parents[1]
    html = (root / "static" / "index.html").read_text(encoding="utf-8")
    script = (root / "static" / "app.js").read_text(encoding="utf-8")
    assert 'accept=".csv,text/csv,.pdf,application/pdf"' in html
    assert "可選取文字的 PDF" in html
    assert "已擷取 PDF 表格欄位" in script



def test_import_mapped_amount_supports_single_and_split_debit_credit_columns():
    assert _parse_mapped_amount(
        {"金額": "-125.00"},
        {"amount": "金額"},
    ) == (Decimal("125.00"), True)
    assert _parse_mapped_amount(
        {"支出": "350", "收入": ""},
        {"debit_amount": "支出", "credit_amount": "收入"},
    ) == (Decimal("350"), True)
    assert _parse_mapped_amount(
        {"支出": "—", "收入": "1200"},
        {"debit_amount": "支出", "credit_amount": "收入"},
    ) == (Decimal("1200"), False)
    with pytest.raises(ValueError, match="皆為空白或 0"):
        _parse_mapped_amount(
            {"支出": "0.00", "收入": "0"},
            {"debit_amount": "支出", "credit_amount": "收入"},
        )
    with pytest.raises(ValueError, match="同時出現支出與收入"):
        _parse_mapped_amount(
            {"支出": "350", "收入": "1200"},
            {"debit_amount": "支出", "credit_amount": "收入"},
        )
