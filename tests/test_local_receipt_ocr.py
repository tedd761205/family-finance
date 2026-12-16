from fastapi.testclient import TestClient

from main import app


def test_local_receipt_ocr_pilot_is_available_in_transaction_workspace():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")

    assert page.status_code == 200
    assert 'id="local-receipt-camera-input"' in page.text
    assert 'id="local-receipt-file-input"' in page.text
    assert 'id="local-receipt-workspace"' in page.text
    assert 'id="local-receipt-type"' in page.text
    assert 'id="local-receipt-merchant"' in page.text
    assert 'id="local-receipt-amount"' in page.text
    assert 'id="local-receipt-date"' in page.text
    assert "不會上傳照片" in page.text
    assert "會使用網路流量" in page.text
    assert script.status_code == 200


def test_local_receipt_ocr_runs_in_browser_without_cloud_ocr_or_attachment_upload():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    assert 'tesseract.createWorker(["chi_tra", "eng"]' in script
    assert "currentWorker.recognize(ocrCanvas)" in script
    assert "BarcodeDetector" in script
    assert "jsQR" in script
    assert "/ocr/tasks" not in script
    assert "/attachments" not in script
    assert "GOOGLE_CLOUD_VISION_API_KEY" not in script
    assert "FormData" not in script
    assert "XMLHttpRequest" not in script
    assert "fetch(" not in script


def test_local_receipt_ocr_only_suggests_fields_and_requires_manual_transaction_submit():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text
        page = client.get("/")

    assert "FamilyReceiptParser.parseReceiptData" in script
    assert "renderReview(parsedFields)" in script
    assert "hasReviewData()" in script
    assert "const validAmount = amountText !== \"\" && Number.isFinite(amount) && amount > 0;" in script
    assert "return validAmount && validDate;" in script
    assert "function updateReviewReadiness()" in script
    assert "只讀到發票號碼不代表資料已完整" in script
    assert 'id="local-receipt-review-hint"' in page.text
    assert 'transaction-amount' in script
    assert 'transaction-date' in script
    assert 'transaction-reference' in script
    assert 'transaction-form-panel' in script
    assert "新增紀錄" in page.text
    assert "自動建立支出" in page.text
    assert 'id="local-receipt-fill"' in page.text
    assert "買方統一編號" in page.text


def test_local_receipt_ocr_limits_image_types_and_size():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text
        page = client.get("/")

    assert "MAX_FILE_BYTES = 10 * 1024 * 1024" in script
    assert 'image/jpeg,image/png,image/webp' in page.text
    assert "PDF 與其他格式尚未開放" in script

def test_camera_or_photo_picker_return_restores_receipt_workspace_after_page_reload():
    with TestClient(app) as client:
        app_script = client.get("/static/app.js").text
        ocr_script = client.get("/static/local-receipt-ocr.js").text

    assert "RECEIPT_CAPTURE_RETURN_KEY" in app_script
    assert "readReceiptCaptureReturn()" in app_script
    assert "pendingReceiptReturn.familyId" in app_script
    assert "await showTransactions()" in app_script
    assert "window.prepareReceiptCaptureReturn" in ocr_script
    assert "window.clearReceiptCaptureReturn" in ocr_script
    assert 'addEventListener("cancel"' in ocr_script
    assert "window.__familyReceiptPhotoReturned = true" in ocr_script
    assert "不會上傳照片" in ocr_script or "照片不會傳送到伺服器或 Google" in ocr_script

