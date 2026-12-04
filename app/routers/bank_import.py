import csv
import hashlib
import io
import json
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import require_permission, require_data_scope
from app.models.account import Account
from app.models.bank_import import BankImportBatch, BankImportRow
from app.models.transaction import Transaction
from app.models.user import User
from app.services.audit_log import add_audit_log

router = APIRouter(prefix="/imports", tags=["Bank statement imports"])
TAIPEI = ZoneInfo("Asia/Taipei")
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_ROWS = 5000
ALLOWED_MAPPING_KEYS = {"date", "amount", "debit_amount", "credit_amount", "description", "type", "currency_code", "external_reference"}


def _authorize(db: Session, user: User, family_id: int, permission: str, resource: str = "imports") -> str:
    try:
        _, roles = require_permission(db, user.id, family_id, permission)
        return require_data_scope(db, roles, family_id, resource)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


def _decode_csv(raw: bytes) -> str:
    if not raw:
        raise HTTPException(status_code=422, detail="CSV 檔案不可為空")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="CSV 檔案不可超過 10 MB")
    for encoding in ("utf-8-sig", "cp950"):
        try:
            text = raw.decode(encoding)
            if "\x00" in text:
                raise ValueError("NUL byte")
            return text
        except (UnicodeDecodeError, ValueError):
            continue
    raise HTTPException(status_code=415, detail="無法辨識 CSV 編碼，請轉存為 UTF-8 或 Big5/CP950")


def _read_csv(raw: bytes):
    text = _decode_csv(raw)
    sample = text[:8192]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(io.StringIO(text, newline=""), dialect=dialect)
    headers = [str(x).strip() if x is not None else "" for x in (reader.fieldnames or [])]
    if not headers or any(not x for x in headers) or len(set(headers)) != len(headers):
        raise HTTPException(status_code=422, detail="CSV 標題列不可空白或重複")
    rows = []
    for row in reader:
        if len(rows) >= MAX_ROWS:
            raise HTTPException(status_code=413, detail=f"單一檔案最多匯入 {MAX_ROWS} 筆資料")
        rows.append({str(k).strip(): (v or "").strip() for k, v in row.items() if k is not None})
    if not rows:
        raise HTTPException(status_code=422, detail="CSV 沒有可匯入的資料列")
    return headers, rows


def _clean_pdf_cell(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("\xa0", " ")).strip()[:500]


def _normalize_statement_header(value: str) -> str:
    return re.sub(r"[\s_\-:：/／()（）\[\]【】{}]+", "", (value or "").casefold())


def _classify_statement_header(value: str) -> str | None:
    text = _normalize_statement_header(value)
    if not text:
        return None
    if re.search(r"支出金額|借方金額|提款金額|扣款金額|debitamount|debits?|withdrawalamount|withdrawals?|outflow", text):
        return "debit_amount"
    if re.search(r"收入金額|貸方金額|存入金額|creditamount|credits?|depositamount|deposits?|inflow", text):
        return "credit_amount"
    if re.search(r"消費日|消費日期|交易日期|交易日|刷卡日|刷卡日期|入帳起息日|入帳日期|入帳日|記帳日期|起息日|交易時間|transactiondate|postingdate|valuedate|transactiontime|date", text):
        return "date"
    if re.search(r"新台幣金額|新臺幣金額|台幣金額|本幣金額|交易金額|消費金額|入帳金額|amount|金額", text):
        if re.search(r"外幣|幣別|匯率|利率|額度|應繳|最低", text) and not re.search(r"新台幣|新臺幣|台幣|本幣|交易金額|消費金額|入帳金額", text):
            return None
        return "amount"
    if re.search(r"消費明細|交易明細|交易摘要|交易說明|消費內容|交易內容|商店名稱|特店名稱|商戶名稱|交易對象|摘要|說明|description|merchant|payee|memo|narrative|particulars|remarks|details", text):
        return "description"
    if re.search(r"收支別|交易類型|交易類別|借貸別|debitcredit|transactiontype|type", text):
        return "type"
    if re.fullmatch(r"幣別|交易幣別|currency|currencycode|currencytype", text):
        return "currency_code"
    if re.search(r"交易序號|交易編號|交易代碼|授權碼|參考編號|reference|transactionid|transid|trace", text):
        return "external_reference"
    return None


def _group_pdf_words_into_lines(words: list[dict]) -> list[dict]:
    lines = []
    for word in sorted(words, key=lambda item: (float(item.get("top", 0)), float(item.get("x0", 0)))):
        top = float(word.get("top", 0))
        if lines and abs(top - lines[-1]["top"]) <= 2.5:
            line = lines[-1]
            line["words"].append(word)
            line["top"] = sum(float(item.get("top", 0)) for item in line["words"]) / len(line["words"])
        else:
            lines.append({"top": top, "words": [word]})
    return lines


