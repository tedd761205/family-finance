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
    _parse_account_import_type,
    _parse_mapped_amount,
    _classify_credit_card_entry,
    _suggest_column_mapping,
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


def test_import_type_inference_respects_credit_card_balance_convention():
    assert _parse_account_import_type("", False, "bank") == "income"
    assert _parse_account_import_type("", True, "bank") == "expense"
    assert _parse_account_import_type("", False, "credit_card") == "expense"
    assert _parse_account_import_type("", True, "credit_card") == "income"
    # Split debit/credit columns already encode expense/income and are not reversed.
    assert _parse_account_import_type("", True, "credit_card", single_amount_column=False) == "expense"
    assert _parse_account_import_type("", False, "credit_card", single_amount_column=False) == "income"
    # An explicitly mapped type from the statement takes precedence over inference.
    assert _parse_account_import_type("支出", True, "bank") == "expense"
    assert _parse_account_import_type("收入", False, "credit_card") == "income"


def test_credit_card_entry_classifier_distinguishes_payment_refund_and_other_credits():
    payment = _classify_credit_card_entry("ATM/網路繳款/本行帳戶繳款", "income")
    refund = _classify_credit_card_entry("ONLINE STORE 退款/退貨", "income")
    other = _classify_credit_card_entry("帳單折抵調整", "income")

    assert payment["kind"] == "payment"
    assert payment["label"] == "繳款／自動扣繳"
    assert payment["needs_review"] is False
    assert refund["kind"] == "refund"
    assert refund["label"] == "退款／退刷"
    assert refund["needs_review"] is False
    assert other["kind"] == "other_credit"
    assert other["needs_review"] is True
    assert "無法只靠摘要判斷" in other["hint"]


def test_credit_card_payment_keyword_requires_a_clear_payment_phrase():
    generic_merchant = _classify_credit_card_entry("PAYMENT GATEWAY COFFEE SHOP", "expense")
    payment_received = _classify_credit_card_entry("PAYMENT RECEIVED - THANK YOU", "income")
    automatic_payment = _classify_credit_card_entry("AUTOPAY", "income")

    assert generic_merchant["kind"] == "charge"
    assert payment_received["kind"] == "payment"
    assert automatic_payment["kind"] == "payment"


def test_credit_card_entry_classifier_identifies_fees_installments_and_cash_advance():
    fee = _classify_credit_card_entry("國外交易服務費", "expense")
    installment = _classify_credit_card_entry("家電分期第 03 期", "expense")
    advance = _classify_credit_card_entry("預借現金", "expense")

    assert fee["kind"] == "fee"
    assert fee["label"] == "手續費／年費／利息"
    assert installment["kind"] == "installment"
    assert installment["label"] == "分期款"
    assert advance["kind"] == "cash_advance"
    assert advance["label"] == "預借現金"


def test_credit_card_entry_classifier_flags_direction_conflicts_without_changing_direction():
    conflict = _classify_credit_card_entry("網路繳款", "expense")
    assert conflict["kind"] == "payment"
    assert conflict["needs_review"] is True
    assert "方向不一致" in conflict["hint"]
    assert conflict["label"] == "繳款／自動扣繳"


def test_credit_card_entry_classifier_keeps_unclassified_charges_broad_and_reviewable():
    charge = _classify_credit_card_entry("ABC STORE TAIPEI", "expense")
    unknown = _classify_credit_card_entry("外幣折抵", None)
    assert charge["kind"] == "charge"
    assert charge["label"] == "消費／費用（摘要未細分）"
    assert unknown["kind"] == "unknown"
    assert unknown["needs_review"] is True


def test_statement_column_suggestions_cover_common_taiwan_bank_headers():
    headers = ["交易時間", "商店名稱", "借方金額", "貸方金額", "交易序號", "交易幣別"]
    assert _suggest_column_mapping(headers) == {
        "date": "交易時間",
        "description": "商店名稱",
        "debit_amount": "借方金額",
        "credit_amount": "貸方金額",
        "currency_code": "交易幣別",
        "external_reference": "交易序號",
    }


def test_statement_column_suggestions_prefer_twd_over_foreign_currency_amount():
    headers = ["消費日", "交易明細", "外幣金額/幣別", "新台幣金額", "外幣折算日"]
    mapping = _suggest_column_mapping(headers)
    assert mapping["date"] == "消費日"
    assert mapping["description"] == "交易明細"
    assert mapping["amount"] == "新台幣金額"
    assert "外幣金額/幣別" not in mapping.values()
    assert "外幣折算日" not in mapping.values()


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
    batch_parameters = schema["paths"]["/imports/batches"]["post"]["parameters"]
    statement_kind = next(
        item for item in batch_parameters if item["name"] == "statement_kind"
    )
    assert statement_kind["required"] is False
    assert statement_kind["schema"]["default"] == "auto"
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