def test_paper_einvoice_uses_full_frame_multi_qr_detection_and_local_pair_validation():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert '/static/local-receipt-ocr.js?v=20261216-01' in page.text
    assert 'id="local-receipt-invoice-scan"' in page.text
    assert 'id="local-receipt-invoice-video"' in page.text
    assert 'id="local-receipt-left-guide"' not in page.text
    assert 'id="local-receipt-right-guide"' not in page.text
    assert "鏡頭完整畫面辨識" in page.text
    assert "請將整張發票放入鏡頭畫面" in page.text

    assert "navigator.mediaDevices.getUserMedia" in script.text
    assert "function preferredRearCamera(devices, rememberedId = \"\", activeDeviceId = \"\")" in script.text
    assert "main|primary|standard|normal|主鏡頭" in script.text
    assert "back|rear|facing back|後置" in script.text
    assert "function isUltraWideCameraLabel(label)" in script.text
    assert "video.deviceId = { exact: deviceId }" in script.text
    assert 'id="local-receipt-invoice-camera-select"' in page.text
    assert 'id="local-receipt-invoice-zoom"' in page.text
    assert "getCapabilities?.()" in script.text
    assert "applyConstraints({ advanced: [{ zoom }] })" in script.text
    assert "function acceptInvoiceQrPayload(value)" in script.text
    assert "inspectTaiwanInvoiceQr(raw, null)" in script.text
    assert 'raw.startsWith("**")' in script.text
    assert "new api.BarcodeDetectorPolyfill({ formats: formats || [\"qr_code\"] })" in script.text
    assert "invoiceBarcodeDetector.detect(invoiceVideo)" in script.text
    assert "ZBAR_WASM_SRC" in script.text
    assert "BARCODE_POLYFILL_SRC" in script.text
    assert "const detected = await withTimeout(" in script.text
    assert "detector.detect(canvas)" in script.text
    assert "horizontal or vertical" in script.text or "orientation" in script.text
    assert "window.setInterval(scanInvoiceCameraFrame, 350)" in script.text
    assert "function configureInvoiceCameraTrack(track)" in script.text
    assert "advanced.zoom = Math.min(maxZoom, Math.max(minZoom, 1))" in script.text
    assert "INVOICE_CAMERA_STORAGE_KEY" in script.text
    assert "rememberInvoiceCameraId(invoiceCameraSelect.value)" in script.text
    assert "for (const code of detected || []) acceptInvoiceQrPayload(code.rawValue);" in script.text
    assert "(!invoiceLeftQrValue || !invoiceRightQrValue)" in script.text
    assert "async function captureAndDecodeInvoicePhoto()" in script.text
    capture_start = script.text.index("async function captureAndDecodeInvoicePhoto()")
    capture_end = script.text.index("async function createNativeInvoiceBarcodeDetector()", capture_start)
    capture_handler = script.text[capture_start:capture_end]
    assert "decodeLocalCodes(file, invoiceBarcodeDetector)" in capture_handler
    assert "const codes = await decodeInvoicePhotoWithJsQr(file)" not in capture_handler
    assert "本次讀到 " in capture_handler

    assert "const codes = await decodeInvoicePhotoWithJsQr(file)" in script.text
    assert "async function decodeInvoicePhotoWithJsQr(file)" in script.text
    assert "async function decodeInvoiceVideoFrameWithJsQr()" in script.text
    assert "let invoiceCaptureRequested = false" in script.text
    assert "let invoiceCaptureGeneration = 0" in script.text
    assert "scanGeneration !== invoiceCaptureGeneration" in script.text
    assert "if (!invoiceBarcodeDetector && !jsQrAvailable)" in script.text
    assert "The live scan callback owns invoiceScanBusy" in script.text
    assert "manual capture fallback" in script.text
    assert "void captureAndDecodeInvoicePhoto();" in script.text
    assert "目前只讀到商品明細" in script.text
    capture_start = script.text.index('invoiceCaptureButton?.addEventListener("click"')
    capture_end = script.text.index('invoiceStopButton?.addEventListener("click"', capture_start)
    assert "cameraInput.click()" not in script.text[capture_start:capture_end]
    assert "const fallbackCodes = await decodeInvoicePhotoWithJsQr(file)" in script.text
    assert "while (invoiceScanBusy && Date.now() - waitStarted < 2500)" not in script.text
    assert 'invoiceCaptureButton.textContent = "正在拍攝…"' in script.text
    assert 'setInvoiceScanStatus("已拍照，正在解析發票 QR Code…")' in script.text
    assert "if (!leftValue || isProcessing) return;" in script.text
    assert "if (invoiceCaptureRequested || scanGeneration !== invoiceCaptureGeneration) return;" in script.text
    assert "if (!invoiceCameraStream || invoiceScanBusy) return;" not in script.text
    assert 'invoiceCaptureButton.textContent = "正在拍攝…"' in script.text
    assert "#local-receipt-invoice-capture.is-capturing" in styles.text
    assert "完成掃描並檢視結果" in page.text
    assert 'aria-label="左側基本資料碼"' in page.text
    assert 'aria-label="右側商品明細碼"' in page.text
    assert "invoicePairWaitTimer" in script.text
    assert "invoiceLeftQrCandidate" in script.text
    assert "invoiceJsQrRegionIndex" in script.text
    assert "const maxEdge = 1440;" in script.text
    assert "inversionAttempts: \"dontInvert\"" in script.text
    assert "invoiceJsQrLastScanAt" in script.text
    assert "Math.ceil(frameWidth * 0.68)" in script.text
    assert "Math.ceil(frameHeight * 0.68)" in script.text
    assert "左側基本資料 QR 尚未成功辨識" in script.text
    assert "invoiceQrCompletionStarted" in script.text
    assert "繼續尋找商品明細 QR" in script.text
    assert "(!invoiceLeftQrValue || !invoiceRightQrValue)" in script.text
    assert 'id="local-receipt-invoice-capture"' in page.text
    assert "完成掃描並檢視結果" in page.text
    assert "MAX_BARCODE_IMAGE_EDGE = 2600" in script.text
    assert "target.scrollIntoView({ behavior: \"smooth\", block: \"start\" })" in script.text
    assert "reviewPanel && !reviewPanel.classList.contains(\"hidden\")" in script.text
    assert 'inversionAttempts: "attemptBoth"' in script.text
    assert "parseTaiwanInvoiceQr(leftValue, rightValue)" in script.text
    assert "handleInvoiceQrPair(codes)" in script.text