def _find_positioned_statement_layout(page):
    """Detect a selectable-text statement header and calculate its visual columns."""
    extract_words = getattr(page, "extract_words", None)
    if not callable(extract_words):
        return None
    try:
        words = extract_words(
            x_tolerance=1,
            y_tolerance=3,
            keep_blank_chars=False,
            use_text_flow=False,
        ) or []
    except Exception:
        return None
    lines = _group_pdf_words_into_lines(words)

    for line in lines:
        ordered = sorted(line["words"], key=lambda item: float(item.get("x0", 0)))
        groups = []
        for word in ordered:
            x0 = float(word.get("x0", 0))
            x1 = float(word.get("x1", x0))
            if groups and x0 - groups[-1]["x1"] <= 10:
                groups[-1]["words"].append(word)
                groups[-1]["x1"] = max(groups[-1]["x1"], x1)
            else:
                groups.append({"x0": x0, "x1": x1, "words": [word]})

        columns = []
        for group in groups:
            label = " ".join(str(item.get("text", "")).strip() for item in group["words"]).strip()
            if not label:
                continue
            kind = _classify_statement_header(label)
            # Preserve every visible column, including supplementary values such
            # as foreign-currency amount or conversion date that should not be
            # chosen as the primary transaction amount.
            columns.append({
                "header": label,
                "kind": kind,
                "x0": group["x0"],
                "x1": group["x1"],
            })

        kinds = {column["kind"] for column in columns}
        has_amount = bool(kinds.intersection({"amount", "debit_amount", "credit_amount"}))
        if "date" not in kinds or "description" not in kinds or not has_amount:
            continue

        headers = []
        used = {}
        for column in columns:
            base = column["header"] or f"欄位{len(headers) + 1}"
            used[base] = used.get(base, 0) + 1
            headers.append(base if used[base] == 1 else f"{base}_{used[base]}")
        for index, column in enumerate(columns):
            column["header"] = headers[index]
            column["left"] = float("-inf") if index == 0 else (
                columns[index - 1]["x1"] + column["x0"]
            ) / 2
            column["right"] = float("inf") if index == len(columns) - 1 else (
                column["x1"] + columns[index + 1]["x0"]
            ) / 2
        return {"top": line["top"], "columns": columns, "headers": headers, "lines": lines}
    return None


def _looks_like_statement_date(value: str) -> bool:
    value = (value or "").strip()
    return bool(re.search(
        r"(?<!\d)(?:20\d{2}[./-]\d{1,2}[./-]\d{1,2}|\d{2,3}[./-]\d{1,2}[./-]\d{1,2}|\d{8})(?!\d)",
        value,
    ))


def _looks_like_statement_amount(value: str) -> bool:
    normalized = (value or "").strip().replace(",", "").replace("−", "-")
    normalized = re.sub(r"^(?:NT\$?|TWD|NTD|USD|EUR|JPY)\s*", "", normalized, flags=re.I)
    normalized = re.sub(r"\s*(?:TWD|NTD|USD|EUR|JPY)$", "", normalized, flags=re.I)
    if normalized.startswith("(") and normalized.endswith(")"):
        normalized = normalized[1:-1]
    return bool(re.fullmatch(r"[+-]?\d+(?:\.\d{1,4})?", normalized))


def _read_positioned_statement_rows(page, layout: dict | None = None):
    """Read rows using detected header positions, including pages without repeated headings."""
    if layout is None:
        layout = _find_positioned_statement_layout(page)
    if layout is None:
        return None, [], layout

    extract_words = getattr(page, "extract_words", None)
    if not callable(extract_words):
        return layout["headers"], [], layout
    try:
        words = extract_words(
            x_tolerance=1,
            y_tolerance=3,
            keep_blank_chars=False,
            use_text_flow=False,
        ) or []
    except Exception:
        return layout["headers"], [], layout

    lines = _group_pdf_words_into_lines(words)
    columns = layout["columns"]
    rows = []
    seen = set()
    date_columns = [column for column in columns if column["kind"] == "date"]
    amount_columns = [
        column for column in columns
        if column["kind"] in {"amount", "debit_amount", "credit_amount"}
    ]
    description_columns = [column for column in columns if column["kind"] == "description"]

    for line in lines:
        if line["top"] <= layout["top"] + 4:
            continue
        cells = {header: [] for header in layout["headers"]}
        for word in line["words"]:
            x0 = float(word.get("x0", 0))
            x1 = float(word.get("x1", x0))
            center = (x0 + x1) / 2
            for column in columns:
                if column["left"] <= center < column["right"]:
                    text = str(word.get("text", "")).strip()
                    if text:
                        cells[column["header"]].append(text)
                    break

        values = {
            column["header"]: " ".join(cells[column["header"]]).strip()
            for column in columns
        }
        has_date = any(_looks_like_statement_date(values.get(column["header"], "")) for column in date_columns)
        has_amount = any(_looks_like_statement_amount(values.get(column["header"], "")) for column in amount_columns)
        has_description = any(values.get(column["header"], "") for column in description_columns)
        if not (has_date and has_amount and has_description):
            continue

        row = {header: values.get(header, "") for header in layout["headers"]}
        signature = tuple(row.values())
        if signature in seen:
            continue
        seen.add(signature)
        rows.append(row)
        if len(rows) > MAX_ROWS:
            raise HTTPException(status_code=413, detail=f"單一 PDF 最多支援 {MAX_ROWS} 筆資料")
    return layout["headers"], rows, layout


def _choose_statement_header(headers: list[str], aliases: tuple[str, ...], excluded: tuple[str, ...] = ()) -> str | None:
    normalized = {header: _normalize_statement_header(header) for header in headers}
    for alias in aliases:
        for header in headers:
            value = normalized[header]
            if alias in value and not any(term in value for term in excluded):
                return header
    return None


