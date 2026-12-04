from fastapi.testclient import TestClient

from main import app


def test_passbook_photo_import_is_available_inside_bank_import_workspace():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-passbook-ocr.js")

    assert page.status_code == 200
    assert script.status_code == 200
    assert 'id="bank-imports-view"' in page.text
    assert 'id="bank-import-passbook-camera-button"' in page.text
    assert 'id="bank-import-passbook-choose"' in page.text
    assert 'id="bank-import-passbook-camera"' in page.text
    assert 'capture="environment"' in page.text
    assert 'id="bank-import-passbook-files"' in page.text
    assert 'multiple' in page.text
    assert '/static/local-passbook-ocr.js?v=20261204-03' in page.text
    assert "照片不會上傳" in page.text or "原始照片不會上傳" in page.text


def test_passbook_ocr_runs_locally_without_uploading_photos_or_calling_paid_cloud_ocr():
    with TestClient(app) as client:
        response = client.get("/static/local-passbook-ocr.js")
    script = response.text

    assert response.status_code == 200
    assert 'tesseract.createWorker(["chi_tra", "eng"]' in script
    assert "ocrWorker.recognize(file)" in script
    assert "MAX_FILE_BYTES = 10 * 1024 * 1024" in script
    assert "MAX_FILES = 12" in script
    assert "MAX_TOTAL_BYTES = 50 * 1024 * 1024" in script
    assert "fetch(" not in script
    assert "FormData" not in script
    assert "XMLHttpRequest" not in script
    assert "/attachments" not in script
    assert "/ocr/tasks" not in script
    assert "GOOGLE_CLOUD_VISION_API_KEY" not in script


def test_passbook_photo_rows_reuse_staged_import_preview_and_manual_confirmation():
    with TestClient(app) as client:
        page = client.get("/")
        app_script = client.get("/static/app.js").text
        ocr_script = client.get("/static/local-passbook-ocr.js").text

    assert 'window.FamilyPassbookOcr.recognize(passbookFiles' in app_script
    assert 'const csvName=passbookSourceKind==="pdf"?"存摺PDF本機辨識.csv":"存摺照片辨識.csv";' in app_script
    assert '"/imports/inspect?family_id="' in app_script
    assert '"/imports/batches?family_id="' in app_script
    assert "原始照片未上傳" in app_script
    assert 'id="bank-import-create-transactions"' in page.text
    checkbox = page.text.split('id="bank-import-create-transactions"', 1)[0][-100:]
    assert 'checked' not in checkbox
    assert '沒有明確交易方向的單一金額列不會猜測匯入' in ocr_script or '無法判斷是存入或支出' in ocr_script
    assert "餘額不會匯入交易" in app_script


def test_passbook_ocr_supports_roc_dates_and_balance_validation_warnings():
    with TestClient(app) as client:
        script = client.get("/static/local-passbook-ocr.js").text

    assert 'replace(/^民國/, "")' in script
    assert 'year += 1911' in script
    assert "balanceMismatches" in script
    assert "lowConfidenceWords" in script
    assert "餘額與交易金額不符" in script


def test_passbook_ocr_preserves_signed_balances_and_supports_repeated_camera_pages():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    ocr_script = (root / "static" / "local-passbook-ocr.js").read_text(encoding="utf-8")
    app_script = (root / "static" / "app.js").read_text(encoding="utf-8")
    page = (root / "static" / "index.html").read_text(encoding="utf-8")

    assert "balance.negative ? -balance.amount : balance.amount" in ocr_script
    assert "function resetBankImportSourcePreview()" in app_script
    assert "showPassbookSelection(files,{append:true})" in app_script
    assert "importSourceFile=null;importSourceHeaders=[];importSourceSamples=[];importSourceTotalRows=0;passbookOcrSummary=null;" in app_script
    assert 'id="bank-import-passbook-clear"' in page
    assert 'type="button" disabled>清除照片</button>' in page


def test_switching_from_passbook_photos_to_csv_clears_old_ocr_summary():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    app_script = (root / "static" / "app.js").read_text(encoding="utf-8")

    assert '$("bank-import-file").addEventListener("change"' in app_script
    assert 'resetBankImportSourcePreview();' in app_script
    assert 'passbookOcrSummary=null;' in app_script

def test_passbook_ocr_accepts_zero_balance_but_not_zero_transaction_amount():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    ocr_script = (root / "static" / "local-passbook-ocr.js").read_text(encoding="utf-8")

    assert "function parseMoney(raw, allowZero = false)" in ocr_script
    assert "(!allowZero && amount <= 0)" in ocr_script
    assert "parseMoney(cells.balance, true)" in ocr_script


def test_scanned_pdf_is_inspected_and_ocr_processed_in_browser_only():
    with TestClient(app) as client:
        page = client.get("/")
        ocr_script = client.get("/static/local-passbook-ocr.js").text
        app_script = client.get("/static/app.js").text

    assert 'const PDFJS_VERSION = "6.5.438"' in ocr_script
    assert "pdf.worker.mjs" in ocr_script
    assert "async function inspectPdf(file, onProgress)" in ocr_script
    assert "async function recognizePdf(file, onProgress)" in ocr_script
    assert "page.getTextContent()" in ocr_script
    assert "Math.ceil(pdf.numPages * 0.8)" in ocr_script
    assert "page.render({" in ocr_script
    assert "MAX_PDF_PAGES = 12" in ocr_script
    assert "isEvalSupported: false" in ocr_script
    assert "async function destroyPdfDocument(file)" in ocr_script
    assert "await loadingTask.destroy()" in ocr_script
    assert "pdf.destroy()" not in ocr_script
    assert "fetch(" not in ocr_script
    assert "XMLHttpRequest" not in ocr_script
    assert "inspectPdf(normalFile" in app_script
    assert "recognizePdf(normalFile" in app_script
    assert "原始 PDF／照片不會上傳" in page.text
    assert "/static/local-passbook-ocr.js?v=20261204-03" in page.text


def test_scanned_pdf_is_replaced_by_local_csv_before_bank_inspect_upload():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    app_script = (root / "static" / "app.js").read_text(encoding="utf-8")

    local_pdf_check = app_script.index("inspectPdf(normalFile")
    local_pdf_ocr = app_script.index("recognizePdf(normalFile")
    upload_form = app_script.index('const form=new FormData();form.append("file",importSourceFile);', local_pdf_ocr)

    assert local_pdf_check < local_pdf_ocr < upload_form
    assert 'const csvName=passbookSourceKind==="pdf"?"存摺PDF本機辨識.csv"' in app_script
    assert 'const sourceLabel=passbookSourceKind==="pdf"?"掃描 PDF"' in app_script


def test_pdf_preflight_fails_closed_instead_of_uploading_unknown_pdf():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    app_script = (root / "static" / "app.js").read_text(encoding="utf-8")

    assert "本機 PDF 預檢失敗" in app_script
    assert "本次不會送出原始 PDF" in app_script
    assert "本機 PDF 辨識模組尚未載入" in app_script