def test_invoice_scanner_stop_invalidates_pending_scan_and_keeps_live_jsqr_to_one_crop():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    stop_start = script.index("function stopInvoiceScanner(hidePanel = true)")
    stop_end = script.index("function captureInvoiceCameraFrame()", stop_start)
    stop_handler = script[stop_start:stop_end]
    assert "invoiceCaptureGeneration += 1;" in stop_handler
    assert "const streamToStop = invoiceCameraStream;" in stop_handler
    assert stop_handler.index("invoiceCameraStream = null;") < stop_handler.index("track.stop()")

    live_start = script.index("async function decodeInvoiceVideoFrameWithJsQr()")
    live_end = script.index("async function createLocalBarcodeDetector", live_start)
    live_decoder = script[live_start:live_end]
    assert "regions[invoiceJsQrRegionIndex % regions.length]" in live_decoder
    assert "for (const [x, y, regionWidth, regionHeight] of regions)" not in live_decoder
    assert "const maxEdge = 1440;" in live_decoder
    assert 'inversionAttempts: "dontInvert"' in live_decoder


def test_live_invoice_camera_stops_cleanly_and_keeps_receipt_photo_fallback():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")

    assert 'id="local-receipt-camera"' in page.text
    assert 'id="local-receipt-choose"' in page.text
    assert "一般收據：拍照辨識" in page.text
    assert "選擇照片／收據" in page.text
    assert "track.stop()" in script.text
    assert 'addEventListener("visibilitychange"' in script.text
    assert 'addEventListener("pagehide"' in script.text
    assert "相機權限未開啟" in script.text
    assert "不會上傳照片" in page.text or "照片不會傳送到伺服器或 Google" in script.text

def test_invoice_fallback_capture_uses_live_camera_stream_without_leaving_workspace():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    start = script.index('invoiceCaptureButton?.addEventListener("click"')
    end = script.index('invoiceStopButton?.addEventListener("click"', start)
    handler = script[start:end]

    assert "captureAndDecodeInvoicePhoto()" in handler
    assert "cameraInput.click()" not in handler
    assert "android/ios camera app" in handler.lower()