def _suggest_column_mapping(headers: list[str]) -> dict[str, str]:
    """Suggest common Taiwan bank and card statement fields without storing user data."""
    result = {}
    used = set()

    def take(key: str, aliases: tuple[str, ...], excluded: tuple[str, ...] = ()):
        header = _choose_statement_header(headers, aliases, excluded)
        if header and header not in used:
            result[key] = header
            used.add(header)

    take("date", (
        "消費日", "消費日期", "交易日期", "交易日", "刷卡日", "刷卡日期",
        "transactiondate", "交易時間", "postingdate", "valuedate",
        "入帳起息日", "入帳日期", "入帳日", "記帳日期", "起息日", "日期", "date",
    ))
    take("description", (
        "消費明細", "交易明細", "交易摘要", "交易說明", "消費內容", "交易內容",
        "商店名稱", "特店名稱", "商戶名稱", "交易對象", "description",
        "merchant", "payee", "memo", "narrative", "particulars", "remarks", "details",
        "摘要", "說明",
    ))
    take("debit_amount", (
        "支出金額", "借方金額", "提款金額", "扣款金額",
        "debitamount", "debit", "withdrawalamount", "withdrawal", "withdrawals", "outflow",
        "支出", "借方", "扣款", "提款",
    ))
    take("credit_amount", (
        "收入金額", "貸方金額", "存入金額", "creditamount",
        "depositamount", "credit", "deposit", "deposits", "inflow", "收入", "貸方", "存入", "存款",
    ))
    if "debit_amount" not in result and "credit_amount" not in result:
        take("amount", (
            "新台幣金額", "新臺幣金額", "台幣金額", "本幣金額",
            "twdamount", "transactionamount", "消費金額", "入帳金額", "交易金額",
            "amount", "金額",
        ), excluded=("外幣", "幣別", "匯率", "利率", "額度", "應繳", "最低"))
    take("description", (
        "商店", "特店", "摘要", "說明",
    ))
    take("type", ("收支別", "交易類型", "交易類別", "借貸別", "transactiontype", "debitcredit", "type", "收支", "借貸"))
    take("currency_code", ("交易幣別", "currencycode", "currency", "幣別"), excluded=("金額",))
    take("external_reference", (
        "交易序號", "交易編號", "交易代碼", "授權碼", "參考編號",
        "transactionid", "transid", "reference", "trace",
    ))
    return result


def _read_pdf(raw: bytes):
    if not raw:
        raise HTTPException(status_code=422, detail="PDF 檔案不可為空")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="PDF 檔案不可超過 10 MB")
    # PDF readers permit the header to appear within the first 1024 bytes.
    # Keep the original byte stream so cross-reference offsets remain valid;
    # pdfplumber/pdfminer performs the full structural validation below.
    if raw[:1024].find(b"%PDF-") < 0:
        raise HTTPException(status_code=415, detail="檔案前 1,024 個位元組內找不到 PDF 檔頭；請確認下載的是 PDF 對帳單，而不是網頁或其他格式。")

    try:
        import pdfplumber
    except ImportError as exc:
        raise HTTPException(status_code=503, detail="PDF 讀取元件尚未安裝，請稍後再試") from exc

    headers = None
    source_rows = []
    seen_rows = set()
    try:
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            if not pdf.pages:
                raise HTTPException(status_code=422, detail="PDF 沒有可讀取的頁面")
            if len(pdf.pages) > 100:
                raise HTTPException(status_code=413, detail="單一 PDF 最多支援 100 頁")

            for page in pdf.pages:
                tables = []
                try:
                    tables.extend(page.extract_tables() or [])
                except Exception:
                    pass
                try:
                    tables.extend(page.extract_tables(table_settings={
                        "vertical_strategy": "text",
                        "horizontal_strategy": "text",
                    }) or [])
                except Exception:
                    pass

                for table in tables:
                    if not isinstance(table, list):
                        continue
                    header_index = None
                    for index, candidate in enumerate(table[:8]):
                        if not isinstance(candidate, list) or len(candidate) < 3:
                            continue
                        joined = " ".join(_clean_pdf_cell(cell).lower() for cell in candidate)
                        score = sum((
                            bool(re.search(r"日期|date|交易日|入帳日|交易時間", joined)),
                            bool(re.search(r"金額|amount|支出|存入|扣款|借方|貸方|debit|credit|withdrawal|deposit", joined)),
                            bool(re.search(r"摘要|說明|交易內容|商店|交易明細|description|memo|merchant|remarks", joined)),
                        ))
                        if score >= 2:
                            header_index = index
                            break
                    if header_index is None:
                        continue

                    raw_headers = [_clean_pdf_cell(cell) for cell in table[header_index]]
                    unique_headers = []
                    used_headers = {}
                    for index, value in enumerate(raw_headers):
                        base = value or f"欄位{index + 1}"
                        used_headers[base] = used_headers.get(base, 0) + 1
                        unique_headers.append(base if used_headers[base] == 1 else f"{base}_{used_headers[base]}")

                    if len(unique_headers) < 3:
                        continue
                    if headers is None:
                        headers = unique_headers
                    elif headers != unique_headers:
                        continue

                    for raw_row in table[header_index + 1:]:
                        if not isinstance(raw_row, list):
                            continue
                        values = [_clean_pdf_cell(cell) for cell in raw_row[:len(headers)]]
                        values.extend([""] * (len(headers) - len(values)))
                        if not any(values):
                            continue
                        if values == headers:
                            continue
                        signature = tuple(values)
                        if signature in seen_rows:
                            continue
                        seen_rows.add(signature)
                        source_rows.append(dict(zip(headers, values)))
                        if len(source_rows) > MAX_ROWS:
                            raise HTTPException(status_code=413, detail=f"單一檔案最多匯入 {MAX_ROWS} 筆資料")

            # Some selectable-text statements have visual columns but no
            # extractable data grid. Detect columns from each statement's own
            # heading row, then reuse that layout on following pages without headings.
            if not source_rows:
                positioned_rows = []
                positioned_headers = None
                active_layout = None
                positioned_seen = set()
                for page in pdf.pages:
                    detected_layout = _find_positioned_statement_layout(page)
                    if detected_layout is not None:
                        active_layout = detected_layout
                    if active_layout is None:
                        continue
                    page_headers, page_rows, _ = _read_positioned_statement_rows(page, active_layout)
                    if page_rows:
                        if positioned_headers is None:
                            positioned_headers = page_headers
                        if page_headers == positioned_headers:
                            for row in page_rows:
                                signature = tuple(row.get(header, "") for header in positioned_headers)
                                if signature not in positioned_seen:
                                    positioned_seen.add(signature)
                                    positioned_rows.append(row)
                                if len(positioned_rows) > MAX_ROWS:
                                    raise HTTPException(status_code=413, detail=f"單一 PDF 最多支援 {MAX_ROWS} 筆資料")
                if positioned_rows:
                    headers = positioned_headers
                    source_rows = positioned_rows

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail="無法讀取此 PDF。請確認檔案未加密、未損毀，且內容可選取文字。") from exc

    if not headers or not source_rows:
        raise HTTPException(
            status_code=422,
            detail="未能從 PDF 擷取出銀行明細表格。目前支援可選取文字的電子 PDF；掃描影像版暫不支援 OCR，請改用銀行 CSV 或文字版 PDF。",
        )
    return headers, source_rows