def test_pdf_statement_reader_rebuilds_dbs_statement_from_positioned_text(monkeypatch):
    words = []

    def add(text, x0, top, x1=None):
        words.append({
            "text": text,
            "x0": x0,
            "x1": x1 if x1 is not None else x0 + len(text) * 5,
            "top": top,
            "bottom": top + 8,
        })

    # Header row and two transaction lines from the selectable-text DBS layout.
    for text, x0 in [
        ("消費日", 47.7), ("入帳起息日", 93.1), ("消費明細（含消費地）", 208.0),
        ("外幣折算日", 367.8), ("幣別金額/幣別", 434.1), ("新台幣金額", 520.1),
    ]:
        add(text, x0, 29.6)
    for text, x0 in [
        ("2025/11/30", 36.6), ("2025/12/01", 91.0),
        ("ATM/網路繳款/本行帳戶繳款", 145.6), ("-305", 555.6),
    ]:
        add(text, x0, 44.1)
    for text, x0 in [
        ("2025/11/11", 36.6), ("2025/11/14", 91.0),
        ("源灃貿易有限公司", 145.6), ("/", 219.9), ("TW", 225.9),
        ("New", 242.2), ("Taipei", 263.8), ("Ci", 291.4), ("1,598", 552.2),
    ]:
        add(text, x0, 75.1)

    class FakePage:
        def extract_tables(self, table_settings=None):
            return []

        def extract_words(self, **kwargs):
            return words

    class FakePdf:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setitem(sys.modules, "pdfplumber", types.SimpleNamespace(open=lambda source: FakePdf()))
    headers, rows = _read_pdf(b"%PDF-1.4 test fixture")

    assert headers == [
        "消費日", "入帳起息日", "消費明細（含消費地）",
        "外幣折算日", "幣別金額/幣別", "新台幣金額",
    ]
    assert len(rows) == 2
    assert rows[0]["消費日"] == "2025/11/30"
    assert rows[0]["新台幣金額"] == "-305"
    assert rows[1]["消費明細（含消費地）"] == "源灃貿易有限公司 / TW New Taipei Ci"
    assert rows[1]["新台幣金額"] == "1,598"


def test_pdf_statement_reader_rebuilds_generic_english_statement_columns(monkeypatch):
    words = []

    def add(text, x0, top, x1=None):
        words.append({
            "text": text,
            "x0": x0,
            "x1": x1 if x1 is not None else x0 + len(text) * 5,
            "top": top,
            "bottom": top + 8,
        })

    # A bank layout with an English multi-word date heading and split amounts.
    for text, x0, x1 in [
        ("Transaction", 50, 96), ("Date", 98, 119),
        ("Description", 180, 255), ("Debit", 380, 405), ("Credit", 450, 480),
    ]:
        add(text, x0, 29, x1)
    for text, x0, x1 in [
        ("2026-11-30", 50, 100), ("Coffee Shop", 180, 230), ("125.00", 380, 415),
    ]:
        add(text, x0, 48, x1)
    for text, x0, x1 in [
        ("2026-12-01", 50, 100), ("Salary", 180, 220), ("35000.00", 450, 500),
    ]:
        add(text, x0, 60, x1)

    class FakePage:
        def extract_tables(self, table_settings=None):
            return []

        def extract_words(self, **kwargs):
            return words

    class FakePdf:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setitem(sys.modules, "pdfplumber", types.SimpleNamespace(open=lambda source: FakePdf()))
    headers, rows = _read_pdf(b"%PDF-1.4 test fixture")

    assert headers == ["Transaction Date", "Description", "Debit", "Credit"]
    assert len(rows) == 2
    assert rows[0]["Transaction Date"] == "2026-11-30"
    assert rows[0]["Description"] == "Coffee Shop"
    assert rows[0]["Debit"] == "125.00"
    assert rows[1]["Credit"] == "35000.00"
    assert _suggest_column_mapping(headers) == {
        "date": "Transaction Date",
        "description": "Description",
        "debit_amount": "Debit",
        "credit_amount": "Credit",
    }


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
    assert "文字型 PDF" in html
    assert "完整辨識" in script
    assert "importSourceTotalRows=Number(data.total_rows??importSourceSamples.length)" in script
    assert "僅展示前 " in script
    assert "建立匯入預覽" in script



def test_bank_import_mapping_sample_uses_readable_mobile_friendly_cards():
    root = Path(__file__).resolve().parents[1]
    script = (root / "static" / "app.js").read_text(encoding="utf-8")
    stylesheet = (root / "static" / "styles.css").read_text(encoding="utf-8")
    assert 'sampleList.className="import-sample-list"' in script
    assert 'card.className="import-sample-card"' in script
    assert 'fields.className="import-sample-fields"' in script
    assert "JSON.stringify(importSourceSamples.slice(0,3)" not in script
    assert ".import-sample-card" in stylesheet
    assert ".import-sample-fields{grid-template-columns:minmax(0,1fr)}" in stylesheet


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