def test_receipt_review_shows_field_level_data_sources_and_manual_edits():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")
        parser = client.get("/static/local-receipt-parser.js")

    assert page.status_code == 200
    for field in ("merchant", "amount", "date", "invoice-number"):
        assert f'id="local-receipt-{field}-source"' in page.text
    assert "fieldSources" in parser.text
    assert 'merchant: extractMerchant(sourceText) ? "ocr" : "none"' in parser.text
    assert 'date: qr && qr.date ? "qr"' in parser.text
    assert 'amount: qr && qr.totalAmount ? "qr"' in parser.text
    assert "function receiptSourceLabel(source)" in script.text
    assert "來源：發票 QR Code" in script.text
    assert "照片文字辨識候選，請核對" in script.text
    assert 'setReviewSource(field, "manual")' in script.text



def test_receipt_import_merges_into_new_transaction_draft_without_resetting_it():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    start = script.index("function fillTransactionForm()")
    end = script.index("function disposeLocalReceiptSession()", start)
    handler = script[start:end]

    assert "window.resetTransactionForm()" not in handler
    assert "editingExistingTransaction" in handler
    assert "請先儲存或取消這次修改" in handler
    assert "if (amount && !amountField.value.trim())" in handler
    assert "if (date && !transactionDateWasEdited)" in handler
    assert "if (invoiceNumber && !referenceField.value.trim())" in handler
    assert "if (merchant && !descriptionField.value.trim())" in handler
    assert "purchaseItemsList.children.length === 0" in handler
    assert "本次只補入空白欄位" in handler


def test_receipt_import_tracks_manual_date_edits_and_resets_tracking_for_new_drafts():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    assert 'transactionForm?.addEventListener("reset"' in script
    assert 'transactionDateField?.addEventListener("input"' in script
    assert 'transactionDateField?.addEventListener("change"' in script
    assert "transactionDateWasEdited = false" in script
    assert "transactionDateWasEdited = true" in script



def test_receipt_field_source_labels_have_consistent_mobile_readable_style():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css")

    assert '/static/local-receipt-ocr.js?v=20261216-01' in page.text
    assert ".local-receipt-field-source" in styles.text
    assert "overflow-wrap:anywhere" in styles.text



def test_unsaved_transaction_form_is_protected_when_closing_or_restarting():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    assert "let transactionFormTouched = false" in script
    assert "function transactionFormHasUnsavedChanges()" in script
    assert 'transactionFormElement?.addEventListener("input"' in script
    assert 'transactionFormElement?.addEventListener("change"' in script
    assert 'transactionFormElement?.addEventListener("reset"' in script
    assert 'confirmDiscardTransactionForm("收起")' in script
    assert 'confirmDiscardTransactionForm("放棄目前內容並開始新增")' in script
    assert 'confirmDiscardTransactionForm("取消")' in script
    assert "window.confirm(\"收支表單還有尚未儲存的內容" in script


def test_family_switch_cannot_reuse_open_transaction_form_from_previous_family():
    with TestClient(app) as client:
        script = client.get("/static/app.js").text

    start = script.index('card.addEventListener("click",async()=>{')
    end = script.index('await refreshFamilyNavigationPermissions();', start)
    handler = script[start:end]

    assert "selectedFamilyId !== family.family_id" in handler
    assert "transactionFormHasUnsavedChanges()" in handler
    assert "切換家庭會清除這些內容" in handler
    assert handler.index("resetTransactionForm();") < handler.index("selectedFamilyId=family.family_id;")