def _read_statement(raw: bytes, filename: str):
    extension = (filename or "").lower().rsplit(".", 1)[-1]
    if extension == "csv":
        return _read_csv(raw)
    if extension == "pdf":
        return _read_pdf(raw)
    raise HTTPException(status_code=415, detail="目前只支援 CSV 或 PDF 對帳單")



def _parse_date(value: str) -> datetime:
    value = (value or "").strip()
    if not value:
        raise ValueError("日期不可空白")
    parsed = None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        for pattern in ("%Y/%m/%d", "%Y%m%d", "%d/%m/%Y", "%m/%d/%Y", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
            try:
                parsed = datetime.strptime(value, pattern)
                break
            except ValueError:
                continue
    if parsed is None:
        roc = re.fullmatch(r"(\d{2,3})[./-](\d{1,2})[./-](\d{1,2})", value)
        if roc:
            year, month, day = (int(part) for part in roc.groups())
            try:
                parsed = datetime(year + 1911, month, day)
            except ValueError as exc:
                raise ValueError("日期格式無法辨識") from exc
    if parsed is None:
        raise ValueError("日期格式無法辨識")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=TAIPEI)
    return parsed.astimezone(timezone.utc)


def _parse_amount(value: str) -> tuple[Decimal, bool]:
    raw = (value or "").strip().replace(",", "").replace("NT$", "").replace("TWD", "").replace("NTD", "").replace("$", "").strip()
    negative_parentheses = raw.startswith("(") and raw.endswith(")")
    if negative_parentheses:
        raw = raw[1:-1].strip()
    try:
        amount = Decimal(raw)
    except InvalidOperation as exc:
        raise ValueError("金額格式無法辨識") from exc
    negative = amount < 0 or negative_parentheses
    amount = abs(amount)
    if amount <= 0:
        raise ValueError("金額必須大於 0")
    if max(0, -amount.as_tuple().exponent) > 4:
        raise ValueError("金額最多支援小數 4 位")
    if len(amount.as_tuple().digits) > 20:
        raise ValueError("金額超出系統精度")
    return amount, negative



def _parse_mapped_amount(source: dict, mapping_data: dict) -> tuple[Decimal, bool]:
    amount_column = mapping_data.get("amount")
    if amount_column:
        return _parse_amount(source.get(amount_column, ""))

    def optional_amount(column: str | None):
        if not column:
            return None
        raw = (source.get(column, "") or "").strip()
        normalized = raw.replace(",", "").replace("NT$", "").replace("NTD", "").replace("TWD", "").replace("$", "").replace(" ", "")
        if normalized in {"", "-", "—", "–"}:
            return None
        try:
            if Decimal(normalized) == 0:
                return None
        except InvalidOperation:
            pass
        amount, _ = _parse_amount(raw)
        return amount

    debit = optional_amount(mapping_data.get("debit_amount"))
    credit = optional_amount(mapping_data.get("credit_amount"))
    if debit is not None and credit is not None:
        raise ValueError("同一筆明細同時出現支出與收入金額，請檢查欄位對應")
    if debit is None and credit is None:
        raise ValueError("支出與收入金額皆為空白或 0")
    return (debit, True) if debit is not None else (credit, False)



def _parse_type(value: str, negative: bool) -> str:
    normalized = (value or "").strip().lower()
    if not normalized:
        return "expense" if negative else "income"
    if normalized in {"expense", "debit", "d", "withdrawal", "支出", "扣款", "轉出", "借方"}:
        return "expense"
    if normalized in {"income", "credit", "c", "deposit", "收入", "存入", "轉入", "貸方"}:
        return "income"
    raise ValueError("交易類型只接受收入／支出或銀行常見借貸標示")


def _parse_account_import_type(
    value: str,
    negative: bool,
    account_type: str,
    single_amount_column: bool = True,
) -> str:
    """Infer transaction direction using the selected account's balance convention."""
    if value and value.strip():
        return _parse_type(value, negative)
    if account_type == "credit_card" and single_amount_column:
        # A positive signed card charge increases debt; a negative payment/refund reduces it.
        return "income" if negative else "expense"
    # Split debit/credit columns already express the transaction direction.
    return _parse_type("", negative)


