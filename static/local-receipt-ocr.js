(() => {
  "use strict";

  const TESSERACT_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js";
  const JSQR_SRC = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js";
  // ZBar WASM + BarcodeDetector polyfill: multi-QR detection with 0/90/180/270-degree orientation support.
  const ZBAR_WASM_SRC = "https://cdn.jsdelivr.net/npm/@undecaf/zbar-wasm@0.9.15/dist/index.js";
  const BARCODE_POLYFILL_SRC = "https://cdn.jsdelivr.net/npm/@undecaf/barcode-detector-polyfill@0.9.23/dist/index.js";
  const LANGUAGE_PATH = "https://tessdata.projectnaptha.com/4.0.0";
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_BARCODE_IMAGE_EDGE = 2600;
  const MAX_OCR_IMAGE_EDGE = 2600;
  const INVOICE_CAMERA_STORAGE_KEY = "family_invoice_preferred_rear_camera_v1";
  const RECEIPT_CAMERA_STORAGE_KEY = "family_receipt_preferred_main_camera_v1";
  const SCRIPT_LOAD_TIMEOUT_MS = 7000;
  const DETECTOR_TIMEOUT_MS = 1800;
  const OPTIONAL_DETECTOR_TIMEOUT_MS = 5000;

  const $ = (id) => document.getElementById(id);
  const cameraButton = $("local-receipt-camera");
  const chooseButton = $("local-receipt-choose");
  const invoiceScanButton = $("local-receipt-invoice-scan");
  const invoiceCameraPanel = $("local-receipt-invoice-camera");
  const invoiceVideo = $("local-receipt-invoice-video");
  const invoiceScanStatus = $("local-receipt-invoice-scan-status");
  const invoiceLeftCard = $("local-receipt-invoice-left-card");
  const invoiceLeftState = $("local-receipt-invoice-left-state");
  const invoiceLeftDetail = $("local-receipt-invoice-left-detail");
  const invoiceRightCard = $("local-receipt-invoice-right-card");
  const invoiceRightState = $("local-receipt-invoice-right-state");
  const invoiceRightDetail = $("local-receipt-invoice-right-detail");
  const invoiceLeftRawContent = $("local-receipt-invoice-left-raw");
  const invoiceRightRawContent = $("local-receipt-invoice-right-raw");
  const qrDiagnosticsPanel = $("local-receipt-qr-diagnostics");
  const reviewLeftQrContent = $("local-receipt-review-left-qr");
  const reviewRightQrContent = $("local-receipt-review-right-qr");
  const invoiceStopButton = $("local-receipt-invoice-stop");
  const invoiceCaptureButton = $("local-receipt-invoice-capture");
  const invoiceCameraSelect = $("local-receipt-invoice-camera-select");
  const invoiceZoomControl = $("local-receipt-invoice-zoom");
  const invoiceZoomValue = $("local-receipt-invoice-zoom-value");
  const cameraInput = $("local-receipt-camera-input");
  const liveCameraPanel = $("local-receipt-live-camera");
  const liveCameraVideo = $("local-receipt-live-video");
  const liveCameraStatus = $("local-receipt-live-status");
  const liveCameraCapture = $("local-receipt-live-capture");
  const liveCameraClose = $("local-receipt-live-close");
  const liveCameraGallery = $("local-receipt-live-gallery");
  const liveCameraSelect = $("local-receipt-live-camera-select");
  let liveReceiptStream = null;
  let liveReceiptDeviceId = "";
  const fileInput = $("local-receipt-file-input");
  const status = $("local-receipt-status");
  const workspace = $("local-receipt-workspace");
  const preview = $("local-receipt-preview");
  const progressBar = $("local-receipt-progress-bar");
  const textArea = $("local-receipt-text");
  const candidates = $("local-receipt-candidates");
  const fillButton = $("local-receipt-fill");
  const clearButton = $("local-receipt-clear");
  const receiptTypeSelect = $("local-receipt-type");
  const receiptTypeReviewSelect = $("local-receipt-type-review");
  const receiptTypeSelects = [receiptTypeSelect, receiptTypeReviewSelect].filter(Boolean);
  const reviewPanel = $("local-receipt-review");
  const merchantInput = $("local-receipt-merchant");
  const amountInput = $("local-receipt-amount");
  const dateInput = $("local-receipt-date");
  const invoiceNumberInput = $("local-receipt-invoice-number");
  const sellerTaxIdInput = $("local-receipt-seller-tax-id");
  const buyerTaxIdInput = $("local-receipt-buyer-tax-id");
  const itemsInput = $("local-receipt-items");
  const reviewHint = $("local-receipt-review-hint");
  const invoiceDetailView = $("local-receipt-invoice-detail");
  const invoiceEditDetails = $("local-receipt-invoice-edit");
  const invoiceEditSummary = $("local-receipt-invoice-edit-summary");
  const invoiceItemEditToggle = $("local-receipt-item-edit-toggle");
  const invoiceItemEditor = $("local-receipt-item-editor");
  const invoiceItemEditorList = $("local-receipt-item-editor-list");
  const invoiceItemEditorError = $("local-receipt-item-editor-error");
  const invoiceItemEditorTotal = $("local-receipt-item-editor-total");
  const invoiceItemAddButton = $("local-receipt-item-add");
  const reviewSourceHints = {
    merchant: $("local-receipt-merchant-source"),
    amount: $("local-receipt-amount-source"),
    date: $("local-receipt-date-source"),
    invoiceNumber: $("local-receipt-invoice-number-source")
  };

  if (!cameraButton || !chooseButton || !cameraInput || !fileInput || !window.FamilyReceiptParser) return;

  let workerPromise = null;
  let worker = null;
  let activeFile = null;
  let previewUrl = null;
  let parsedFields = null;
  let merchantAddress = "";
  let isProcessing = false;
  let invoiceCameraStream = null;
  let invoiceCameraDeviceId = "";
  let invoiceCameraTrack = null;
  let invoiceBarcodeDetector = null;
  let invoiceScanTimer = null;
  let invoiceScanBusy = false;
  let invoiceCaptureRequested = false;
  let pendingInvoiceCameraCapture = false;
  let invoiceCaptureGeneration = 0;
  let invoiceScanStartedAt = 0;
  let invoiceNoCodeHintAt = 0;
  let invoiceLeftQrValue = null;
  let invoiceRightQrValue = null;
  let invoiceLeftQrCandidate = null;
  let invoiceLeftQrError = "";
  let invoiceLeftQrInspection = null;
  let invoiceJsQrLastScanAt = 0;
  let invoiceJsQrRegionIndex = 0;
  let invoicePairWaitTimer = null;
  let invoiceQrCompletionStarted = false;
  const invoiceScanCanvas = document.createElement("canvas");

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function setBusy(busy) {
    isProcessing = busy;
    cameraButton.disabled = busy;
    chooseButton.disabled = busy;
    invoiceScanButton.disabled = busy || Boolean(invoiceCameraStream);
    invoiceStopButton.disabled = busy || !invoiceCameraStream;
    if (invoiceCaptureButton) invoiceCaptureButton.disabled = busy || !invoiceCameraStream;
    fillButton.disabled = busy || !hasReviewData() ||
      Boolean(parsedFields?.itemsRequireReview && !parsedFields.itemsReviewed);
    clearButton.disabled = busy;
  }

  function withTimeout(promise, timeoutMs, message) {
    return new Promise((resolve, reject) => {
      const timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
      Promise.resolve(promise).then(
        (value) => {
          window.clearTimeout(timeoutId);
          resolve(value);
        },
        (error) => {
          window.clearTimeout(timeoutId);
          reject(error);
        }
      );
    });
  }

  function loadScript(src, globalName) {
    const readyValue = () => globalName ? window[globalName] : true;
    if (globalName && readyValue()) return Promise.resolve(readyValue());
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeoutId) window.clearTimeout(timeoutId);
        callback(value);
      };
      const timeoutError = () => new Error("下載本機辨識程式逾時（" +
        Math.round(SCRIPT_LOAD_TIMEOUT_MS / 1000) + " 秒）。請確認網路後重試，或使用拍照備援。");
      const existing = document.querySelector('script[data-local-receipt-src="' + src + '"]');
      if (existing) {
        if (existing.dataset.localReceiptLoaded === "true") {
          const value = readyValue();
          value ? finish(resolve, value) : finish(reject, new Error("辨識程式載入後無法啟動"));
          return;
        }
        timeoutId = window.setTimeout(() => finish(reject, timeoutError()), SCRIPT_LOAD_TIMEOUT_MS);
        existing.addEventListener("load", () => {
          const value = readyValue();
          value ? finish(resolve, value) : finish(reject, new Error("辨識程式載入後無法啟動"));
        }, { once: true });
        existing.addEventListener("error", () => finish(
          reject, new Error("無法下載本機辨識程式，請確認網路連線後重試")
        ), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.localReceiptSrc = src;
      timeoutId = window.setTimeout(() => {
        script.remove();
        finish(reject, timeoutError());
      }, SCRIPT_LOAD_TIMEOUT_MS);
      script.onload = () => {
        script.dataset.localReceiptLoaded = "true";
        const value = readyValue();
        value ? finish(resolve, value) : finish(reject, new Error("辨識程式載入後無法啟動"));
      };
      script.onerror = () => {
        script.remove();
        finish(reject, new Error("無法下載本機辨識程式，請確認網路連線後重試"));
      };
      document.head.appendChild(script);
    });
  }

  async function getWorker() {
    if (worker) return worker;
    if (!workerPromise) {
      workerPromise = (async () => {
        setStatus("第一次使用：正在下載本機辨識引擎與繁體中文模型。這是程式／模型下載，不會上傳照片，也不會呼叫付費 OCR API。");
        const tesseract = await loadScript(TESSERACT_SRC, "Tesseract");
        const created = await tesseract.createWorker(["chi_tra", "eng"], 1, {
          langPath: LANGUAGE_PATH,
          cacheMethod: "write",
          gzip: true,
          logger: (message) => {
            if (message && typeof message.progress === "number") {
              const percent = Math.max(0, Math.min(100, Math.round(message.progress * 100)));
              progressBar.style.width = percent + "%";
              if (message.status) setStatus("本機辨識準備中：" + message.status + "（" + percent + "%）");
            } else if (message && message.status) {
              setStatus("本機辨識準備中：" + message.status);
            }
          }
        });
        worker = created;
        return created;
      })().catch((error) => {
        workerPromise = null;
        worker = null;
        throw error;
      });
    }
    return workerPromise;
  }

  function validDate(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
  }

  function extractCandidates(text) {
    let date = null;
    let match = text.match(/(?:^|[^\d])(20\d{2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{1,2})(?!\d)/);
    if (match) date = validDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (!date) {
      match = text.match(/(?:民國\s*)?(\d{2,3})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/);
      if (match) date = validDate(Number(match[1]) + 1911, Number(match[2]), Number(match[3]));
    }

    const amountPattern = /(?:總計|合計|應付(?:金額)?|實付(?:金額)?|實收(?:金額)?|付款金額|消費金額|總金額|總額|金額|TOTAL|NT\s*\$)\s*[：:=]?\s*(?:(?:NTD|TWD|NT\s*\$)\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
    const amountMatches = Array.from(text.matchAll(amountPattern));
    let amount = null;
    if (amountMatches.length) {
      const raw = amountMatches[amountMatches.length - 1][1].replace(/,/g, "");
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0) amount = value.toFixed(2).replace(/\.00$/, "");
    }

    const invoiceMatch = text.match(/\b([A-Z]{2})[\s-]?(\d{8})\b/i);
    return {
      amount,
      date,
      invoiceNumber: invoiceMatch ? invoiceMatch[1].toUpperCase() + invoiceMatch[2] : null
    };
  }

  async function loadImageCanvas(file, maxEdge = MAX_BARCODE_IMAGE_EDGE) {
    const image = typeof createImageBitmap === "function"
      ? await createImageBitmap(file)
      : await new Promise((resolve, reject) => {
          const imageElement = new Image();
          const temporaryUrl = URL.createObjectURL(file);
          imageElement.onload = () => {
            URL.revokeObjectURL(temporaryUrl);
            resolve(imageElement);
          };
          imageElement.onerror = () => {
            URL.revokeObjectURL(temporaryUrl);
            reject(new Error("無法讀取照片"));
          };
          imageElement.src = temporaryUrl;
        });

    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("目前瀏覽器無法處理照片，請改用其他瀏覽器。");
    context.drawImage(image, 0, 0, width, height);
    if (typeof image.close === "function") image.close();
    return canvas;
  }


  // Single-QR still-image fallback. It is independent of the live multi-QR/WASM
  // detector, so a failed or stalled video detector cannot block the capture button.
  async function decodeInvoicePhotoWithJsQr(file) {
    const jsQR = await loadScript(JSQR_SRC, "jsQR");
    const sourceCanvas = await loadImageCanvas(file, MAX_BARCODE_IMAGE_EDGE);
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;
    const regionWidth = Math.ceil(width * 0.65);
    const regionHeight = Math.ceil(height * 0.65);
    const regions = [
      [0, 0, width, height],
      ...[0, 0.175, 0.35].map((ratio) => [Math.floor(width * ratio), 0, Math.min(regionWidth, width - Math.floor(width * ratio)), height]),
      ...[0, 0.175, 0.35].map((ratio) => [0, Math.floor(height * ratio), width, Math.min(regionHeight, height - Math.floor(height * ratio))])
    ];
    const results = [];
    for (const [x, y, regionWidth, regionHeight] of regions) {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 2200 / Math.max(regionWidth, regionHeight));
      canvas.width = Math.max(1, Math.round(regionWidth * scale));
      canvas.height = Math.max(1, Math.round(regionHeight * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) continue;
      context.drawImage(
        sourceCanvas,
        x, y, regionWidth, regionHeight,
        0, 0, canvas.width, canvas.height
      );
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(
        imageData.data,
        imageData.width,
        imageData.height,
        { inversionAttempts: "attemptBoth" }
      );
      const value = String(decoded?.data || "").trim();
      if (value && !results.some((item) => item.value === value)) {
        results.push({ format: "QR Code", value });
      }
    }
    return results;
  }

  async function decodeInvoiceVideoFrameWithJsQr() {
    if (!invoiceVideo?.videoWidth || !invoiceVideo?.videoHeight) return [];
    const jsQR = await loadScript(JSQR_SRC, "jsQR");
    // Live scanning intentionally uses a smaller frame and exactly one crop per
    // pass. Repeated full-resolution jsQR passes block the main thread on phones,
    // making the Stop button appear frozen.
    const maxEdge = 1440;
    const width = invoiceVideo.videoWidth;
    const height = invoiceVideo.videoHeight;
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    invoiceScanCanvas.width = Math.max(1, Math.round(width * scale));
    invoiceScanCanvas.height = Math.max(1, Math.round(height * scale));
    const context = invoiceScanCanvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("目前瀏覽器無法讀取相機畫面。");
    context.drawImage(invoiceVideo, 0, 0, invoiceScanCanvas.width, invoiceScanCanvas.height);

    // Try the left side first because that is the denser basic invoice QR.
    // Each timer tick examines one overlapping window; subsequent ticks rotate
    // through the right, full-frame, top and bottom views without long UI stalls.
    const frameWidth = invoiceScanCanvas.width;
    const frameHeight = invoiceScanCanvas.height;
    const regionWidth = Math.ceil(frameWidth * 0.68);
    const regionHeight = Math.ceil(frameHeight * 0.68);
    const regions = [
      [0, 0, regionWidth, frameHeight],
      [frameWidth - regionWidth, 0, regionWidth, frameHeight],
      [0, 0, frameWidth, frameHeight],
      [0, 0, frameWidth, regionHeight],
      [0, frameHeight - regionHeight, frameWidth, regionHeight]
    ];
    const region = regions[invoiceJsQrRegionIndex % regions.length];
    invoiceJsQrRegionIndex += 1;
    const imageData = context.getImageData(region[0], region[1], region[2], region[3]);
    const decoded = jsQR(
      imageData.data,
      imageData.width,
      imageData.height,
      { inversionAttempts: "dontInvert" }
    );
    const value = String(decoded?.data || "").trim();
    return value ? [{ value, format: "QR Code" }] : [];
  }

  async function createLocalBarcodeDetector(formats) {
    // Prefer a browser-native detector so a blocked CDN cannot delay camera startup.
    if (typeof window.BarcodeDetector === "function") {
      try {
        const supported = typeof window.BarcodeDetector.getSupportedFormats === "function"
          ? await window.BarcodeDetector.getSupportedFormats()
          : (formats || ["qr_code"]);
        const selected = (formats || ["qr_code"]).filter((format) => supported.includes(format));
        if (selected.length) return new window.BarcodeDetector({ formats: selected });
      } catch (_error) {
        // Continue to the local polyfill or jsQR fallback.
      }
    }

    // Optional multi-QR ZBar support; callers apply a strict startup timeout.
    try {
      await loadScript(ZBAR_WASM_SRC, null);
      const api = await loadScript(BARCODE_POLYFILL_SRC, "barcodeDetectorPolyfill");
      if (api && typeof api.BarcodeDetectorPolyfill === "function") {
        return new api.BarcodeDetectorPolyfill({ formats: formats || ["qr_code"] });
      }
    } catch (_error) {
      // The camera can still scan with the single-QR jsQR fallback.
    }
    return null;
  }

  async function decodeLocalCodes(file, preferredDetector = null, strict = false) {
    const found = [];
    const addCode = (value, format, side = null) => {
      if (!value) return;
      const existing = found.find((item) => item.value === value);
      if (existing) {
        if (side && !existing.side) existing.side = side;
        return;
      }
      found.push({ format: format || "條碼", value: value, side: side });
    };

    try {
      const canvas = await loadImageCanvas(file, MAX_BARCODE_IMAGE_EDGE);
      const desiredFormats = ["qr_code", "code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "itf"];
      const detector = preferredDetector || await createLocalBarcodeDetector(desiredFormats);
      if (detector) {
        try {
          const detected = await withTimeout(
            detector.detect(canvas),
            DETECTOR_TIMEOUT_MS,
            "多 QR 辨識逾時，改用單 QR 備援。"
          );
          for (const code of detected || []) {
            const format = code.format === "qr_code" ? "QR Code" : (code.format || "條碼");
            addCode(code.rawValue, format);
          }
        } catch (error) {
          if (strict) throw error;
          // A single decoder failure should not prevent trying the local fallback.
        }
      }

      // Robust still-photo fallback: scan the full image and overlapping regions.
      // This is especially useful when a phone camera captures the invoice at an angle
      // or when one of the two printed QR codes is much smaller than the other.
      if (found.filter((item) => item.format === "QR Code" || item.format === "qr_code").length < 2) {
        const fallbackCodes = await decodeInvoicePhotoWithJsQr(file);
        for (const item of fallbackCodes) addCode(item.value, item.format || "QR Code", item.side || null);
      }
    } catch (error) {
      if (strict) throw error;
      // OCR can still proceed when the optional local barcode decoder is unavailable.
    }
    return found;
  }

  function renderInvoiceQrProgress() {
    const leftIsPartial = Boolean(invoiceLeftQrValue && invoiceLeftQrInspection && !invoiceLeftQrInspection.complete);
    if (invoiceLeftCard) invoiceLeftCard.dataset.state = leftIsPartial ? "warning" : (invoiceLeftQrValue ? "success" : (invoiceLeftQrCandidate ? "error" : "waiting"));
    if (invoiceLeftState) invoiceLeftState.textContent = leftIsPartial
      ? "資料可讀・驗證資訊缺漏"
      : (invoiceLeftQrValue ? "格式完整・已讀取" : (invoiceLeftQrCandidate ? "格式未通過" : "等待辨識"));
    if (invoiceLeftDetail) invoiceLeftDetail.textContent = invoiceLeftQrValue
      ? (invoiceLeftQrInspection?.message || "發票號碼、日期與金額欄位可解析")
      : (invoiceLeftQrError || "發票號碼、日期、金額與統編");
    if (invoiceRightCard) invoiceRightCard.dataset.state = invoiceRightQrValue ? "success" : "waiting";
    if (invoiceRightState) invoiceRightState.textContent = invoiceRightQrValue ? "已讀取商品明細" : "等待辨識";
    if (invoiceRightDetail) invoiceRightDetail.textContent = invoiceRightQrValue ? "已取得右側商品明細內容" : "商品名稱、數量與單價";
    if (invoiceLeftRawContent) invoiceLeftRawContent.textContent = invoiceLeftQrValue || invoiceLeftQrCandidate || "尚未讀取左側 QR Code。";
    if (invoiceRightRawContent) invoiceRightRawContent.textContent = invoiceRightQrValue || "尚未讀取右側 QR Code.";
  }

  function setInvoiceScanStatus(message, isError = false) {
    if (!invoiceScanStatus) return;
    invoiceScanStatus.textContent = message;
    invoiceScanStatus.classList.toggle("error", isError);
  }

  function stopInvoiceScanner(hidePanel = true) {
    document.body.classList.remove("invoice-camera-open");
    // Invalidate any in-flight detector/photo operation before releasing the camera.
    // Its promise continuation must not restart scanning or overwrite the stopped state.
    invoiceCaptureGeneration += 1;
    if (invoicePairWaitTimer) {
      window.clearTimeout(invoicePairWaitTimer);
      invoicePairWaitTimer = null;
    }
    if (invoiceScanTimer) {
      window.clearInterval(invoiceScanTimer);
      invoiceScanTimer = null;
    }
    invoiceScanBusy = false;
    const streamToStop = invoiceCameraStream;
    invoiceCameraStream = null;
    if (streamToStop) {
      streamToStop.getTracks().forEach((track) => track.stop());
    }
    invoiceCameraTrack = null;
    if (invoiceCameraSelect) invoiceCameraSelect.disabled = true;
    if (invoiceZoomControl) { invoiceZoomControl.disabled = true; invoiceZoomControl.value = "1"; }
    if (invoiceZoomValue) invoiceZoomValue.textContent = "1.0×";
    if (invoiceVideo) {
      invoiceVideo.pause();
      invoiceVideo.srcObject = null;
    }
    if (hidePanel) invoiceCameraPanel?.classList.add("hidden");
    if (cameraButton) cameraButton.disabled = isProcessing;
    if (chooseButton) chooseButton.disabled = isProcessing;
    if (invoiceScanButton) invoiceScanButton.disabled = isProcessing;
    if (invoiceStopButton) invoiceStopButton.disabled = true;
    if (invoiceCaptureButton) invoiceCaptureButton.disabled = true;
  }

  function captureInvoiceCameraFrame() {
    return new Promise((resolve, reject) => {
      if (!invoiceVideo || !invoiceVideo.videoWidth || !invoiceVideo.videoHeight) {
        reject(new Error("相機畫面尚未準備好，請稍候再試。"));
        return;
      }
      const maxEdge = MAX_OCR_IMAGE_EDGE;
      const scale = Math.min(1, maxEdge / Math.max(invoiceVideo.videoWidth, invoiceVideo.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(invoiceVideo.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(invoiceVideo.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("目前瀏覽器無法擷取相機畫面。"));
        return;
      }
      context.drawImage(invoiceVideo, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("無法建立發票影像，請重新掃描。"));
          return;
        }
        resolve(new File([blob], "electronic-invoice.jpg", {
          type: "image/jpeg",
          lastModified: Date.now()
        }));
      }, "image/jpeg", 0.94);
    });
  }

  async function lookupMerchantNameFromTaxId(taxId) {
    const normalizedTaxId = String(taxId || "").trim();
    const bridge = window.FamilyFinanceBridge;
    if (!/^\d{8}$/.test(normalizedTaxId) || !bridge || typeof bridge.api !== "function") return;
    if (merchantInput.value.trim()) return;

    try {
      const result = await bridge.api(
        "/einvoices/merchant-lookup?tax_id=" + encodeURIComponent(normalizedTaxId)
      );
      // Never replace a name that the user typed while the lookup was in flight.
      if (!result || !result.found || !result.merchant || merchantInput.value.trim()) return;
      if (reviewSourceHints.merchant?.dataset.source === "manual") return;

      merchantInput.value = String(result.merchant).slice(0, 120);
      merchantAddress = String(result.merchant_address || "").slice(0, 160);
      setReviewSource("merchant", "registry");
      updateReviewReadiness();
      setStatus("已依賣方統編帶入公開登記的商家名稱及地址，請核對後再帶入記帳。");
    } catch (_error) {
      // A registry outage or timeout must not block QR review or manual entry.
    }
  }

  function handleInvoiceQrPair(codes, options = {}) {
    const parsed = window.FamilyReceiptParser.parseReceiptData("", codes);
    if (!parsed || !parsed.hasElectronicQr) {
      throw new Error("QR Code 格式無法解析，請重新掃描或使用照片辨識備援。");
    }

    activeFile = null;
    parsedFields = parsed;
    cameraInput.value = "";
    fileInput.value = "";
    textArea.value = [
      options.capturedFrame
        ? "已依你手動拍攝的單張畫面解碼 QR Code，未執行照片 OCR。"
        : "本次直接使用左右 QR Code 解析，未擷取照片，也未執行照片 OCR。",
      "",
      ...codes.map((item, index) => "[ " + (item.side || (index === 0 ? "left" : "right")) + " ] " + item.value)
    ].join("\n");
    progressBar.style.width = "0%";
    progressBar.parentElement?.classList.add("hidden");
    preview.classList.add("hidden");
    preview.removeAttribute("src");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    workspace.classList.remove("hidden");
    candidates.replaceChildren();
    candidates.classList.add("hidden");
    renderQrDiagnostics(codes);
    renderReview(parsed);
    renderCandidates(parsed, codes);
    setBusy(false);
    if (!merchantInput.value.trim() && parsed.sellerTaxId) {
      void lookupMerchantNameFromTaxId(parsed.sellerTaxId);
    }

    const detailMessage = parsed.itemsTotalMatches === true
      ? " 商品明細小計與發票總額一致。"
      : (parsed.items.length ? " 請核對商品明細與總額。" : " 這次沒有讀到商品明細，仍可核對發票基本資料。");
    setStatus((options.capturedFrame
      ? "已從手動擷取的畫面直接解析電子發票 QR Code，沒有執行照片 OCR。"
      : "電子發票 QR Code 已直接解析完成，沒有拍照，也沒有執行照片 OCR。") + detailMessage);
    window.setTimeout(() => {
      const target = reviewPanel && !reviewPanel.classList.contains("hidden")
        ? reviewPanel
        : (qrDiagnosticsPanel && !qrDiagnosticsPanel.classList.contains("hidden") ? qrDiagnosticsPanel : workspace);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 180);
  }

  async function completeInvoiceQrScan() {
    if (invoiceQrCompletionStarted) return;
    invoiceQrCompletionStarted = true;
    if (invoicePairWaitTimer) {
      window.clearTimeout(invoicePairWaitTimer);
      invoicePairWaitTimer = null;
    }
    const leftValue = invoiceLeftQrValue;
    const rightValue = invoiceRightQrValue;
    if (!leftValue || isProcessing) return;

    // The left/basic QR is sufficient for invoice number, date, amount and tax IDs.
    // The right/detail QR only enriches product lines; neither QR requires a photo.
    const parsedPair = window.FamilyReceiptParser.parseTaiwanInvoiceQr(leftValue, rightValue);
    if (!parsedPair) {
      setInvoiceScanStatus("已讀取發票基本 QR，但資料格式無法解析。請重新掃描，或改用拍照辨識。", true);
      invoiceLeftQrValue = null;
      invoiceRightQrValue = null;
      invoiceQrCompletionStarted = false;
      return;
    }

    if (invoiceScanTimer) {
      window.clearInterval(invoiceScanTimer);
      invoiceScanTimer = null;
    }
    invoiceScanBusy = true;
    setInvoiceScanStatus(rightValue ? "左右 QR 已讀取，正在直接整理核對資料…" : "基本資料 QR 已讀取，正在直接整理核對資料…");
    try {
      const codes = [
        { format: "QR Code", value: leftValue, side: "left" },
        ...(rightValue ? [{ format: "QR Code", value: rightValue, side: "right" }] : [])
      ];
      stopInvoiceScanner();
      handleInvoiceQrPair(codes);
    } catch (error) {
      stopInvoiceScanner(false);
      setInvoiceScanStatus(error && error.message ? error.message : "解析發票 QR Code 失敗，請重新掃描。", true);
      invoiceScanButton.disabled = false;
    }
  }

  function acceptInvoiceQrPayload(value) {
    const raw = String(value || "").trim();
    if (!raw) return;
    if (raw.startsWith("**")) {
      if (!invoiceRightQrValue) invoiceRightQrValue = raw;
      renderInvoiceQrProgress();
      return;
    }
    if (invoiceLeftQrValue) return;
    const inspection = window.FamilyReceiptParser.inspectTaiwanInvoiceQr(raw, null);
    if (inspection.valid) {
      invoiceLeftQrValue = raw;
      invoiceLeftQrInspection = inspection;
      invoiceLeftQrCandidate = null;
      invoiceLeftQrError = inspection.complete ? "" : inspection.message;
      renderInvoiceQrProgress();
      return;
    }
    // Preserve the exact decoded payload so the UI can explain the failed field.
    if (!invoiceLeftQrCandidate) {
      invoiceLeftQrCandidate = raw;
      invoiceLeftQrError = inspection.message;
    }
    renderInvoiceQrProgress();
  }

  async function captureAndDecodeInvoicePhoto() {
    if (!invoiceCameraStream) {
      setInvoiceScanStatus("相機尚未啟動，請先重新開啟雙 QR 掃描。", true);
      return;
    }
    if (invoiceCaptureRequested) {
      setInvoiceScanStatus("正在處理剛才的拍照，請稍候。");
      return;
    }

    // Pause the continuous scanner immediately. The previous implementation returned
    // silently whenever invoiceScanBusy was true, which is almost always during live
    // detection and made the button appear to do nothing.
    invoiceCaptureGeneration += 1;
    invoiceCaptureRequested = true;
    if (invoiceScanTimer) {
      window.clearInterval(invoiceScanTimer);
      invoiceScanTimer = null;
    }
    if (invoiceCaptureButton) {
      invoiceCaptureButton.disabled = true;
      invoiceCaptureButton.textContent = "正在拍攝…";
      invoiceCaptureButton.classList.add("is-capturing");
      invoiceCaptureButton.setAttribute("aria-busy", "true");
    }
    setInvoiceScanStatus("正在拍攝目前鏡頭畫面…");

    try {
      if (!invoiceCameraStream || !invoiceVideo.videoWidth) {
        throw new Error("相機畫面已停止，請重新啟動掃描。");
      }

      // Do not wait for the continuous detector. Snapshot decoding uses jsQR
      // directly and can proceed even while a WASM/video detection is in flight.
      const file = await captureInvoiceCameraFrame();
      setInvoiceScanStatus("已拍照，正在解析發票 QR Code…");
      if (invoiceCaptureButton) invoiceCaptureButton.textContent = "已拍照，分析中…";

      // Reuse the live multi-QR detector on the captured still image first.
      // The former direct jsQR-only call could decode just one symbol per crop,
      // which often missed the basic left QR on a two-QR Taiwan invoice.
      const codes = await decodeLocalCodes(file, invoiceBarcodeDetector);
      const rightCode = codes.find((item) => String(item.value || "").startsWith("**"));
      const leftCandidateCode = codes.find((item) =>
        /qr/i.test(String(item.format || "")) && !String(item.value || "").startsWith("**")
      );
      const leftInspection = leftCandidateCode
        ? window.FamilyReceiptParser.inspectTaiwanInvoiceQr(leftCandidateCode.value, null)
        : null;
      const leftCode = leftInspection?.valid ? leftCandidateCode : null;
      const leftValue = leftCode?.value || invoiceLeftQrValue;
      const rightValue = rightCode?.value || invoiceRightQrValue || null;

      if (leftValue) {
        const verified = window.FamilyReceiptParser.parseTaiwanInvoiceQr(leftValue, rightValue);
        if (verified) {
          invoiceLeftQrValue = leftValue;
          invoiceLeftQrInspection = leftInspection || window.FamilyReceiptParser.inspectTaiwanInvoiceQr(leftValue, null);
          invoiceRightQrValue = rightValue;
          setInvoiceScanStatus(
            !invoiceLeftQrInspection.complete
              ? "已讀取發票基本資料，但標準加密驗證欄位缺漏；會以備援資料帶入，請在核對頁檢查金額與品項。"
              : (rightValue
                ? "已拍照並讀取發票基本資料及商品明細，正在帶入核對畫面…"
                : "已拍照並讀取發票基本資料；商品明細碼沒有讀到也不影響記帳，正在帶入核對畫面…")
          );
          const pair = [
            { format: "QR Code", value: leftValue, side: "left" },
            ...(rightValue ? [{ format: "QR Code", value: rightValue, side: "right" }] : [])
          ];
          stopInvoiceScanner();
          handleInvoiceQrPair(pair, { capturedFrame: true });
          return;
        }
      }

      // Keep the captured image even when the QR decoder misses the basic
      // payload. Local OCR/manual review is a useful fallback; never discard
      // the user's photo or force another camera launch.
      const qrCount = codes.filter((item) => /qr/i.test(String(item.format || ""))).length;
      setInvoiceScanStatus(
        leftCandidateCode
          ? "本次讀到 " + qrCount + " 個 QR Code；左側基本資料碼格式未通過：" + (leftInspection?.message || "無法辨識格式") + "。已保留原始內容，繼續本機文字辨識與人工核對。"
          : (rightValue && !leftValue
            ? "本次讀到 " + qrCount + " 個 QR Code，但只有右側商品明細碼；左側基本資料碼尚未成功解析。已保留照片供本機辨識與人工核對。"
            : "本次讀到 " + qrCount + " 個 QR Code，仍未取得可解析的左側基本資料碼；已保留照片供本機辨識與人工核對。")
      );
      stopInvoiceScanner();
      await handleFile(file, codes);
      return;
    } catch (error) {
      // QR decoding is optional: preserve the captured frame and let the
      // existing on-device OCR/manual review flow continue.
      setInvoiceScanStatus(
        (error && error.message ? error.message : "QR 解析失敗") + "；保留照片並改用本機文字辨識。",
        true
      );
      try {
        const file = await captureInvoiceCameraFrame();
        stopInvoiceScanner();
        await handleFile(file);
        return;
      } catch (fallbackError) {
        setInvoiceScanStatus(fallbackError && fallbackError.message ? fallbackError.message : "無法保留照片，請重新拍攝。", true);
      }
    } finally {
      invoiceCaptureRequested = false;
      // The live scan callback owns invoiceScanBusy and will release it in its
      // own finally block; do not clear another operation's lock here.
      if (invoiceCaptureButton) {
        invoiceCaptureButton.textContent = "完成掃描並檢視結果";
        invoiceCaptureButton.classList.remove("is-capturing");
        invoiceCaptureButton.removeAttribute("aria-busy");
        invoiceCaptureButton.disabled = !invoiceCameraStream;
      }
      // Resume automatic whole-frame scanning after an unsuccessful still-photo attempt.
      if (invoiceCameraStream && !invoiceScanTimer) {
        invoiceScanTimer = window.setInterval(scanInvoiceCameraFrame, 350);
      }
    }
  }

  async function createNativeInvoiceBarcodeDetector() {
    return createLocalBarcodeDetector(["qr_code"]);
  }

  async function scanInvoiceCameraFrame() {
    if (!invoiceCameraStream || invoiceScanBusy || invoiceCaptureRequested || !invoiceVideo.videoWidth) return;
    if (!invoiceBarcodeDetector && typeof window.jsQR !== "function") return;
    invoiceScanBusy = true;
    const scanGeneration = invoiceCaptureGeneration;
    try {
      // Prefer multi-QR detection, but never let one video/WASM decoder failure
      // turn off the camera or disable the user's manual capture fallback.
      if (invoiceBarcodeDetector) {
        try {
          const detected = await withTimeout(
            invoiceBarcodeDetector.detect(invoiceVideo),
            DETECTOR_TIMEOUT_MS,
            "即時多 QR 辨識逾時，改用單 QR 備援。"
          );
          if (invoiceCaptureRequested || scanGeneration !== invoiceCaptureGeneration) return;
          for (const code of detected || []) acceptInvoiceQrPayload(code.rawValue);
        } catch (_error) {
          invoiceBarcodeDetector = null;
          setInvoiceScanStatus("多 QR 引擎暫時無法讀取，已切換單 QR 備援；相機會繼續保持開啟。");
        }
      }

      // jsQR returns one symbol per crop. Its deeper, overlapping scan is throttled
      // so we can keep searching for the denser basic QR without overloading phones.
      const nowForFallback = Date.now();
      if ((!invoiceLeftQrValue || !invoiceRightQrValue) &&
          typeof window.jsQR === "function" &&
          nowForFallback - invoiceJsQrLastScanAt >= 850) {
        invoiceJsQrLastScanAt = nowForFallback;
        const fallbackCodes = await decodeInvoiceVideoFrameWithJsQr();
        if (invoiceCaptureRequested || scanGeneration !== invoiceCaptureGeneration) return;
        for (const code of fallbackCodes) acceptInvoiceQrPayload(code.value);
      }

      if (invoiceLeftQrValue && invoiceRightQrValue) {
        setInvoiceScanStatus("已讀取左右兩個 QR Code，正在整理發票資料與商品明細…");
        await completeInvoiceQrScan();
      } else if (invoiceLeftQrValue) {
        if (!invoicePairWaitTimer) {
          setInvoiceScanStatus("已讀取基本資料 QR，正在繼續尋找商品明細 QR…");
          invoicePairWaitTimer = window.setTimeout(() => {
            invoicePairWaitTimer = null;
            if (invoiceCameraStream && invoiceLeftQrValue && !invoiceQrCompletionStarted) {
              setInvoiceScanStatus("已讀取基本資料 QR；暫時未讀到商品明細碼，先帶入已確認的發票資料…");
              void completeInvoiceQrScan();
            }
          }, 2400);
        }
      } else if (invoiceLeftQrCandidate) {
        const now = Date.now();
        if (now - invoiceNoCodeHintAt >= 8000) {
          setInvoiceScanStatus("已讀到疑似基本資料 QR，但格式驗證未通過；不會把未確認資料帶入。請讓左側 QR 完整入鏡，或按「拍照辨識（備用）」。", true);
          invoiceNoCodeHintAt = now;
        }
      } else if (invoiceRightQrValue) {
        const now = Date.now();
        if (now - invoiceNoCodeHintAt >= 8000) {
          setInvoiceScanStatus("目前只讀到商品明細 QR；左側基本資料 QR 尚未成功辨識。請讓兩個 QR 都完整入鏡，或按「拍照辨識（備用）」。", true);
          invoiceNoCodeHintAt = now;
        }
      } else {
        const now = Date.now();
        if (now - invoiceScanStartedAt >= 12000 && now - invoiceNoCodeHintAt >= 10000) {
          setInvoiceScanStatus("尚未讀到發票基本 QR Code。請拿近一點、避開反光，讓 QR 清楚且完整進入畫面；仍無法讀取時，按「拍照辨識（備用）」。");
          invoiceNoCodeHintAt = now;
        }
      }
    } catch (_error) {
      // Keep the camera and capture button available so the user can retry with
      // a still frame instead of being left with an inert, disabled button.
      setInvoiceScanStatus("即時掃描暫時發生錯誤；相機仍保持開啟，可按下方「拍照辨識」重試。", true);
    } finally {
      invoiceScanBusy = false;
    }
  }

  function getRememberedInvoiceCameraId() {
    try { return localStorage.getItem(INVOICE_CAMERA_STORAGE_KEY) || ""; } catch (_error) { return ""; }
  }

  function rememberInvoiceCameraId(deviceId) {
    if (!deviceId) return;
    try { localStorage.setItem(INVOICE_CAMERA_STORAGE_KEY, deviceId); } catch (_error) {}
  }

  function isUltraWideCameraLabel(label) {
    return /ultra.?wide|ultra.?wide.?angle|0[.,]5\s*x|0[.,]6\s*x|0[.,]5x|0[.,]6x|超廣角|超广角|超廣角鏡頭/i.test(String(label || ""));
  }

  function preferredRearCamera(devices, rememberedId = "", activeDeviceId = "") {
    const rear = devices.filter((device) =>
      device.kind === "videoinput" &&
      !/front|user|selfie|前置/i.test(device.label)
    );
    if (rememberedId) {
      const remembered = rear.find((device) => device.deviceId === rememberedId);
      if (remembered && !isUltraWideCameraLabel(remembered.label)) return remembered;
    }
    const ranked = rear.map((device, index) => {
      const label = String(device.label || "");
      let score = -index;
      if (isUltraWideCameraLabel(label) || /telephoto|periscope|macro|depth|長焦|微距/i.test(label)) score -= 500;
      if (/main|primary|standard|normal|主鏡頭|主相機|標準鏡頭|1[.,]0\s*x/i.test(label)) score += 200;
      if (/back|rear|facing back|後置|後鏡頭/i.test(label)) score += 100;
      if (device.deviceId === activeDeviceId && !label) score += 50;
      return { device, score };
    }).sort((a, b) => b.score - a.score);
    return ranked[0]?.device || rear[0] || null;
  }

  async function refreshInvoiceCameraControls() {
    if (!invoiceCameraSelect || !navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((device) => device.kind === "videoinput" && !/front|user|前置/i.test(device.label));
    const selectedId = invoiceCameraTrack?.getSettings?.().deviceId || invoiceCameraDeviceId;
    invoiceCameraSelect.replaceChildren();
    cameras.forEach((device, index) => {
      const option = document.createElement("option");
      option.value = device.deviceId;
      option.textContent = device.label || ("後置鏡頭 " + (index + 1));
      invoiceCameraSelect.appendChild(option);
    });
    if (selectedId && cameras.some((device) => device.deviceId === selectedId)) {
      invoiceCameraSelect.value = selectedId;
    }
    invoiceCameraSelect.disabled = cameras.length < 2;
    const capabilities = invoiceCameraTrack?.getCapabilities?.() || {};
    if (invoiceZoomControl && capabilities.zoom) {
      const minZoom = Number(capabilities.zoom.min ?? 1);
      const maxZoom = Number(capabilities.zoom.max ?? 1);
      const reportedZoom = Number(invoiceCameraTrack?.getSettings?.().zoom);
      const displayZoom = Number.isFinite(reportedZoom)
        ? reportedZoom
        : Math.min(maxZoom, Math.max(minZoom, 1));
      invoiceZoomControl.min = String(minZoom);
      invoiceZoomControl.max = String(maxZoom);
      invoiceZoomControl.step = String(capabilities.zoom.step ?? 0.1);
      invoiceZoomControl.value = String(displayZoom);
      invoiceZoomControl.disabled = maxZoom <= minZoom;
      if (invoiceZoomValue) invoiceZoomValue.textContent = displayZoom.toFixed(1) + "×";
    } else if (invoiceZoomControl) {
      invoiceZoomControl.disabled = true;
      invoiceZoomControl.value = "1";
      if (invoiceZoomValue) invoiceZoomValue.textContent = "裝置不支援";
    }
  }

  async function configureInvoiceCameraTrack(track) {
    if (!track || typeof track.getCapabilities !== "function" || typeof track.applyConstraints !== "function") return;
    try {
      const capabilities = track.getCapabilities() || {};
      const advanced = {};
      if (capabilities.zoom) {
        const minZoom = Number(capabilities.zoom.min ?? 1);
        const maxZoom = Number(capabilities.zoom.max ?? 1);
        // 1.0x is the normal/main-camera view; never initialize to the minimum
        // zoom because many multi-lens Android phones expose 0.5x ultra-wide there.
        advanced.zoom = Math.min(maxZoom, Math.max(minZoom, 1));
      }
      if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes("continuous")) {
        advanced.focusMode = "continuous";
      }
      if (Array.isArray(capabilities.exposureMode) && capabilities.exposureMode.includes("continuous")) {
        advanced.exposureMode = "continuous";
      }
      if (Object.keys(advanced).length) await track.applyConstraints({ advanced: [advanced] });
    } catch (_error) {
      // Unsupported zoom or focus controls must not prevent the camera from starting.
    }
  }

  async function applyInvoiceCamera(deviceId = "") {
    if (invoiceScanTimer) { window.clearInterval(invoiceScanTimer); invoiceScanTimer = null; }
    if (invoiceCameraStream) invoiceCameraStream.getTracks().forEach((track) => track.stop());
    invoiceCameraStream = null;
    invoiceCameraTrack = null;
    const video = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30, max: 30 }
    };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: "environment" };
    invoiceCameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    invoiceCameraTrack = invoiceCameraStream.getVideoTracks()[0] || null;
    invoiceCameraDeviceId = invoiceCameraTrack?.getSettings?.().deviceId || deviceId;
    await configureInvoiceCameraTrack(invoiceCameraTrack);
    invoiceVideo.srcObject = invoiceCameraStream;
    await invoiceVideo.play();
    await refreshInvoiceCameraControls();
    invoiceScanTimer = window.setInterval(scanInvoiceCameraFrame, 350);
  }

  async function startInvoiceScanner() {
    if (invoiceCameraStream) return;
    clearPhoto();
    invoiceCameraPanel.classList.remove("hidden");
    invoiceCameraPanel.classList.remove("camera-unavailable");
    document.body.classList.add("invoice-camera-open");
    invoiceScanButton.disabled = true;
    setInvoiceScanStatus("正在準備全畫面多 QR 辨識引擎與後置鏡頭…");
    invoiceLeftQrValue = null;
    invoiceRightQrValue = null;
    invoiceLeftQrCandidate = null;
    invoiceLeftQrError = "";
    invoiceLeftQrInspection = null;
    invoiceJsQrLastScanAt = 0;
    invoiceJsQrRegionIndex = 0;
    invoiceQrCompletionStarted = false;
    renderInvoiceQrProgress();
    if (invoicePairWaitTimer) {
      window.clearTimeout(invoicePairWaitTimer);
      invoicePairWaitTimer = null;
    }

    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      invoiceCameraPanel.classList.add("camera-unavailable");
      setInvoiceScanStatus("目前瀏覽器無法啟用即時相機。請改用「一般收據：拍照辨識」或「選擇照片／收據」。", true);
      setStatus("即時相機目前不可用，可改用一般收據拍照或選擇手機照片。");
      invoiceScanButton.disabled = false;
      return;
    }

    try {
      invoiceScanStartedAt = Date.now();
      invoiceNoCodeHintAt = 0;
      invoiceBarcodeDetector = null;

      // Start the camera immediately while the optional decoders load in parallel.
      // This avoids waiting indefinitely on a third-party multi-QR script before
      // the user sees a live camera preview.
      const detectorPromise = withTimeout(
        createNativeInvoiceBarcodeDetector(),
        OPTIONAL_DETECTOR_TIMEOUT_MS,
        "多 QR 引擎載入逾時"
      ).catch(() => null);
      const jsQrPromise = withTimeout(
        loadScript(JSQR_SRC, "jsQR"),
        SCRIPT_LOAD_TIMEOUT_MS,
        "單 QR 備援程式載入逾時"
      ).catch(() => null);

      await applyInvoiceCamera("");
      setInvoiceScanStatus("相機已開啟，正在確認 QR 辨識備援；若網路較慢，最多等待 7 秒。");
      const detectorResult = await Promise.all([detectorPromise, jsQrPromise]);
      invoiceBarcodeDetector = detectorResult[0];
      const jsQrAvailable = typeof detectorResult[1] === "function";
      if (!invoiceBarcodeDetector && !jsQrAvailable) {
        throw new Error("QR 掃描程式無法載入。請確認網路連線，或改用「拍照辨識」或「選擇照片／收據」。");
      }
      const availableCameras = await navigator.mediaDevices.enumerateDevices();
      const activeDeviceId = invoiceCameraTrack?.getSettings?.().deviceId || "";
      const preferredCamera = preferredRearCamera(
        availableCameras,
        getRememberedInvoiceCameraId(),
        activeDeviceId
      );
      if (preferredCamera?.deviceId && preferredCamera.deviceId !== activeDeviceId) {
        await applyInvoiceCamera(preferredCamera.deviceId);
      } else {
        await configureInvoiceCameraTrack(invoiceCameraTrack);
        await refreshInvoiceCameraControls();
      }
      invoiceCameraDeviceId = invoiceCameraTrack?.getSettings?.().deviceId || invoiceCameraDeviceId;
      invoiceCameraSelect && (invoiceCameraSelect.value = invoiceCameraDeviceId);
      invoiceCameraPanel.classList.remove("camera-unavailable");
      const activeCameraLabel = invoiceCameraSelect?.selectedOptions?.[0]?.textContent || "後置主鏡頭";
      const currentZoom = Number(invoiceCameraTrack?.getSettings?.().zoom);
      const zoomLabel = Number.isFinite(currentZoom) ? currentZoom.toFixed(1) + "×" : "預設倍率";
      renderInvoiceQrProgress();
      setInvoiceScanStatus(
        (invoiceBarcodeDetector ? "已啟用全畫面多 QR 掃描與備援辨識。" : "已啟用 QR 備援掃描。") +
        "目前鏡頭：" + activeCameraLabel + "，" + zoomLabel +
        "；下次會沿用你手動選過的後置鏡頭。"
      );
      cameraButton.disabled = true;
      chooseButton.disabled = true;
      invoiceStopButton.disabled = false;
      if (invoiceCaptureButton) invoiceCaptureButton.disabled = false;
      invoiceScanButton.disabled = true;
    } catch (error) {
      stopInvoiceScanner(false);
      invoiceCameraPanel.classList.remove("hidden");
      invoiceCameraPanel.classList.add("camera-unavailable");
      setInvoiceScanStatus(
        error && error.name === "NotAllowedError"
          ? "相機權限未開啟。請允許瀏覽器使用相機，或改用拍照／選擇照片。"
          : (error && error.message ? error.message : "無法啟動相機，請改用拍照或選擇照片。"),
        true
      );
      invoiceScanButton.disabled = false;
    }
  }

  invoiceScanButton?.addEventListener("click", startInvoiceScanner);
  invoiceCameraSelect?.addEventListener("change", async () => {
    if (!invoiceCameraStream || !invoiceCameraSelect.value) return;
    try {
      setInvoiceScanStatus("正在切換鏡頭…");
      rememberInvoiceCameraId(invoiceCameraSelect.value);
      await applyInvoiceCamera(invoiceCameraSelect.value);
      const cameraLabel = invoiceCameraSelect.selectedOptions?.[0]?.textContent || "所選後置鏡頭";
      const zoom = Number(invoiceCameraTrack?.getSettings?.().zoom);
      setInvoiceScanStatus("已切換至 " + cameraLabel + (Number.isFinite(zoom) ? "（" + zoom.toFixed(1) + "×）" : "") + "；下次開啟會自動使用這個鏡頭。");
    } catch (error) {
      setInvoiceScanStatus("切換鏡頭失敗，請選擇其他鏡頭或重新啟動掃描。", true);
    }
  });
  invoiceZoomControl?.addEventListener("input", async () => {
    if (!invoiceCameraTrack?.applyConstraints) return;
    const zoom = Number(invoiceZoomControl.value);
    try {
      await invoiceCameraTrack.applyConstraints({ advanced: [{ zoom }] });
      if (invoiceZoomValue) invoiceZoomValue.textContent = zoom.toFixed(1) + "×";
    } catch (_error) {
      setInvoiceScanStatus("此鏡頭暫時無法調整縮放，請切換鏡頭。", true);
    }
  });
  invoiceCaptureButton?.addEventListener("click", (event) => {
    event.preventDefault();
    if (isProcessing || invoiceCaptureRequested || !invoiceCameraStream) {
      setInvoiceScanStatus("相機尚未就緒或資料仍在處理，請稍候。");
      return;
    }
    // Capture with the already-open in-page stream; do not launch the android/ios camera app or leave this workspace.
    setInvoiceScanStatus("正在完成掃描並整理左右 QR Code…");
    void captureAndDecodeInvoicePhoto();
  });
  invoiceStopButton?.addEventListener("click", () => {
    stopInvoiceScanner();
    setStatus("已取消電子發票掃描，沒有建立或修改任何帳務。");
    invoiceScanButton.disabled = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && invoiceCameraStream) {
      stopInvoiceScanner();
      setInvoiceScanStatus("切換到其他畫面後，相機已自動關閉。需要時請重新啟動雙 QR 掃描。");
      setStatus("相機已自動關閉。回到本頁後可重新啟動雙 QR 掃描。");
    }
  });
  window.addEventListener("pagehide", () => stopInvoiceScanner());

  function hasReviewData() {
    if (!parsedFields || !amountInput || !dateInput) return false;
    const amountText = amountInput.value.trim();
    const amount = Number(amountText);
    const date = dateInput.value.trim();
    const validAmount = amountText !== "" && Number.isFinite(amount) && amount > 0;
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
    return validAmount && validDate;
  }

  function invoiceItemEditorIsOpen() {
    return Boolean(invoiceItemEditor && !invoiceItemEditor.classList.contains("hidden"));
  }

  function invoiceItemEditorValues() {
    const rows = Array.from(invoiceItemEditorList?.children || []);
    const items = [];
    for (const row of rows) {
      const name = String(row.querySelector('[data-field="name"]')?.value || "").trim();
      const quantityText = String(row.querySelector('[data-field="quantity"]')?.value || "").trim();
      const priceText = String(row.querySelector('[data-field="unitPrice"]')?.value || "").trim();
      const quantity = Number(quantityText);
      const unitPrice = Number(priceText);
      if (!name || !quantityText || !Number.isFinite(quantity) || quantity <= 0 ||
          !priceText || !Number.isFinite(unitPrice) || unitPrice < 0) {
        return { valid: false, items: [], total: 0 };
      }
      items.push({ name: name.slice(0, 120), quantity, unitPrice });
    }
    const total = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    return { valid: true, items, total: Math.round(total * 100) / 100 };
  }

  function appendInvoiceItemEditorRow(item = {}) {
    if (!invoiceItemEditorList) return;
    const row = document.createElement("div");
    row.className = "invoice-detail-item-edit-row";
    const definitions = [
      { key: "name", label: "商品名稱", value: item.name || "", type: "text", maxLength: 120, className: "name" },
      { key: "quantity", label: "數量", value: item.quantity ?? 1, type: "number", min: "0.0001", step: "0.0001", className: "quantity" },
      { key: "unitPrice", label: "單價", value: item.unitPrice ?? "", type: "number", min: "0", step: "0.0001", className: "price" }
    ];
    for (const definition of definitions) {
      const label = document.createElement("label");
      label.className = "invoice-detail-item-edit-field invoice-detail-item-edit-field-" + definition.className;
      const caption = document.createElement("span");
      caption.textContent = definition.label;
      const input = document.createElement("input");
      input.type = definition.type;
      input.dataset.field = definition.key;
      input.value = String(definition.value);
      if (definition.maxLength) input.maxLength = definition.maxLength;
      if (definition.min !== undefined) input.min = definition.min;
      if (definition.step !== undefined) input.step = definition.step;
      input.setAttribute("aria-label", definition.label);
      label.append(caption, input);
      row.appendChild(label);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "invoice-detail-item-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "移除這項商品");
    row.appendChild(remove);
    invoiceItemEditorList.appendChild(row);
  }

  function renderInvoiceItemEditor(items) {
    if (!invoiceItemEditorList) return;
    invoiceItemEditorList.replaceChildren();
    (Array.isArray(items) ? items : []).forEach(appendInvoiceItemEditorRow);
    if (invoiceItemEditorTotal) {
      const total = (Array.isArray(items) ? items : []).reduce(
        (sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0
      );
      invoiceItemEditorTotal.textContent = "商品小計 " + formatInvoiceMoney(total);
    }
    if (invoiceItemEditorError) invoiceItemEditorError.classList.add("hidden");
  }

  function syncInvoiceItemEdits() {
    if (!parsedFields || !invoiceItemEditorIsOpen()) return true;
    const result = invoiceItemEditorValues();
    if (!result.valid) {
      if (invoiceItemEditorError) {
        invoiceItemEditorError.textContent = "請填妥每一列的商品名稱、有效數量及單價，或移除空白商品列。";
        invoiceItemEditorError.classList.remove("hidden");
      }
      return false;
    }

    parsedFields.items = result.items;
    parsedFields.itemsManuallyEdited = true;
    parsedFields.itemsTotal = result.total;
    const hasDeclaredItemCount = parsedFields.itemCount != null;
    parsedFields.itemsComplete = hasDeclaredItemCount
      ? result.items.length === Number(parsedFields.itemCount)
      : parsedFields.originalItemsComplete;
    const invoiceAmountText = String(amountInput?.value || "").trim();
    const invoiceAmount = Number(invoiceAmountText);
    parsedFields.itemsTotalMatches = hasDeclaredItemCount && parsedFields.itemsComplete &&
      invoiceAmountText !== "" && Number.isFinite(invoiceAmount)
      ? Math.abs(Math.round(result.total * 100) - Math.round(invoiceAmount * 100)) < 1
      : null;

    const originalWarnings = Array.isArray(parsedFields.originalQrWarnings)
      ? parsedFields.originalQrWarnings
      : (Array.isArray(parsedFields.qrWarnings) ? parsedFields.qrWarnings : []);
    const warnings = originalWarnings.filter((warning) =>
      !String(warning).includes("商品明細筆數") &&
      !String(warning).includes("商品小計與 QR 發票總額不一致")
    );
    if (!parsedFields.itemsComplete) warnings.push("讀取到的商品明細筆數與 QR 宣告筆數不同");
    if (parsedFields.itemsTotalMatches === false) warnings.push("商品小計與 QR 發票總額不一致，請人工核對");
    parsedFields.qrWarnings = warnings;
    if (itemsInput) {
      itemsInput.value = result.items.map((item) =>
        item.name + " × " + item.quantity + "，單價 " + item.unitPrice
      ).join("\n");
    }
    if (invoiceItemEditorTotal) {
      invoiceItemEditorTotal.textContent = "商品小計 " + formatInvoiceMoney(result.total);
    }
    if (invoiceItemEditorError) invoiceItemEditorError.classList.add("hidden");
    renderInvoiceDetail(parsedFields);
    return true;
  }

  function updateReviewReadiness() {
    const amountText = amountInput?.value.trim() || "";
    const amount = Number(amountText);
    const date = dateInput?.value.trim() || "";
    const validAmount = amountText !== "" && Number.isFinite(amount) && amount > 0;
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
    const ready = hasReviewData();
    const itemEditValid = !invoiceItemEditorIsOpen() || syncInvoiceItemEdits();
    const itemsNeedReview = Boolean(parsedFields?.itemsRequireReview && !parsedFields.itemsReviewed);
    fillButton.disabled = isProcessing || !ready || !itemEditValid || itemsNeedReview;
    if (reviewHint) {
      if (!validAmount && !validDate) {
        reviewHint.textContent = "尚缺總金額與消費日期，請先補上這兩項。只讀到發票號碼不代表資料已完整。";
      } else if (!validAmount) {
        reviewHint.textContent = "尚缺有效的總金額，請確認發票總計或手動輸入金額。";
      } else if (!validDate) {
        reviewHint.textContent = "尚缺消費日期，請核對發票日期或手動選擇日期。";
      } else {
        reviewHint.textContent = "總金額與消費日期已填妥；帶入後仍請核對商家、帳戶及分類。";
      }
      if (parsedFields?.qrWarnings?.length) {
        reviewHint.textContent += " QR 提醒：" + parsedFields.qrWarnings.join("；") + "。";
      }
      if (itemsNeedReview) {
        reviewHint.textContent += " 照片 OCR 商品明細仍是候選資料；請按「核對商品」，逐項確認後按「完成核對」，才會帶入商品明細。";
      }
      if (!itemEditValid) {
        reviewHint.textContent += " 商品明細尚有未填妥欄位，請修正或移除空白列。";
      }
      if (parsedFields?.itemsTotalMatches === true) {
        reviewHint.textContent += " 商品小計與 QR 發票總額一致。";
      }
    }
    renderInvoiceDetail(parsedFields);
    return ready;
  }

  function syncReceiptTypeSelections(value = "auto") {
    const nextValue = String(value || "auto");
    receiptTypeSelects.forEach((select) => {
      if (select.value !== nextValue) select.value = nextValue;
    });
    return nextValue;
  }

  function handleReceiptTypeChange(event) {
    const selectedType = syncReceiptTypeSelections(event?.currentTarget?.value || "auto");
    if (parsedFields) renderCandidates(parsedFields, []);
    if (parsedFields) {
      updateReviewReadiness();
      if (selectedType !== "auto") {
        setStatus("已手動選擇「" + receiptTypeLabel() + "」。請再核對辨識欄位；分類不會自動變更帳務金額。");
      }
    }
  }

  function effectiveReceiptType() {
    if (receiptTypeSelect && receiptTypeSelect.value !== "auto") return receiptTypeSelect.value;
    return parsedFields ? parsedFields.type : "unknown";
  }

  function receiptTypeLabel() {
    const labels = window.FamilyReceiptParser.TYPE_LABELS || {};
    return labels[effectiveReceiptType()] || labels.unknown || "尚待判斷";
  }

  function receiptSourceLabel(source) {
    return ({
      qr: "來源：發票 QR Code",
      ocr: "來源：照片文字辨識候選，請核對",
      barcode: "來源：條碼辨識",
      none: "尚未辨識，請自行填寫",
      registry: "來源：公開營業登記資料（g0v 彙整）",
      manual: "來源：手動修改"
    })[source] || "尚待核對";
  }

  function setReviewSource(field, source) {
    const hint = reviewSourceHints[field];
    if (!hint) return;
    hint.textContent = receiptSourceLabel(source);
    hint.dataset.source = source;
  }

  function bindManualReviewSource(input, field) {
    input?.addEventListener("input", () => {
      setReviewSource(field, "manual");
      if (field === "merchant") merchantAddress = "";
    });
  }

  bindManualReviewSource(merchantInput, "merchant");
  bindManualReviewSource(amountInput, "amount");
  bindManualReviewSource(dateInput, "date");
  bindManualReviewSource(invoiceNumberInput, "invoiceNumber");

  function formatInvoiceMoney(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "NT$ —";
    return "NT$ " + amount.toLocaleString("zh-TW", {
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function invoicePeriodFromDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-\d{2}$/);
    if (!match) return "期別尚未取得";
    const year = Number(match[1]) - 1911;
    const month = Number(match[2]);
    if (!Number.isFinite(year) || month < 1 || month > 12) return "期別尚未取得";
    const firstMonth = Math.floor((month - 1) / 2) * 2 + 1;
    return String(year) + "年" + String(firstMonth).padStart(2, "0") +
      "-" + String(firstMonth + 1).padStart(2, "0") + "月";
  }

  function renderInvoiceDetail(fields) {
    if (!invoiceDetailView) return;
    const isElectronicInvoice = Boolean(fields && fields.hasElectronicQr);
    const detailType = effectiveReceiptType();
    const showDetail = Boolean(fields && (isElectronicInvoice || detailType !== "unknown"));
    invoiceDetailView.classList.toggle("hidden", !showDetail);
    if (!showDetail) return;

    const merchant = String(merchantInput?.value || "").trim();
    const taxId = String(sellerTaxIdInput?.value || "").trim();
    const invoiceNumber = String(invoiceNumberInput?.value || "").trim();
    const invoiceDate = String(dateInput?.value || "").trim();
    const amount = String(amountInput?.value || "").trim();
    const displayMerchant = $("local-receipt-display-merchant");
    const displayAddress = $("local-receipt-display-address");
    const displayTaxId = $("local-receipt-display-tax-id");
    const displayNumber = $("local-receipt-display-invoice-number");
    const displayPeriod = $("local-receipt-display-period");
    const displayDate = $("local-receipt-display-date");
    const displayRandomCode = $("local-receipt-display-random-code");
    const displayItems = $("local-receipt-display-items");
    const displayItemCount = $("local-receipt-display-item-count");
    const displayTotal = $("local-receipt-display-total");
    const displayItemsCheck = $("local-receipt-display-items-check");
    const displayNotes = $("local-receipt-display-notes");
    const displayNotesText = $("local-receipt-display-notes-text");
    const detailStatus = $("local-receipt-detail-status");
    const appbarTitle = invoiceDetailView.querySelector(".invoice-detail-appbar strong");
    const numberRow = invoiceDetailView.querySelector(".invoice-detail-number-row");
    const paperChip = invoiceDetailView.querySelector(".invoice-detail-paper-chip");
    const randomCodeContainer = displayRandomCode?.parentElement;
    const receiptTypeName = receiptTypeLabel();

    if (appbarTitle) appbarTitle.textContent = isElectronicInvoice
      ? "發票明細"
      : (detailType === "receipt" || detailType === "handwritten"
        ? "收據明細"
        : receiptTypeName + "明細");
    if (paperChip) paperChip.textContent = isElectronicInvoice
      ? "電子發票"
      : (detailType === "receipt" ? "一般收據" : "紙本憑證");
    if (numberRow) numberRow.classList.toggle("hidden", !isElectronicInvoice && !invoiceNumber);
    if (displayPeriod) displayPeriod.classList.toggle("hidden", !isElectronicInvoice);
    if (randomCodeContainer) randomCodeContainer.classList.toggle("hidden", !isElectronicInvoice);
    if (displayMerchant) displayMerchant.textContent = merchant || "商家名稱尚未取得";
    if (displayAddress) {
      displayAddress.textContent = merchantAddress || "登記地址尚未取得";
      displayAddress.classList.toggle("hidden", !isElectronicInvoice && !merchantAddress);
    }
    if (displayTaxId) {
      displayTaxId.textContent = taxId ? "統一編號 " + taxId : "統一編號尚未取得";
      displayTaxId.classList.toggle("hidden", !isElectronicInvoice && !taxId);
    }
    if (displayNumber) displayNumber.textContent = invoiceNumber ||
      (isElectronicInvoice ? "發票號碼尚未取得" : "憑證號碼尚未取得");
    if (displayPeriod) displayPeriod.textContent = invoicePeriodFromDate(invoiceDate);
    if (displayDate) {
      displayDate.textContent = invoiceDate
        ? (isElectronicInvoice ? "發票日期 " : "憑證日期 ") + invoiceDate.replace(/-/g, "/")
        : (isElectronicInvoice ? "發票日期尚未取得" : "憑證日期尚未取得");
    }
    if (displayRandomCode) displayRandomCode.textContent = fields.randomCode || "—";
    if (displayTotal) displayTotal.textContent = formatInvoiceMoney(amount);

    const items = Array.isArray(fields.items) ? fields.items : [];
    if (displayItemCount) displayItemCount.textContent = items.length + " 項";
    if (invoiceItemEditToggle) {
      invoiceItemEditToggle.textContent = invoiceItemEditorIsOpen()
        ? (fields.itemsRequireReview ? "完成核對" : "完成修正")
        : (fields.itemsRequireReview
          ? (fields.itemsReviewed ? "商品已核對" : "核對商品")
          : (fields.itemsManuallyEdited ? "已修正商品" : "修正商品"));
    }
    const editorHint = invoiceItemEditor?.querySelector(".invoice-detail-item-editor-hint");
    if (editorHint) editorHint.textContent = fields.itemsRequireReview
      ? "以下是照片 OCR 整理出的商品候選，請逐項確認名稱、數量及單價；完成核對前不會帶入帳務商品明細。"
      : "可修正商品名稱、數量及單價；修改後會重新核對商品小計，發票總額不會自動變更。";
    if (displayItems) {
      displayItems.replaceChildren();
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "invoice-detail-empty";
        empty.textContent = fields.itemsRequireReview
          ? "尚未整理出可辨識的商品列；可展開核對商品後手動新增。"
          : "這張憑證沒有讀取到商品明細，仍可依總金額核對後帶入。";
        displayItems.appendChild(empty);
      } else {
        for (const item of items) {
          const quantity = Number(item.quantity);
          const lineTotal = Number.isFinite(quantity) && Number.isFinite(Number(item.unitPrice))
            ? quantity * Number(item.unitPrice)
            : NaN;
          const row = document.createElement("div");
          row.className = "invoice-detail-item";
          const copy = document.createElement("div");
          copy.className = "invoice-detail-item-copy";
          const name = document.createElement("strong");
          name.textContent = String(item.name || "未命名商品");
          const meta = document.createElement("span");
          const quantityText = Number.isFinite(quantity) ? quantity : "—";
          meta.textContent = "數量 ×" + quantityText + "　單價 " +
            formatInvoiceMoney(item.unitPrice).replace(/^NT\$\s*/, "");
          copy.append(name, meta);
          const total = document.createElement("strong");
          total.className = "invoice-detail-item-total";
          total.textContent = formatInvoiceMoney(lineTotal).replace(/^NT\$\s*/, "$");
          row.append(copy, total);
          displayItems.appendChild(row);
        }
      }
    }

    const integrityMessages = [];
    if (isElectronicInvoice && fields.itemsTotalMatches === true) {
      integrityMessages.push("✓ 商品明細小計與發票總額一致");
    } else if (isElectronicInvoice && fields.itemsTotalMatches === false) {
      integrityMessages.push("商品明細小計與發票總額不同，請核對");
    }
    if (isElectronicInvoice && fields.itemsComplete === false) {
      integrityMessages.push("讀取到的商品筆數與 QR 宣告筆數不同");
    }
    if (fields.itemsRequireReview) {
      integrityMessages.push(fields.itemsReviewed
        ? "✓ 商品明細已由你逐項核對"
        : "照片 OCR 商品候選，請逐項核對；尚未核對前不會帶入");
    }
    if (isElectronicInvoice) {
      const qrWarnings = Array.isArray(fields.qrWarnings) ? fields.qrWarnings : [];
      for (const warning of qrWarnings) {
        const message = String(warning || "").trim();
        if (message && !integrityMessages.includes(message)) integrityMessages.push(message);
      }
    }
    const hasIntegrityWarning = (isElectronicInvoice && (
      fields.qrFormatComplete === false ||
      fields.itemsComplete === false ||
      fields.itemsTotalMatches === false ||
      (Array.isArray(fields.qrWarnings) && fields.qrWarnings.length > 0)
    )) || Boolean(fields.itemsRequireReview && !fields.itemsReviewed);
    if (displayItemsCheck) {
      displayItemsCheck.classList.toggle("is-warning", hasIntegrityWarning);
      displayItemsCheck.textContent = integrityMessages.join("；");
      displayItemsCheck.classList.toggle("hidden", integrityMessages.length === 0);
    }
    const notes = String(fields.supplementalNotes || "").trim();
    if (displayNotes) displayNotes.classList.toggle("hidden", !notes);
    if (displayNotesText) displayNotesText.textContent = notes;
    const validAmount = amount !== "" && Number.isFinite(Number(amount)) && Number(amount) > 0;
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate);
    const ready = validAmount && validDate;
    if (detailStatus) {
      const integrityWarning = (isElectronicInvoice && (
        fields.qrFormatComplete === false ||
        fields.itemsComplete === false ||
        fields.itemsTotalMatches === false ||
        (Array.isArray(fields.qrWarnings) && fields.qrWarnings.length > 0)
      )) || Boolean(fields.itemsRequireReview && !fields.itemsReviewed);
      detailStatus.textContent = !ready
        ? "尚待補齊資料"
        : (fields.itemsRequireReview && !fields.itemsReviewed
          ? "商品候選待核對"
          : (integrityWarning
            ? (isElectronicInvoice && fields.qrFormatComplete === false ? "QR 備援讀取・請核對" : "資料已讀取・請核對")
            : "可帶入記帳"));
      detailStatus.classList.toggle("is-warning", !ready || integrityWarning);
    }
  }

  function renderReview(fields) {
    if (!reviewPanel || !fields) return;
    merchantInput.value = fields.merchant || "";
    merchantAddress = String(fields.merchantAddress || "");
    fields.originalQrWarnings = Array.isArray(fields.qrWarnings) ? fields.qrWarnings.slice() : [];
    fields.originalItemsComplete = fields.itemsComplete;
    fields.itemsManuallyEdited = false;
    fields.itemsReviewed = !fields.itemsRequireReview;
    if (invoiceItemEditor) invoiceItemEditor.classList.add("hidden");
    if (invoiceItemEditToggle) {
      invoiceItemEditToggle.textContent = fields.itemsRequireReview ? "核對商品" : "修正商品";
      invoiceItemEditToggle.setAttribute("aria-expanded", "false");
    }
    if (invoiceItemEditorList) invoiceItemEditorList.replaceChildren();
    amountInput.value = fields.amount || "";
    dateInput.value = fields.date || "";
    invoiceNumberInput.value = fields.invoiceNumber || "";
    sellerTaxIdInput.value = fields.sellerTaxId || "";
    buyerTaxIdInput.value = fields.buyerTaxId || "";
    const itemLines = (fields.items || []).map((item) =>
      item.name + " × " + item.quantity + "，單價 " + item.unitPrice
    );
    if (fields.supplementalNotes) itemLines.push("補充說明：" + fields.supplementalNotes);
    itemsInput.value = itemLines.join("\n");
    const itemSummary = $("local-receipt-items-summary");
    const itemCount = Array.isArray(fields.items) ? fields.items.length : 0;
    if (itemSummary) {
      itemSummary.textContent = itemCount
        ? (fields.itemsRequireReview ? "照片 OCR 商品候選（" : "商品明細預覽（") + itemCount + " 項）" +
          (fields.itemsRequireReview ? "・待核對" :
            (fields.itemsTotalMatches === true ? "・小計與總額一致" : (fields.itemsTotalMatches === false ? "・請核對小計" : "")))
        : "商品明細預覽（未讀取）";
    }
    const receiptTypeField = receiptTypeSelect?.closest(".local-receipt-type-field");
    if (receiptTypeField) receiptTypeField.classList.toggle("hidden", Boolean(fields.hasElectronicQr));
    const sources = fields.fieldSources || {};
    for (const field of Object.keys(reviewSourceHints)) {
      setReviewSource(field, sources[field] || (fields[field] ? "ocr" : "none"));
    }
    syncReceiptTypeSelections("auto");
    reviewPanel.classList.remove("hidden");
    if (invoiceEditDetails) {
      invoiceEditDetails.open = !Boolean(fields.hasElectronicQr) && fields.type === "unknown";
    }
    if (invoiceEditSummary) {
      invoiceEditSummary.textContent = fields.hasElectronicQr
        ? "編輯發票資料（需要修改時再展開）"
        : "編輯收據資料（需要修改時再展開）";
    }
    updateReviewReadiness();
    if (!merchantInput.value.trim() && fields.hasElectronicQr) {
      setReviewSource("merchant", "none");
    }
  }

  function renderQrDiagnostics(codeResults) {
    const qrCodes = (Array.isArray(codeResults) ? codeResults : []).filter((item) =>
      /qr/i.test(String(item.format || "")) || String(item.value || "").startsWith("**")
    );
    const leftCode = qrCodes.find((item) => item.side === "left") ||
      qrCodes.find((item) => !String(item.value || "").startsWith("**"));
    const rightCode = qrCodes.find((item) => item.side === "right") ||
      qrCodes.find((item) => String(item.value || "").startsWith("**"));
    const leftValue = String(leftCode?.value || "");
    const rightValue = String(rightCode?.value || "");
    const hasQrPayload = Boolean(leftValue || rightValue);

    if (qrDiagnosticsPanel) qrDiagnosticsPanel.classList.toggle("hidden", !hasQrPayload);
    if (reviewLeftQrContent) reviewLeftQrContent.textContent = leftValue || "尚未讀取左側 QR Code。";
    if (reviewRightQrContent) reviewRightQrContent.textContent = rightValue || "尚未讀取右側 QR Code.";

    const leftCopyButton = qrDiagnosticsPanel?.querySelector('[data-qr-copy-side="left"]');
    const rightCopyButton = qrDiagnosticsPanel?.querySelector('[data-qr-copy-side="right"]');
    if (leftCopyButton) leftCopyButton.disabled = !leftValue;
    if (rightCopyButton) rightCopyButton.disabled = !rightValue;
  }

  function copyTextFallback(value) {
    const input = document.createElement("textarea");
    input.value = value;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    input.style.pointerEvents = "none";
    document.body.appendChild(input);
    input.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (_error) {
      copied = false;
    }
    input.remove();
    return copied;
  }

  qrDiagnosticsPanel?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-qr-copy-side]");
    if (!button || button.disabled) return;
    const side = button.dataset.qrCopySide;
    const target = side === "left" ? reviewLeftQrContent : reviewRightQrContent;
    const value = String(target?.textContent || "");
    if (!value || value.startsWith("尚未讀取")) return;

    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(value);
        } catch (_clipboardError) {
          if (!copyTextFallback(value)) throw _clipboardError;
        }
      } else if (!copyTextFallback(value)) {
        throw new Error("copy unavailable");
      }
      setStatus(side === "left" ? "已複製左側基本資料 QR 原始內容。" : "已複製右側商品明細 QR 原始內容。");
    } catch (_error) {
      setStatus("無法自動複製，請直接選取該欄原始內容後複製。", true);
    }
  });

  function renderCandidates(fields, codeResults) {
    candidates.replaceChildren();
    const pieces = [];
    const typeName = receiptTypeLabel();
    if (fields.hasElectronicQr) {
      // The review form already shows invoice amount, date and merchant. Keep only
      // the useful QR/item summary here instead of repeating every parsed field.
      const itemCount = Array.isArray(fields.items) ? fields.items.length : 0;
      pieces.push("電子發票 QR Code 已解析");
      if (itemCount) pieces.push("商品明細 " + itemCount + " 項");
      if (fields.itemsTotalMatches === true) pieces.push("商品小計與總額一致");
      if (itemCount && fields.itemsTotalMatches === false) pieces.push("商品小計與總額不同，請核對");
      if (fields.qrFormatComplete === false) pieces.push("QR 驗證資訊缺漏（已採備援解析）");
    } else {
      pieces.push("憑證種類：" + typeName);
      if (fields.merchant) pieces.push("商家：" + fields.merchant);
      if (fields.date) pieces.push("日期：" + fields.date);
      if (fields.amount) pieces.push("總金額：NT$ " + fields.amount);
      if (fields.invoiceNumber) pieces.push("發票號碼：" + fields.invoiceNumber);
      if (fields.sellerTaxId) pieces.push("賣方統編：" + fields.sellerTaxId);
      if (fields.buyerTaxId) pieces.push("買方統編：" + fields.buyerTaxId);
      if (fields.items && fields.items.length) pieces.push("商品明細：" + fields.items.length + " 項");
      if (fields.itemsTotalMatches === true) pieces.push("商品小計 NT$ " + fields.itemsTotal + "（與發票總額一致）");
      if (fields.supplementalNotes) pieces.push("商品補充說明：" + fields.supplementalNotes);
      if (fields.qrFormatComplete === false) pieces.push("QR 加密驗證資訊缺漏（已採備援解析）");
      if (codeResults.length) pieces.push("本機解碼 " + codeResults.length + " 個 QR Code／條碼");
    }
    for (const value of pieces) {
      const item = document.createElement("span");
      item.className = "local-receipt-candidate";
      item.textContent = value;
      candidates.appendChild(item);
    }
    candidates.classList.toggle("hidden", pieces.length === 0);
    updateReviewReadiness();
  }

  function clearPhoto() {
    stopInvoiceScanner();
    stopLiveReceiptCamera();
    if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
    activeFile = null;
    parsedFields = null;
    merchantAddress = "";
    cameraInput.value = "";
    fileInput.value = "";
    textArea.value = "";
    progressBar.style.width = "0%";
    workspace.classList.add("hidden");
    candidates.replaceChildren();
    candidates.classList.add("hidden");
    qrDiagnosticsPanel?.classList.add("hidden");
    if (reviewLeftQrContent) reviewLeftQrContent.textContent = "尚未讀取左側 QR Code。";
    if (reviewRightQrContent) reviewRightQrContent.textContent = "尚未讀取右側 QR Code。";
    reviewPanel?.classList.add("hidden");
    syncReceiptTypeSelections("auto");
    fillButton.disabled = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.removeAttribute("src");
    setStatus("辨識資料已清除。尚未上傳或儲存任何照片或發票。");
  }

  async function handleFile(file, predecodedCodes = null) {
    if (!file) return;
    window.__familyReceiptPhotoReturned = true;
    if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setStatus("目前試用版只支援 JPG、PNG、WebP 圖片；PDF 與其他格式尚未開放。", true);
      return;
    }
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      setStatus("照片大小必須大於 0，且不可超過 10 MB。", true);
      return;
    }

    activeFile = file;
    cameraInput.value = "";
    fileInput.value = "";
    parsedFields = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.classList.remove("hidden");
    progressBar.parentElement?.classList.remove("hidden");
    textArea.value = "";
    progressBar.style.width = "0%";
    workspace.classList.remove("hidden");
    candidates.replaceChildren();
    candidates.classList.add("hidden");
    qrDiagnosticsPanel?.classList.add("hidden");
    if (reviewLeftQrContent) reviewLeftQrContent.textContent = "尚未讀取左側 QR Code。";
    if (reviewRightQrContent) reviewRightQrContent.textContent = "尚未讀取右側 QR Code。";
    reviewPanel?.classList.add("hidden");
    fillButton.disabled = true;
    setBusy(true);

    try {
      // QR / 1D barcode decoding also happens in this browser; it does not upload the photo.
      const codeResults = Array.isArray(predecodedCodes) && predecodedCodes.length
        ? predecodedCodes
        : await decodeLocalCodes(file);
      renderQrDiagnostics(codeResults);
      const basicQrCode = codeResults.find((item) =>
        /qr/i.test(String(item.format || "")) && !String(item.value || "").startsWith("**")
      );
      const basicQrInspection = basicQrCode
        ? window.FamilyReceiptParser.inspectTaiwanInvoiceQr(basicQrCode.value, null)
        : null;
      const currentWorker = await getWorker();
      setStatus("正在本機辨識照片，照片不會傳送到伺服器或 Google。");
      const ocrCanvas = await loadImageCanvas(file, MAX_OCR_IMAGE_EDGE);
      const result = await currentWorker.recognize(ocrCanvas);
      const recognizedText = (result && result.data && result.data.text || "").trim();
      const codeText = codeResults.map((item, index) => "\n[" + item.format + " " + (index + 1) + "] " + item.value).join("");
      textArea.value = recognizedText + (codeText ? "\n\n本機條碼解碼結果：" + codeText : "");
      parsedFields = window.FamilyReceiptParser.parseReceiptData(recognizedText, codeResults);
      renderReview(parsedFields);
      renderCandidates(parsedFields, codeResults);
      if (!recognizedText && !codeResults.length) {
        setStatus("沒有辨識到文字或條碼。請把憑證放平、拍清楚、避免反光後再試一次。", true);
      } else if (parsedFields.hasElectronicQr && parsedFields.qrFormatComplete === false) {
        const itemCheck = parsedFields.itemsTotalMatches === true
          ? "商品小計與發票總額一致"
          : (parsedFields.itemsTotalMatches === false ? "商品小計與發票總額不一致，請特別核對" : "商品明細尚未完整，請核對");
        setStatus("已讀取電子發票基本 QR 資料，但缺少標準 24 碼加密驗證資訊，並非完整規格驗證；" + itemCheck + "。日期、總金額及發票號碼採 QR 欄位，請核對後再帶入。資料不會自動建立支出。");
      } else if (parsedFields.hasElectronicQr) {
        setStatus("已成功解析電子發票基本 QR Code，日期、總金額及發票號碼已優先採用 QR 資料；請再核對商家與其他欄位。資料不會自動建立支出。");
      } else if (basicQrCode && basicQrInspection && !basicQrInspection.valid) {
        setStatus("左側基本資料 QR 格式未通過：" + basicQrInspection.message + "。原始解碼內容已保留在「檢視原始辨識文字與 QR Code 內容」，請勿將候選金額視為已驗證資料。", true);
      } else if (codeResults.some((item) => /qr/i.test(String(item.format || "")))) {
        setStatus("照片有讀到 QR Code，但尚未取得有效的左側基本資料碼；目前欄位是文字辨識候選值，請核對日期與金額，必要時手動補上。", true);
      } else if (parsedFields.type === "unknown") {
        setStatus("已取得文字，但無法可靠判斷憑證種類。請手動選擇種類並核對欄位；不確定的資料請自行補上。", true);
      } else {
        const itemHint = parsedFields.itemsRequireReview
          ? "另整理出 " + parsedFields.items.length + " 項商品候選，請點「核對商品」逐列確認。"
          : "未整理出可確認的商品列，可在收據明細卡中手動新增。";
        setStatus("本機辨識完成。未讀取到有效電子發票 QR Code，日期及金額是文字辨識候選值；" +
          itemHint + " 請核對後再帶入，資料不會自動建立支出。");
      }
    } catch (error) {
      parsedFields = null;
      fillButton.disabled = true;
      setStatus(error && error.message ? error.message : "本機辨識失敗，請重新拍照或稍後再試。", true);
    } finally {
      setBusy(false);
      if (parsedFields) {
        fillButton.disabled = !hasReviewData() ||
          Boolean(parsedFields?.itemsRequireReview && !parsedFields.itemsReviewed);
        // Close the camera overlay first, then bring the actual review card into view.
        window.setTimeout(() => {
          const target = qrDiagnosticsPanel && !qrDiagnosticsPanel.classList.contains("hidden")
            ? qrDiagnosticsPanel
            : (reviewPanel && !reviewPanel.classList.contains("hidden") ? reviewPanel : workspace);
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 180);
      }
    }
  }

  let transactionDateWasEdited = false;
  const transactionDateField = $("transaction-date");
  const transactionForm = $("transaction-form");

  // App resets the date to today when a new draft starts. Track actual user
  // edits separately so importing a receipt can replace that untouched default.
  transactionForm?.addEventListener("reset", () => {
    transactionDateWasEdited = false;
  });
  transactionDateField?.addEventListener("input", () => {
    transactionDateWasEdited = true;
  });
  transactionDateField?.addEventListener("change", () => {
    transactionDateWasEdited = true;
  });

  function fillTransactionForm() {
    if (!hasReviewData()) return;

    // Receipt import always creates a new expense. Never let it overwrite an
    // existing transaction that is currently being edited.
    if (invoiceItemEditorIsOpen() && !syncInvoiceItemEdits()) {
      setStatus("商品明細尚有未完成的修正，請填妥或移除空白商品列後再帶入。", true);
      return;
    }

    const editingExistingTransaction =
      $("transaction-form-title")?.textContent.includes("修改") ||
      $("transaction-submit")?.textContent.includes("儲存修改");
    if (parsedFields?.itemsRequireReview && !parsedFields.itemsReviewed) {
      setStatus("這些商品是照片 OCR 候選，請先按「核對商品」，逐項確認後按「完成核對」，再帶入記帳。", true);
      return;
    }

    if (editingExistingTransaction) {
      setStatus("目前正在修改既有交易。為避免發票資料覆蓋原紀錄，請先儲存或取消這次修改，再重新按「帶入記帳表單」。");
      return;
    }

    const type = $("transaction-type");
    if (type.value !== "expense") {
      type.value = "expense";
      type.dispatchEvent(new Event("change", { bubbles: true }));
    }

    const merchant = merchantInput.value.trim();
    const amount = amountInput.value.trim();
    const date = dateInput.value.trim();
    const invoiceNumber = invoiceNumberInput.value.trim();
    const sellerTaxId = sellerTaxIdInput.value.trim();
    const buyerTaxId = buyerTaxIdInput.value.trim();
    const itemLines = itemsInput.value.trim();
    const amountField = $("transaction-amount");
    const dateField = $("transaction-date");
    const referenceField = $("transaction-reference");
    const descriptionField = $("transaction-description");
    const noteField = $("transaction-note");
    const purchaseItemsList = $("purchase-items-list");
    const structuredItems = Array.isArray(parsedFields && parsedFields.items)
      ? parsedFields.items
      : [];
    const allowStructuredItems = !parsedFields?.itemsRequireReview || parsedFields.itemsReviewed;
    const preservedFields = [];

    // Merge into the current draft rather than resetting it. Existing account,
    // category, notes and manually entered values remain untouched.
    if (amount && !amountField.value.trim()) {
      amountField.value = amount;
    } else if (amountField.value.trim()) {
      preservedFields.push("原有金額");
    }

    if (date && !transactionDateWasEdited) {
      dateField.value = date;
    } else if (dateField.value.trim()) {
      preservedFields.push("原有日期");
    }

    if (invoiceNumber && !referenceField.value.trim()) {
      referenceField.value = invoiceNumber;
    } else if (referenceField.value.trim()) {
      preservedFields.push("原有單號");
    }

    if (merchant && !descriptionField.value.trim()) {
      descriptionField.value = merchant.slice(0, 255);
    } else if (descriptionField.value.trim()) {
      preservedFields.push("原有說明");
    }
    if (!merchant && !descriptionField.value.trim()) {
      descriptionField.value = "發票／收據消費（請補商家名稱）";
    }

    if (window.setTransactionPurchaseItems && structuredItems.length && allowStructuredItems &&
        (!purchaseItemsList || purchaseItemsList.children.length === 0)) {
      window.setTransactionPurchaseItems(
        structuredItems.map((item) => ({
          item_name: item.name,
          quantity: item.quantity,
          unit: null,
          unit_price: item.unitPrice
        })),
        { autoAmount: false }
      );
    } else if (purchaseItemsList?.children.length) {
      preservedFields.push("原有商品明細");
    }

    const noteParts = [];
    noteParts.push("憑證種類：" + receiptTypeLabel());
    if (sellerTaxId) noteParts.push("賣方統編：" + sellerTaxId);
    if (buyerTaxId) noteParts.push("買方統編：" + buyerTaxId);
    if (itemLines && !structuredItems.length) {
      noteParts.push("OCR 商品明細文字（尚未拆成結構化明細，請人工核對）：\\n" + itemLines);
    }
    if (noteParts.length && !noteField.value.trim()) {
      noteField.value = noteParts.join("\n");
    } else if (noteField.value.trim()) {
      preservedFields.push("原有備註");
    }

    const transactionPanel = $("transaction-form-panel");
    transactionPanel.classList.remove("hidden");
    window.setTimeout(() => transactionPanel.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    const preservedMessage = preservedFields.length
      ? "已保留你先前輸入的" + Array.from(new Set(preservedFields)).join("、") + "；本次只補入空白欄位。"
      : "已帶入辨識資料並保留目前帳戶與分類選擇。";
    setStatus(preservedMessage + "請再核對金額、商家、帳戶及分類，最後按「新增紀錄」才會正式入帳。");
  }

    function disposeLocalReceiptSession() {
    clearPhoto();
    if (worker) {
      const currentWorker = worker;
      worker = null;
      workerPromise = null;
      currentWorker.terminate().catch(() => {});
    }
  }

  // Do not leave a previous family member's receipt photo in the page after changing family or signing out.
  $("logout-button")?.addEventListener("click", disposeLocalReceiptSession);
  $("family-list")?.addEventListener("click", (event) => {
    if (event.target.closest(".family-card")) clearPhoto();
  });
  $("close-transactions")?.addEventListener("click", clearPhoto);

  async function stopLiveReceiptCamera() {
    if (liveReceiptStream) {
      liveReceiptStream.getTracks().forEach((track) => track.stop());
      liveReceiptStream = null;
    }
    if (liveCameraVideo) liveCameraVideo.srcObject = null;
    if (liveCameraPanel) liveCameraPanel.classList.add("hidden");
    if (liveCameraCapture) liveCameraCapture.disabled = true;
    document.body.classList.remove("receipt-camera-open");
  }

  function openNativeReceiptCameraFallback() {
    if (window.prepareReceiptCaptureReturn) window.prepareReceiptCaptureReturn();
    cameraInput.click();
  }

  function getRememberedReceiptCameraId() {
    try { return localStorage.getItem(RECEIPT_CAMERA_STORAGE_KEY) || ""; } catch (_error) { return ""; }
  }

  function rememberReceiptCameraId(deviceId) {
    if (!deviceId) return;
    try { localStorage.setItem(RECEIPT_CAMERA_STORAGE_KEY, deviceId); } catch (_error) {}
  }

  function renderReceiptCameraOptions(devices, selectedId = "") {
    if (!liveCameraSelect) return;
    const cameras = devices.filter((device) =>
      device.kind === "videoinput" && !/front|user|selfie|前置/i.test(device.label)
    );
    liveCameraSelect.replaceChildren();
    cameras.forEach((device, index) => {
      const option = document.createElement("option");
      option.value = device.deviceId;
      const label = device.label || ("後置鏡頭 " + (index + 1));
      option.textContent = label + (isUltraWideCameraLabel(label) ? "（超廣角，較不適合收據）" : "");
      liveCameraSelect.appendChild(option);
    });
    if (selectedId && cameras.some((device) => device.deviceId === selectedId)) {
      liveCameraSelect.value = selectedId;
    }
    liveCameraSelect.disabled = cameras.length < 2;
  }

  function stopReceiptCameraTracks() {
    if (liveReceiptStream) {
      liveReceiptStream.getTracks().forEach((track) => track.stop());
      liveReceiptStream = null;
    }
    if (liveCameraVideo) liveCameraVideo.srcObject = null;
    liveReceiptDeviceId = "";
    if (liveCameraCapture) liveCameraCapture.disabled = true;
  }

  async function openReceiptCameraStream(deviceId = "") {
    const video = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30, max: 30 }
    };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: "environment" };

    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    const track = stream.getVideoTracks()[0] || null;
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("沒有取得可用的後置鏡頭。");
    }

    try {
      await configureInvoiceCameraTrack(track);
      liveCameraVideo.srcObject = stream;
      await liveCameraVideo.play();
      liveReceiptStream = stream;
      liveReceiptDeviceId = track.getSettings?.().deviceId || deviceId;
      if (liveReceiptDeviceId) rememberReceiptCameraId(liveReceiptDeviceId);
      if (liveCameraCapture) liveCameraCapture.disabled = false;
      return liveReceiptDeviceId;
    } catch (error) {
      stream.getTracks().forEach((item) => item.stop());
      liveCameraVideo.srcObject = null;
      throw error;
    }
  }

  function receiptCameraLabel(deviceId) {
    const option = Array.from(liveCameraSelect?.options || []).find((item) => item.value === deviceId);
    return option?.textContent || "後置主鏡頭";
  }

  async function stopLiveReceiptCamera() {
    stopReceiptCameraTracks();
    if (liveCameraPanel) liveCameraPanel.classList.add("hidden");
    document.body.classList.remove("receipt-camera-open");
  }

  function openNativeReceiptCameraFallback() {
    if (window.prepareReceiptCaptureReturn) window.prepareReceiptCaptureReturn();
    cameraInput.click();
  }

  async function startLiveReceiptCamera() {
    if (!liveCameraPanel || !liveCameraVideo) {
      openNativeReceiptCameraFallback();
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setStatus("目前瀏覽器無法直接開啟相機，改用裝置拍照功能。");
      openNativeReceiptCameraFallback();
      return;
    }

    liveCameraPanel.classList.remove("hidden");
    document.body.classList.add("receipt-camera-open");
    liveCameraStatus.textContent = "正在辨識後置鏡頭，優先選擇 1× 主鏡頭…";
    if (liveCameraSelect) liveCameraSelect.disabled = true;

    let bootstrapStream = null;
    try {
      // Temporarily open the default rear camera to unlock device labels.
      // Do not attach this preview: it may be the phone's ultra-wide lens.
      bootstrapStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 }
        }
      });
      const activeTrack = bootstrapStream.getVideoTracks()[0] || null;
      const activeDeviceId = activeTrack?.getSettings?.().deviceId || "";
      const devices = await navigator.mediaDevices.enumerateDevices();
      const preferred = preferredRearCamera(
        devices,
        getRememberedReceiptCameraId(),
        activeDeviceId
      );
      renderReceiptCameraOptions(devices, preferred?.deviceId || activeDeviceId);

      if (preferred?.deviceId && preferred.deviceId !== activeDeviceId) {
        bootstrapStream.getTracks().forEach((track) => track.stop());
        bootstrapStream = null;
        try {
          await openReceiptCameraStream(preferred.deviceId);
        } catch (_preferredError) {
          // Some browsers expose device IDs that cannot be reopened with exact matching.
          await openReceiptCameraStream("");
        }
      } else {
        liveReceiptStream = bootstrapStream;
        bootstrapStream = null;
        await configureInvoiceCameraTrack(activeTrack);
        liveCameraVideo.srcObject = liveReceiptStream;
        await liveCameraVideo.play();
        liveReceiptDeviceId = activeDeviceId;
        if (liveReceiptDeviceId) rememberReceiptCameraId(liveReceiptDeviceId);
        liveCameraCapture.disabled = false;
      }

      if (liveCameraSelect && liveReceiptDeviceId) liveCameraSelect.value = liveReceiptDeviceId;
      const label = receiptCameraLabel(liveReceiptDeviceId);
      liveCameraStatus.textContent =
        "目前使用：" + label + "。已優先選擇一般 1× 主鏡頭並啟用連續自動對焦；畫面若仍不清楚，可在上方切換其他後置鏡頭。";
    } catch (error) {
      if (bootstrapStream) bootstrapStream.getTracks().forEach((track) => track.stop());
      await stopLiveReceiptCamera();
      setStatus(error?.name === "NotAllowedError"
        ? "相機權限未開啟。請允許瀏覽器使用相機，或改用選擇照片。"
        : (error?.message || "無法啟動後置主鏡頭，請改用選擇照片。"), true);
    }
  }

  async function switchLiveReceiptCamera(deviceId) {
    if (!deviceId || deviceId === liveReceiptDeviceId || !liveCameraPanel || liveCameraPanel.classList.contains("hidden")) return;
    const previousDeviceId = liveReceiptDeviceId;
    if (liveCameraCapture) liveCameraCapture.disabled = true;
    liveCameraStatus.textContent = "正在切換至所選後置鏡頭…";
    stopReceiptCameraTracks();
    try {
      await openReceiptCameraStream(deviceId);
      if (liveCameraSelect) liveCameraSelect.value = liveReceiptDeviceId;
      liveCameraStatus.textContent = "目前使用：" + receiptCameraLabel(liveReceiptDeviceId) + "。已記住這個鏡頭，下次拍攝會優先使用。";
    } catch (_error) {
      try {
        await openReceiptCameraStream(previousDeviceId || "");
        if (liveCameraSelect) liveCameraSelect.value = liveReceiptDeviceId;
        liveCameraStatus.textContent = "所選鏡頭無法啟動，已恢復原本鏡頭：" + receiptCameraLabel(liveReceiptDeviceId) + "。";
      } catch (restoreError) {
        liveCameraStatus.textContent = restoreError?.message || "鏡頭切換失敗，請關閉後重新開啟相機。";
      }
    }
  }

  cameraButton.addEventListener("click", startLiveReceiptCamera);
  liveCameraClose?.addEventListener("click", stopLiveReceiptCamera);
  liveCameraSelect?.addEventListener("change", () => switchLiveReceiptCamera(liveCameraSelect.value));
  liveCameraGallery?.addEventListener("click", async () => {
    await stopLiveReceiptCamera();
    if (window.prepareReceiptCaptureReturn) window.prepareReceiptCaptureReturn();
    fileInput.click();
  });
  liveCameraCapture?.addEventListener("click", async () => {
    if (!liveReceiptStream || !liveCameraVideo.videoWidth || isProcessing) return;
    liveCameraCapture.disabled = true;
    liveCameraStatus.textContent = "正在擷取照片…";
    try {
      const canvas = document.createElement("canvas");
      canvas.width = liveCameraVideo.videoWidth;
      canvas.height = liveCameraVideo.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("無法擷取相機畫面，請重試。");
      context.drawImage(liveCameraVideo, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(
        (value) => value ? resolve(value) : reject(new Error("照片產生失敗，請重新拍攝。")),
        "image/jpeg", 0.92
      ));
      const file = new File([blob], "receipt-" + Date.now() + ".jpg", { type: "image/jpeg" });
      await stopLiveReceiptCamera();
      handleFile(file);
    } catch (error) {
      liveCameraStatus.textContent = error?.message || "拍照失敗，請再試一次。";
      liveCameraCapture.disabled = false;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && liveCameraPanel && !liveCameraPanel.classList.contains("hidden")) {
      stopLiveReceiptCamera();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && liveReceiptStream) stopLiveReceiptCamera();
  });
  window.addEventListener("pagehide", () => stopLiveReceiptCamera());
  chooseButton.addEventListener("click", () => {
    if (window.prepareReceiptCaptureReturn) window.prepareReceiptCaptureReturn();
    fileInput.click();
  });
  const handleFileInputChange = (input, label) => {
    const file = input.files && input.files[0];
    if (file) {
      handleFile(file);
    } else {
      if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
      setStatus(label + "已取消；目前資料沒有變更。");
    }
  };
  cameraInput.addEventListener("change", async () => {
    const file = cameraInput.files && cameraInput.files[0];
    if (!file) {
      if (pendingInvoiceCameraCapture) setStatus("沒有取得照片；你可以重新拍攝或選擇手機照片。", true);
      pendingInvoiceCameraCapture = false;
      if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
      return;
    }
    if (!pendingInvoiceCameraCapture) {
      handleFile(file);
      return;
    }
    pendingInvoiceCameraCapture = false;
    setStatus("照片已取得，正在本機尋找發票 QR Code…");
    try {
      const codes = await decodeInvoicePhotoWithJsQr(file);
      const basic = codes.find((item) => window.FamilyReceiptParser.parseTaiwanInvoiceQr(item.value, null));
      if (!basic) {
        setStatus("照片已拍好，但未讀到發票基本 QR Code。請讓 QR Code 佔畫面大一點、避開反光，再拍一次。", true);
        await handleFile(file, codes);
        return;
      }
      const detail = codes.find((item) => String(item.value || "").startsWith("**"));
      const verified = window.FamilyReceiptParser.parseTaiwanInvoiceQr(basic.value, detail?.value || null);
      if (!verified) {
        setStatus("已讀到 QR Code，但發票資料格式不完整；仍會保留照片供本機辨識與人工核對。", true);
      } else {
        setStatus("已讀取發票基本 QR Code，正在帶入日期、金額與發票號碼…");
      }
      await handleFile(file, codes);
    } catch (error) {
      setStatus(error && error.message ? error.message : "照片 QR Code 辨識失敗，請重新拍攝或選擇照片。", true);
      await handleFile(file);
    }
  });
  fileInput.addEventListener("change", () => handleFileInputChange(fileInput, "選擇照片"));
  cameraInput.addEventListener("cancel", () => {
    pendingInvoiceCameraCapture = false;
    if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
    setStatus("已取消拍照；仍可重新拍攝或選擇手機照片。");
  });
  fileInput.addEventListener("cancel", () => {
    if (window.clearReceiptCaptureReturn) window.clearReceiptCaptureReturn();
    setStatus("已取消選擇照片；目前資料沒有變更。");
  });
  clearButton.addEventListener("click", clearPhoto);
  fillButton.addEventListener("click", fillTransactionForm);
  invoiceItemEditToggle?.addEventListener("click", () => {
    if (!parsedFields || !invoiceItemEditor || !invoiceItemEditToggle) return;
    const opening = invoiceItemEditor.classList.contains("hidden");
    if (opening) {
      renderInvoiceItemEditor(parsedFields.items || []);
      invoiceItemEditor.classList.remove("hidden");
      invoiceItemEditToggle.textContent = parsedFields.itemsRequireReview ? "完成核對" : "完成修正";
      invoiceItemEditToggle.setAttribute("aria-expanded", "true");
      updateReviewReadiness();
    } else {
      if (!syncInvoiceItemEdits()) {
        setStatus("請先完成商品名稱、數量及單價，或移除尚未填寫的商品列。", true);
        return;
      }
      invoiceItemEditor.classList.add("hidden");
      if (parsedFields.itemsRequireReview) parsedFields.itemsReviewed = true;
      invoiceItemEditToggle.textContent = parsedFields.itemsRequireReview
        ? "商品已核對"
        : (parsedFields.itemsManuallyEdited ? "已修正商品" : "修正商品");
      invoiceItemEditToggle.setAttribute("aria-expanded", "false");
      updateReviewReadiness();
    }
  });
  invoiceItemAddButton?.addEventListener("click", () => {
    appendInvoiceItemEditorRow({ quantity: 1 });
    updateReviewReadiness();
    const lastInput = invoiceItemEditorList?.lastElementChild?.querySelector('[data-field="name"]');
    lastInput?.focus();
  });
  invoiceItemEditorList?.addEventListener("input", () => {
    syncInvoiceItemEdits();
    updateReviewReadiness();
  });
  invoiceItemEditorList?.addEventListener("click", (event) => {
    const removeButton = event.target.closest(".invoice-detail-item-remove");
    if (!removeButton) return;
    removeButton.closest(".invoice-detail-item-edit-row")?.remove();
    syncInvoiceItemEdits();
    updateReviewReadiness();
  });
  receiptTypeSelects.forEach((select) => select.addEventListener("change", handleReceiptTypeChange));
  [merchantInput, amountInput, dateInput, invoiceNumberInput].forEach((input) => {
    input?.addEventListener("input", updateReviewReadiness);
  });
})();