def test_paper_einvoice_live_scanner_has_timeouts_and_keeps_jsqr_fallback_available():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")

    assert page.status_code == 200
    assert script.status_code == 200
    assert "/static/local-receipt-ocr.js?v=20261216-01" in page.text
    assert "const SCRIPT_LOAD_TIMEOUT_MS = 7000;" in script.text
    assert "const DETECTOR_TIMEOUT_MS = 1800;" in script.text
    assert "function withTimeout(promise, timeoutMs, message)" in script.text
    assert "下載本機辨識程式逾時" in script.text
    assert "invoiceBarcodeDetector.detect(invoiceVideo)" in script.text
    assert "DETECTOR_TIMEOUT_MS" in script.text
    assert "detector.detect(canvas)" in script.text
    assert "await withTimeout(" in script.text
    assert "Start the camera immediately while the optional decoders load in parallel." in script.text
    startup = script.text[
        script.text.index("async function startInvoiceScanner()"):
        script.text.index('invoiceScanButton?.addEventListener("click"', script.text.index("async function startInvoiceScanner()"))
    ]
    assert startup.index('await applyInvoiceCamera("")') < startup.index("await Promise.all([detectorPromise, jsQrPromise])")
    assert "for (const code of fallbackCodes) acceptInvoiceQrPayload(code.value);" in script.text
    assert "尚未讀到發票基本 QR Code" in script.text


def test_general_receipt_button_opens_fullscreen_live_camera_with_fixed_capture_controls():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert 'id="local-receipt-live-camera"' in page.text
    assert 'id="local-receipt-live-video"' in page.text
    assert 'id="local-receipt-live-capture"' in page.text
    assert 'id="local-receipt-live-close"' in page.text
    assert 'id="local-receipt-live-gallery"' in page.text
    assert 'id="local-receipt-live-camera-select"' in page.text

    assert "cameraButton.addEventListener(\"click\", startLiveReceiptCamera)" in script.text
    assert "navigator.mediaDevices?.getUserMedia" in script.text
    assert "preferredRearCamera(" in script.text
    assert "getRememberedReceiptCameraId()" in script.text
    assert "RECEIPT_CAMERA_STORAGE_KEY" in script.text
    assert "configureInvoiceCameraTrack(activeTrack)" in script.text
    assert "liveCameraSelect?.addEventListener(\"change\"" in script.text
    assert 'capabilities.focusMode.includes("continuous")' in script.text
    assert "liveCameraVideo.srcObject = liveReceiptStream" in script.text
    assert "await liveCameraVideo.play()" in script.text
    assert "canvas.toBlob(" in script.text
    assert 'new File([blob], "receipt-" + Date.now() + ".jpg"' in script.text
    assert "handleFile(file)" in script.text
    assert "await stopLiveReceiptCamera()" in script.text
    assert 'event.key === "Escape"' in script.text
    assert "document.hidden && liveReceiptStream" in script.text

    assert ".local-receipt-live-camera{position:fixed;inset:0" in styles.text
    assert ".local-receipt-live-actions button{min-height:58px" in styles.text
    assert ".local-receipt-live-camera-picker select" in styles.text
    assert "receipt-camera-open" in styles.text


def test_einvoice_camera_is_fullscreen_with_live_left_right_status_and_fixed_finish_action():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert 'id="local-receipt-invoice-camera" class="local-receipt-invoice-camera hidden" role="dialog" aria-modal="true"' in page.text
    for element_id in (
        "local-receipt-invoice-left-card",
        "local-receipt-invoice-left-state",
        "local-receipt-invoice-right-card",
        "local-receipt-invoice-right-state",
        "local-receipt-invoice-left-raw",
        "local-receipt-invoice-right-raw",
        "local-receipt-qr-diagnostics",
        "local-receipt-review-left-qr",
        "local-receipt-review-right-qr",
    ):
        assert f'id="{element_id}"' in page.text
    assert "完成掃描並檢視結果" in page.text
    assert "invoice-camera-open" in script.text
    assert "renderInvoiceQrProgress()" in script.text
    assert "function renderQrDiagnostics(codeResults)" in script.text
    assert 'data-qr-copy-side="left"' in page.text
    assert 'data-qr-copy-side="right"' in page.text
    assert "navigator.clipboard?.writeText" in script.text
    assert "inspectTaiwanInvoiceQr(raw, null)" in script.text
    assert "格式未通過" in script.text
    assert "target.scrollIntoView({ behavior: \"smooth\", block: \"start\" })" in script.text
    assert ".local-receipt-invoice-camera{position:fixed;inset:0" in styles.text
    assert ".local-receipt-invoice-camera-stage video" in styles.text
    assert ".local-receipt-invoice-status-board" in styles.text
    assert "body.invoice-camera-open{overflow:hidden}" in styles.text