def _fingerprint(account_id: int, transaction_date: datetime, transaction_type: str, amount: Decimal, currency: str, description: str, reference: str | None) -> str:
    if reference:
        source = [account_id, transaction_date.isoformat(), transaction_type, format(amount, "f"), currency, reference.strip().casefold()]
    else:
        source = [account_id, transaction_date.isoformat(), transaction_type, format(amount, "f"), currency, description.strip().casefold()]
    return hashlib.sha256(json.dumps(source, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def _filename(value: str | None) -> str:
    name = (value or "statement.csv").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    return (name or "statement.csv")[:255]


def _batch_summary(batch: BankImportBatch) -> dict:
    return {
        "id": batch.id, "family_id": batch.family_id, "account_id": batch.account_id,
        "source_filename": batch.source_filename, "status": batch.status,
        "total_rows": batch.total_rows, "ready_rows": batch.ready_rows,
        "duplicate_rows": batch.duplicate_rows, "invalid_rows": batch.invalid_rows,
        "imported_rows": batch.imported_rows, "created_by": batch.created_by,
        "confirmed_by": batch.confirmed_by, "confirmed_at": batch.confirmed_at,
        "created_at": batch.created_at,
    }


def _classify_credit_card_entry(description: str | None, transaction_type: str | None) -> dict:
    """Return a conservative, human-review hint for a credit-card statement row.

    This is descriptive only: it never changes the imported amount or accounting
    direction, and it is not a substitute for issuer-specific validation.
    """
    text = re.sub(r"\\s+", " ", (description or "").casefold()).strip()
    rules = (
        ("payment", r"繳款|繳卡費|卡費繳款|自動扣繳|自動轉帳繳款|網路繳款|本行帳戶繳款|他行帳戶繳款|臨櫃繳款|超商繳款|payment(?: received| thank you)?", "繳款／自動扣繳", "income"),
        ("refund", r"退款|退貨|退刷|刷退|退回|沖正|沖銷|取消交易|refund|chargeback|reversal|reversed", "退款／退刷", "income"),
        ("fee", r"年費|手續費|服務費|循環信用利息|利息|違約金|逾期費|遲延利息|調閱費|annual fee|service fee|interest|late fee|foreign transaction fee", "手續費／年費／利息", "expense"),
        ("cash_advance", r"預借現金|現金預借|cash advance", "預借現金", "expense"),
        ("installment", r"分期|期付款|installment|instalment", "分期款", "expense"),
    )
    matched = next((item for item in rules if re.search(item[1], text, re.I)), None)
    if matched:
        kind, _, label, expected_direction = matched
    elif transaction_type == "expense":
        kind, label, expected_direction = "charge", "消費／費用（摘要未細分）", "expense"
    elif transaction_type == "income":
        kind, label, expected_direction = "other_credit", "其他折抵（待確認）", "income"
    else:
        kind, label, expected_direction = "unknown", "待確認", None

    direction_mismatch = bool(
        expected_direction and transaction_type in {"income", "expense"}
        and transaction_type != expected_direction
    )
    if direction_mismatch:
        hint = "摘要關鍵字與帳單金額方向不一致，請核對原始帳單"
    elif kind == "other_credit":
        hint = "只能確認欠款減少，無法只靠摘要判斷是繳款、退款或其他折抵"
    elif kind == "unknown":
        hint = "資料方向不足，請檢查欄位對應與原始帳單"
    else:
        hint = "依帳單摘要關鍵字初步辨識，仍請核對原始帳單"

    return {
        "kind": kind,
        "label": label,
        "hint": hint,
        "needs_review": direction_mismatch or kind in {"other_credit", "unknown"},
    }


def _row_summary(row: BankImportRow, account_type: str | None = None) -> dict:
    summary = {
        "id": row.id, "row_number": row.row_number, "transaction_date": row.transaction_date,
        "transaction_type": row.transaction_type, "amount": str(row.amount) if row.amount is not None else None,
        "currency_code": row.currency_code, "description": row.description,
        "external_reference": row.external_reference, "status": row.status,
        "duplicate_of_row_id": row.duplicate_of_row_id, "error_message": row.error_message,
    }
    if account_type == "credit_card":
        summary["credit_card_entry"] = _classify_credit_card_entry(row.description, row.transaction_type)
    return summary


def _get_batch(db: Session, family_id: int, batch_id: int, lock: bool = False) -> BankImportBatch:
    query = db.query(BankImportBatch).filter(
        BankImportBatch.id == batch_id, BankImportBatch.family_id == family_id,
    )
    if lock:
        query = query.with_for_update()
    batch = query.first()
    if batch is None:
        raise HTTPException(status_code=404, detail="找不到此家庭匯入批次")
    return batch


def _check_batch_scope(batch: BankImportBatch, user: User, scope: str):
    if scope == "own" and batch.created_by != user.id:
        raise HTTPException(status_code=404, detail="找不到此家庭匯入批次")


@router.post("/inspect", summary="讀取 CSV/PDF 欄位與範例資料，不建立匯入批次")
def inspect_csv(
    family_id: int = Query(..., gt=0),
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize(db, current_user, family_id, "imports.create")
    if not (file.filename or "").lower().endswith((".csv", ".pdf")):
        raise HTTPException(status_code=415, detail="目前只支援 CSV 或 PDF 對帳單")
    raw = file.file.read(MAX_UPLOAD_BYTES + 1)
    headers, rows = _read_statement(raw, file.filename)
    return {
        "success": True,
        "filename": _filename(file.filename),
        "headers": headers,
        "sample_rows": rows[:3],
        "total_rows": len(rows),
        "suggested_mapping": _suggest_column_mapping(headers),
    }


@router.post("/batches", status_code=status.HTTP_201_CREATED, summary="上傳並預覽銀行／信用卡 CSV/PDF")
def create_import_batch(
    family_id: int = Query(..., gt=0),
    account_id: int = Query(..., gt=0),
    statement_kind: str = Query("auto", description="匯入類型：bank、credit_card；auto 僅供舊版相容"),
    mapping: str = Form(...),
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    import_scope = _authorize(db, current_user, family_id, "imports.create")
    try:
        mapping_data = json.loads(mapping)
    except (TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=422, detail="欄位對應格式不正確")
    if not isinstance(mapping_data, dict) or set(mapping_data) - ALLOWED_MAPPING_KEYS:
        raise HTTPException(status_code=422, detail="欄位對應包含不支援的欄位")
    for required in ("date", "description"):
        if not isinstance(mapping_data.get(required), str) or not mapping_data[required].strip():
            raise HTTPException(status_code=422, detail=f"請指定「{required}」欄位")
    has_single_amount = isinstance(mapping_data.get("amount"), str) and bool(mapping_data["amount"].strip())
    has_split_amount = any(
        isinstance(mapping_data.get(key), str) and bool(mapping_data[key].strip())
        for key in ("debit_amount", "credit_amount")
    )
    if not has_single_amount and not has_split_amount:
        raise HTTPException(status_code=422, detail="請指定單一金額欄位，或至少指定支出／收入其中一欄")
    if has_single_amount and has_split_amount:
        raise HTTPException(status_code=422, detail="單一金額欄位與支出／收入分欄不可同時使用")
    if not (file.filename or "").lower().endswith((".csv", ".pdf")):
        raise HTTPException(status_code=415, detail="目前只支援 CSV 或 PDF 對帳單")
    account = db.query(Account).filter(
        Account.id == account_id, Account.family_id == family_id, Account.is_active.is_(True),
    ).first()
    if account is None:
        raise HTTPException(status_code=404, detail="找不到可使用的啟用中家庭帳戶")
    if statement_kind not in {"auto", "bank", "credit_card"}:
        raise HTTPException(status_code=422, detail="匯入類型不正確")
    if statement_kind == "bank" and account.account_type not in {"bank", "time_deposit", "e_wallet"}:
        raise HTTPException(status_code=422, detail="銀行對帳單／存摺明細必須匯入銀行或定期存款帳戶")
    if statement_kind == "credit_card" and account.account_type != "credit_card":
        raise HTTPException(status_code=422, detail="信用卡帳單必須匯入信用卡帳戶")
    if statement_kind == "auto" and account.account_type not in {"bank", "time_deposit", "e_wallet", "credit_card"}:
        raise HTTPException(status_code=422, detail="目前只支援銀行、定期存款及信用卡帳戶匯入")
    try:
        _, account_roles = require_permission(db, current_user.id, family_id, "accounts.view")
        account_scope = require_data_scope(db, account_roles, family_id, "accounts")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    if account_scope == "own" and account.created_by != current_user.id:
        raise HTTPException(status_code=404, detail="找不到此家庭帳戶")
    transaction_scope = None
    try:
        _, transaction_roles = require_permission(db, current_user.id, family_id, "transactions.create")
        transaction_scope = require_data_scope(db, transaction_roles, family_id, "transactions")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    raw = file.file.read(MAX_UPLOAD_BYTES + 1)
    headers, source_rows = _read_statement(raw, file.filename)
    mapped_values = [value.strip() for value in mapping_data.values() if isinstance(value, str) and value.strip()]
    selected_headers = set(mapped_values)
    if len(mapped_values) != len(selected_headers):
        raise HTTPException(status_code=422, detail="每個匯入欄位請對應不同的 CSV 標題")
    missing_headers = sorted(selected_headers - set(headers))
    if missing_headers:
        raise HTTPException(status_code=422, detail={"message": "欄位對應的 CSV 標題不存在", "missing_headers": missing_headers})

    batch = BankImportBatch(
        family_id=family_id, account_id=account_id, source_filename=_filename(file.filename),
        status="previewed", column_mapping=mapping_data, total_rows=len(source_rows),
        created_by=current_user.id,
    )
    db.add(batch)
    db.flush()

    counts = {"ready": 0, "duplicate": 0, "invalid": 0}
    seen: dict[str, int] = {}
    for row_number, source in enumerate(source_rows, start=2):
        raw_data = {key: str(source.get(header, ""))[:500] for key, header in mapping_data.items() if isinstance(header, str)}
        parsed = {"date": None, "type": None, "amount": None, "currency": None, "description": None, "reference": None}
        fingerprint = hashlib.sha256(json.dumps([account_id, row_number, raw_data], ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
        error = None
        try:
            parsed["date"] = _parse_date(source.get(mapping_data["date"], ""))
            parsed["amount"], negative = _parse_mapped_amount(source, mapping_data)
            parsed["type"] = _parse_account_import_type(
                source.get(mapping_data.get("type", ""), "") if mapping_data.get("type") else "",
                negative,
                account.account_type,
                single_amount_column=bool(mapping_data.get("amount")),
            )
            parsed["currency"] = (source.get(mapping_data.get("currency_code", ""), "") if mapping_data.get("currency_code") else account.currency_code).strip().upper() or account.currency_code
            if not re.fullmatch(r"[A-Z]{3}", parsed["currency"]):
                raise ValueError("幣別必須為三個英文字母")
            if parsed["currency"] != account.currency_code:
                raise ValueError(f"CSV 幣別 {parsed['currency']} 與帳戶幣別 {account.currency_code} 不一致")
            parsed["description"] = (source.get(mapping_data["description"], "") or "").strip()[:200]
            if not parsed["description"]:
                raise ValueError("交易說明不可空白")
            parsed["reference"] = (source.get(mapping_data.get("external_reference", ""), "") if mapping_data.get("external_reference") else "").strip()[:100] or None
            fingerprint = _fingerprint(account_id, parsed["date"], parsed["type"], parsed["amount"], parsed["currency"], parsed["description"], parsed["reference"])
        except (ValueError, KeyError) as exc:
            error = str(exc)[:500]

        duplicate_of = None
        is_duplicate = False
        if error is None:
            if fingerprint in seen:
                is_duplicate = True
                duplicate_of = seen[fingerprint]
            else:
                previous = db.query(BankImportRow).filter(
                    BankImportRow.family_id == family_id,
                    BankImportRow.fingerprint == fingerprint,
                    BankImportRow.status.in_(["ready", "duplicate", "imported"]),
                ).order_by(BankImportRow.id.desc()).first()
                if previous is not None:
                    is_duplicate = True
                    duplicate_of = previous.id
                elif parsed["reference"]:
                    prior_transaction = db.query(Transaction.id).filter(
                        Transaction.family_id == family_id, Transaction.account_id == account_id,
                        Transaction.external_reference == parsed["reference"], Transaction.is_voided.is_(False),
                    ).first()
                    is_duplicate = prior_transaction is not None

        row_item = BankImportRow(
            family_id=family_id, batch_id=batch.id, row_number=row_number,
            fingerprint=fingerprint, transaction_date=parsed["date"],
            transaction_type=parsed["type"], amount=parsed["amount"],
            currency_code=parsed["currency"], description=parsed["description"],
            external_reference=parsed["reference"], raw_data=raw_data,
            status="invalid" if error else ("duplicate" if is_duplicate else "ready"),
            duplicate_of_row_id=duplicate_of, error_message=error or ("與既有匯入或帳務資料重複" if is_duplicate else None),
        )
        db.add(row_item)
        db.flush()
        if fingerprint not in seen and error is None:
            seen[fingerprint] = row_item.id
        counts[row_item.status] += 1

    batch.ready_rows = counts["ready"]
    batch.duplicate_rows = counts["duplicate"]
    batch.invalid_rows = counts["invalid"]
    add_audit_log(
        db, family_id=family_id, actor_user_id=current_user.id,
        action="create", entity_type="bank_import_batch", entity_id=batch.id,
        new_values={"account_id": account_id, "source_filename": batch.source_filename, "total_rows": batch.total_rows, **counts},
        description="建立銀行／信用卡對帳單匯入預覽；尚未寫入正式交易",
    )
    db.commit()
    db.refresh(batch)
    preview = db.query(BankImportRow).filter(
        BankImportRow.family_id == family_id, BankImportRow.batch_id == batch.id,
    ).order_by(BankImportRow.row_number.asc()).limit(100).all()
    return {"success": True, "batch": _batch_summary(batch), "rows": [_row_summary(x, account.account_type) for x in preview], "preview_limit": 100}


@router.get("/batches", summary="查詢家庭匯入批次")
def list_import_batches(
    family_id: int = Query(..., gt=0),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scope = _authorize(db, current_user, family_id, "imports.view")
    query = db.query(BankImportBatch).filter(BankImportBatch.family_id == family_id)
    if scope == "own":
        query = query.filter(BankImportBatch.created_by == current_user.id)
    total = query.count()
    items = query.order_by(BankImportBatch.created_at.desc(), BankImportBatch.id.desc()).offset(skip).limit(limit).all()
    return {"success": True, "total": total, "batches": [_batch_summary(x) for x in items]}


@router.get("/batches/{batch_id}", summary="查詢匯入批次與暫存明細")
def get_import_batch(
    batch_id: int,
    family_id: int = Query(..., gt=0),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scope = _authorize(db, current_user, family_id, "imports.view")
    batch = _get_batch(db, family_id, batch_id)
    _check_batch_scope(batch, current_user, scope)
    account = db.query(Account).filter(
        Account.id == batch.account_id, Account.family_id == family_id,
    ).first()
    account_type = account.account_type if account else None
    rows = db.query(BankImportRow).filter(
        BankImportRow.family_id == family_id, BankImportRow.batch_id == batch_id,
    ).order_by(BankImportRow.row_number.asc()).offset(skip).limit(limit).all()
    return {"success": True, "batch": _batch_summary(batch), "rows": [_row_summary(x, account_type) for x in rows]}


@router.post("/batches/{batch_id}/confirm", summary="確認銀行明細；可選擇同步建立正式交易")
def confirm_import_batch(
    batch_id: int,
    family_id: int = Query(..., gt=0),
    create_transactions: bool = Query(False, description="是否同時將有效明細建立為正式交易；預設只匯入對帳資料"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    import_scope = _authorize(db, current_user, family_id, "imports.confirm")
    transaction_scope = None
    if create_transactions:
        try:
            _, roles = require_permission(db, current_user.id, family_id, "transactions.create")
            transaction_scope = require_data_scope(db, roles, family_id, "transactions")
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
    batch = _get_batch(db, family_id, batch_id, lock=True)
    _check_batch_scope(batch, current_user, import_scope)
    if batch.status != "previewed":
        raise HTTPException(status_code=409, detail="只有待確認的匯入批次可以確認")
    if create_transactions and transaction_scope == "own" and batch.created_by != current_user.id:
        raise HTTPException(status_code=404, detail="找不到此家庭匯入批次")
    account = db.query(Account).filter(
        Account.id == batch.account_id, Account.family_id == family_id, Account.is_active.is_(True),
    ).first()
    if account is None:
        raise HTTPException(status_code=409, detail="匯入帳戶已停用或不存在，無法入帳")
    if create_transactions and account.account_type == "credit_card":
        raise HTTPException(
            status_code=422,
            detail="信用卡帳單明細目前只供對帳，不可直接建立正式交易；請使用一般收支記帳建立消費，並使用「信用卡繳款」功能記錄繳款，避免重複計算",
        )
    rows = db.query(BankImportRow).filter(
        BankImportRow.family_id == family_id, BankImportRow.batch_id == batch.id,
        BankImportRow.status.in_(["ready", "duplicate"]),
    ).order_by(BankImportRow.row_number.asc()).with_for_update().all()
    if not rows:
        raise HTTPException(status_code=409, detail="此批次沒有可確認的有效或疑似重複明細")
    created_ids = []
    try:
        for row in rows:
            if row.transaction_date is None or row.amount is None or row.transaction_type not in {"income", "expense"}:
                raise HTTPException(status_code=409, detail=f"第 {row.row_number} 列資料不完整，請重新匯入")
            if row.status == "duplicate":
                # Keep suspected duplicates in the confirmed statement for manual reconciliation.
                continue
            if create_transactions:
                transaction = Transaction(
                    family_id=family_id, account_id=batch.account_id,
                    transaction_type=row.transaction_type, amount=row.amount,
                    currency_code=row.currency_code or account.currency_code,
                    transaction_date=row.transaction_date, description=row.description,
                    external_reference=row.external_reference,
                    note=f"由匯入批次 #{batch.id} 第 {row.row_number} 列建立",
                    import_row_id=row.id, created_by=current_user.id,
                )
                db.add(transaction)
                db.flush()
                created_ids.append(transaction.id)
                add_audit_log(
                    db, family_id=family_id, actor_user_id=current_user.id,
                    action="create", entity_type="transaction", entity_id=transaction.id,
                    new_values={"account_id": transaction.account_id, "transaction_type": transaction.transaction_type,
                                "amount": transaction.amount, "currency_code": transaction.currency_code,
                                "transaction_date": transaction.transaction_date, "description": transaction.description,
                                "external_reference": transaction.external_reference, "import_row_id": row.id},
                    description="由銀行／信用卡對帳單明細建立正式交易",
                )
            row.status = "imported"

        batch.status = "confirmed"
        batch.ready_rows = 0
        batch.imported_rows = len(rows)
        batch.confirmed_by = current_user.id
        batch.confirmed_at = datetime.now(timezone.utc)
        add_audit_log(
            db, family_id=family_id, actor_user_id=current_user.id,
            action="confirm", entity_type="bank_import_batch", entity_id=batch.id,
            new_values={
                "status": batch.status,
                "imported_rows": batch.imported_rows,
                "create_transactions": create_transactions,
                "created_transaction_count": len(created_ids),
                "transaction_ids": created_ids,
            },
            description="人工確認銀行／信用卡對帳明細；正式交易僅依使用者選擇建立",
        )
        db.commit()
        db.refresh(batch)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="匯入資料已處理或與現有交易衝突；未建立部分交易，請重新整理批次") from exc
    except Exception:
        db.rollback()
        raise
    message = (
        f"已確認 {len(rows)} 筆銀行明細，並建立 {len(created_ids)} 筆正式交易"
        if create_transactions
        else f"已確認 {len(rows)} 筆銀行明細；未自動新增正式交易，可前往銀行對帳進行核對"
    )
    return {
        "success": True,
        "message": message,
        "batch": _batch_summary(batch),
        "transaction_ids": created_ids,
        "created_transaction_count": len(created_ids),
        "statement_only": not create_transactions,
    }


@router.post("/batches/{batch_id}/void", summary="取消尚未入帳的匯入批次")
def void_import_batch(
    batch_id: int,
    family_id: int = Query(..., gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scope = _authorize(db, current_user, family_id, "imports.void")
    batch = _get_batch(db, family_id, batch_id, lock=True)
    _check_batch_scope(batch, current_user, scope)
    if batch.status != "previewed":
        raise HTTPException(status_code=409, detail="只有尚未入帳的預覽批次可以取消；已入帳資料請透過交易作廢流程處理")
    skipped = db.query(BankImportRow).filter(
        BankImportRow.family_id == family_id, BankImportRow.batch_id == batch.id,
        BankImportRow.status == "ready",
    ).update({"status": "skipped"}, synchronize_session=False)
    batch.status = "cancelled"
    batch.ready_rows = 0
    add_audit_log(
        db, family_id=family_id, actor_user_id=current_user.id,
        action="void", entity_type="bank_import_batch", entity_id=batch.id,
        new_values={"status": "cancelled", "skipped_rows": skipped},
        description="取消尚未入帳的銀行／信用卡對帳單匯入批次",
    )
    db.commit()
    db.refresh(batch)
    return {"success": True, "message": "匯入批次已取消，未建立正式交易", "batch": _batch_summary(batch)}