def test_invoice_camera_cancel_and_finish_buttons_have_separate_behaviors():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    capture_start = script.index('invoiceCaptureButton?.addEventListener("click"')
    stop_start = script.index('invoiceStopButton?.addEventListener("click"', capture_start)
    visibility_start = script.index('document.addEventListener("visibilitychange"', stop_start)
    finish_handler = script[capture_start:stop_start]
    cancel_handler = script[stop_start:visibility_start]
    assert "void captureAndDecodeInvoicePhoto();" in finish_handler
    assert "stopInvoiceScanner();" in cancel_handler
    assert "取消電子發票掃描" in cancel_handler
    assert "handleFile(file, codes)" in script


def test_partial_invoice_qr_is_accepted_with_an_explicit_integrity_warning():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text
        page = client.get("/").text

    assert "invoiceLeftQrInspection" in script
    assert "資料可讀・驗證資訊缺漏" in script
    assert "qrFormatComplete === false" in script
    assert "商品小計與發票總額一致" in script
    assert "/static/local-receipt-ocr.js?v=20261216-01" in page


def test_einvoice_qr_completion_opens_review_without_creating_or_ocring_a_photo():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text

    start = script.index("async function completeInvoiceQrScan()")
    end = script.index("function acceptInvoiceQrPayload(", start)
    handler = script[start:end]
    assert "handleInvoiceQrPair(codes)" in handler
    assert "captureInvoiceCameraFrame" not in handler
    assert "handleFile(" not in handler
    assert "未擷取照片，也未執行照片 OCR" in script
    assert "function handleInvoiceQrPair(codes, options = {})" in script




def test_invoice_merchant_name_is_manual_and_official_tax_lookup_is_linked():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js").text
        page = client.get("/").text
        parser = client.get("/static/local-receipt-parser.js").text

    assert "sellerTaxId" in parser
    assert 'id="local-receipt-seller-tax-id"' in page
    assert "QR Code 不含商家名稱，請核對或自行填寫" in page
    assert "https://www.etax.nat.gov.tw/etwmain/online-service/publicity-inquiry/taxation-registration" in page
    assert 'bindManualReviewSource(merchantInput, "merchant")' in script
    assert "lookupMerchantNameByTaxId" not in script
    assert "handleInvoiceQrPair(codes)" in script



def test_invoice_review_hides_optional_sections_until_requested():
    with TestClient(app) as client:
        page = client.get("/")
        styles = client.get("/static/styles.css")
        script = client.get("/static/local-receipt-ocr.js")

    assert page.status_code == 200
    assert '<details id="local-receipt-qr-diagnostics"' in page.text
    assert '<details class="local-receipt-review-extra">' in page.text
    assert '<details class="local-receipt-items-details">' in page.text
    assert 'id="local-receipt-items-summary"' in page.text
    assert 'class="field local-receipt-merchant-field"' in page.text
    assert "const target = reviewPanel" in script.text
    assert "#local-receipt-workspace>.form-actions" in styles.text
    assert "position:sticky" in styles.text



def test_einvoice_qr_review_uses_carrier_style_detail_screen():
    with TestClient(app) as client:
        page = client.get("/")
        parser = client.get("/static/local-receipt-parser.js")
        script = client.get("/static/local-receipt-ocr.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert parser.status_code == 200
    assert script.status_code == 200
    assert styles.status_code == 200
    assert '/static/local-receipt-parser.js?v=20261201-3' in page.text
    assert '/static/local-receipt-ocr.js?v=20261216-01' in page.text
    assert 'id="local-receipt-invoice-detail"' in page.text
    assert 'id="local-receipt-display-merchant"' in page.text
    assert 'id="local-receipt-display-period"' in page.text
    assert 'id="local-receipt-display-random-code"' in page.text
    assert 'id="local-receipt-display-items"' in page.text
    assert 'id="local-receipt-invoice-edit"' in page.text
    assert "randomCode: qr && qr.randomCode" in parser.text
    assert "merchant_address" in script.text
    assert "renderInvoiceDetail(parsedFields)" in script.text
    assert ".invoice-detail-view" in styles.text
    assert ".invoice-detail-item-total" in styles.text



def test_partial_qr_warning_is_not_hidden_by_matching_item_total():
    with TestClient(app) as client:
        script = client.get("/static/local-receipt-ocr.js")
        page = client.get("/")
    assert page.status_code == 200
    assert script.status_code == 200
    assert '/static/local-receipt-ocr.js?v=20261216-01' in page.text
    assert "integrityMessages.push(\"✓ 商品明細小計與發票總額一致\")" in script.text
    assert "for (const warning of qrWarnings)" in script.text
    assert "QR 備援讀取・請核對" in script.text
    assert "fields.qrFormatComplete === false" in script.text
    assert "讀取到的商品筆數與 QR 宣告筆數不同" in script.text



def test_paper_receipt_uses_compact_detail_card_and_requires_item_confirmation():
    with TestClient(app) as client:
        page = client.get("/")
        parser = client.get("/static/local-receipt-parser.js")
        script = client.get("/static/local-receipt-ocr.js")

    assert page.status_code == 200
    assert parser.status_code == 200
    assert script.status_code == 200
    assert 'id="local-receipt-invoice-detail"' in page.text
    assert "const showDetail = Boolean(fields && (isElectronicInvoice || detailType !== \"unknown\"));" in script.text
    assert 'appbarTitle.textContent = isElectronicInvoice' in script.text
    assert 'fields.itemsRequireReview ? "完成核對" : "完成修正"' in script.text
    assert "照片 OCR 商品候選" in script.text
    assert 'fields.itemsReviewed = !fields.itemsRequireReview;' in script.text
    assert 'if (parsedFields?.itemsRequireReview && !parsedFields.itemsReviewed)' in script.text
    assert "allowStructuredItems" in script.text
    assert "function extractReceiptItems(text)" in parser.text
    assert "itemsRequireReview: !qr && ocrItems.length > 0" in parser.text
    assert "照片 OCR 商品明細仍是候選資料" in script.text or "照片 OCR 商品候選" in script.text


def test_carrier_invoice_card_can_correct_items_before_import():
    with TestClient(app) as client:
        page = client.get("/")
        script = client.get("/static/local-receipt-ocr.js")
        styles = client.get("/static/styles.css")

    assert page.status_code == 200
    assert script.status_code == 200
    assert styles.status_code == 200
    assert '/static/local-receipt-ocr.js?v=20261216-01' in page.text
    assert '/static/styles.css?v=20261208-01' in page.text
    assert 'id="local-receipt-item-edit-toggle"' in page.text
    assert 'id="local-receipt-item-editor-list"' in page.text
    assert 'id="local-receipt-item-add"' in page.text
    assert "function renderInvoiceItemEditor(items)" in script.text
    assert "function syncInvoiceItemEdits()" in script.text
    assert "parsedFields.items = result.items" in script.text
    assert "parsedFields.itemsTotalMatches" in script.text
    assert 'invoiceItemEditToggle.textContent = invoiceItemEditorIsOpen()' in script.text
    assert 'if (invoiceItemEditorIsOpen() && !syncInvoiceItemEdits())' in script.text
    assert "hasDeclaredItemCount && parsedFields.itemsComplete" in script.text
    assert "window.setTransactionPurchaseItems" in script.text
    assert "{ autoAmount: false }" in script.text
    assert ".invoice-detail-item-edit-row" in styles.text
    assert "商品總額不會自動變更" in page.text or "發票總額不會自動變更" in page.text
