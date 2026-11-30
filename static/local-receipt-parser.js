(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FamilyReceiptParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const TYPE_LABELS = {
    electronic_invoice: "電子發票證明聯",
    two_part_invoice: "二聯式統一發票",
    three_part_invoice: "三聯式統一發票",
    receipt: "一般收據",
    handwritten: "手寫憑證",
    unknown: "尚待判斷"
  };

  function validDate(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
  }

  function decodeBase64Utf8(value) {
    try {
      const binary = typeof atob === "function"
        ? atob(value)
        : (typeof Buffer !== "undefined" ? Buffer.from(value, "base64").toString("binary") : "");
      if (!binary) return value;
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch (_error) {
      return value;
    }
  }

  function decodeItemName(value, encoding) {
    if (!value) return "";
    if (String(encoding) === "2") return decodeBase64Utf8(value);
    if (String(encoding) === "0") {
      try {
        const bytes = Uint8Array.from(value, (character) => character.charCodeAt(0) & 255);
        return new TextDecoder("big5", { fatal: false }).decode(bytes);
      } catch (_error) {
        return value;
      }
    }
    return value;
  }

  function parseItemTriples(parts, encoding, startAt) {
    const items = [];
    for (let index = startAt || 0; index + 2 < parts.length; index += 3) {
      const name = decodeItemName(parts[index], encoding).trim();
      const quantity = Number(String(parts[index + 1] || "").replace(/,/g, ""));
      const unitPrice = Number(String(parts[index + 2] || "").replace(/,/g, ""));
      if (!name || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) continue;
      items.push({
        name: name.slice(0, 120),
        quantity: quantity,
        unitPrice: unitPrice
      });
    }
    return items;
  }

  function inspectTaiwanInvoiceQr(leftValue, rightValue) {
    const left = String(leftValue || "").trim();
    const right = String(rightValue || "").trim();
    const fail = (code, message) => ({ valid: false, code, message, data: null });
    if (!left) return fail("empty", "尚未讀到左側基本資料 QR Code。");

    // The QR decoder can occasionally return a wrapped text value. Only remove
    // line breaks from the payload; preserve spaces in any product-name extension.
    const normalizedLeft = left.replace(/\r\n?/g, "");
    const headerMatch = normalizedLeft.match(/^([A-Z]{2}\d{8})(\d{3}\d{2}\d{2})(\d{4})([0-9A-F]{16})/i);
    if (!headerMatch) {
      return fail(
        "header",
        "左碼開頭格式不符：應依序包含 10 碼發票號碼、7 碼民國日期、4 碼隨機碼及 16 碼十六進位金額。"
      );
    }

    const extensionSeparator = normalizedLeft.indexOf(":", 45);
    const authStart = extensionSeparator >= 0 ? extensionSeparator - 24 : normalizedLeft.length - 24;
    if (authStart < 53 || authStart > 55) {
      return fail("length", "左碼固定欄位長度不符：基本資料區應為 77 碼（舊式賣方統編補位格式最多容許 79 碼）。");
    }
    const fixedHeaderEnd = authStart + 24;
    if (normalizedLeft.length < fixedHeaderEnd) {
      return fail("truncated", "左碼資料不完整：缺少 24 碼加密驗證資訊。");
    }
    if (extensionSeparator >= 0 && extensionSeparator !== fixedHeaderEnd) {
      return fail("separator", "左碼分隔位置錯誤：加密驗證資訊後應立即接冒號。");
    }

    const invoiceNumber = headerMatch[1].toUpperCase();
    const rocDate = headerMatch[2];
    const randomCode = headerMatch[3];
    const salesHex = normalizedLeft.slice(21, 29);
    const totalHex = normalizedLeft.slice(29, 37);
    const buyerTaxIdRaw = normalizedLeft.slice(37, 45);
    const sellerTaxIdRaw = normalizedLeft.slice(45, authStart);
    const dateMatch = rocDate.match(/^(\d{3})(\d{2})(\d{2})$/);
    const date = dateMatch
      ? validDate(Number(dateMatch[1]) + 1911, Number(dateMatch[2]), Number(dateMatch[3]))
      : null;
    if (!date) return fail("date", "左碼的民國年月日不是有效日期，請重新掃描清晰的左側 QR。");

    const authEnd = extensionSeparator >= 0 ? extensionSeparator : fixedHeaderEnd;
    const auth = normalizedLeft.slice(authStart, authEnd);
    if (auth.length !== 24 || !/^[A-Za-z0-9+/=]{24}$/.test(auth)) {
      return fail("auth", "左碼末段 24 碼加密驗證資訊不完整或含有無效字元。");
    }

    const extension = extensionSeparator >= 0 ? normalizedLeft.slice(extensionSeparator + 1) : "";
    const extensionParts = extension ? extension.split(":") : [];
    const encoding = extensionParts[3] || "1";
    const items = parseItemTriples(extensionParts, encoding, 4);
    const rightItems = right.startsWith("**")
      ? parseItemTriples(right.slice(2).split(":"), encoding, 0)
      : [];

    const normalizeTaxId = (value) => {
      const digits = String(value || "");
      if (!/^\d{8,10}$/.test(digits) || /^0+$/.test(digits)) return null;
      const normalized = digits.slice(-8);
      return /^\d{8}$/.test(normalized) ? normalized : null;
    };

    const parsedSales = Number.parseInt(salesHex, 16);
    const parsedTotal = Number.parseInt(totalHex, 16);
    const data = {
      invoiceNumber,
      date,
      randomCode,
      salesAmount: Number.isFinite(parsedSales) && parsedSales > 0 ? String(parsedSales) : null,
      totalAmount: Number.isFinite(parsedTotal) && parsedTotal > 0 ? String(parsedTotal) : null,
      buyerTaxId: normalizeTaxId(buyerTaxIdRaw),
      sellerTaxId: normalizeTaxId(sellerTaxIdRaw),
      items: items.concat(rightItems),
      itemCount: Number(extensionParts[2]) || null,
      source: "qr"
    };
    return { valid: true, code: "ok", message: "左側基本資料 QR 格式正確。", data };
  }

  function parseTaiwanInvoiceQr(leftValue, rightValue) {
    const inspection = inspectTaiwanInvoiceQr(leftValue, rightValue);
    return inspection.valid ? inspection.data : null;
  }

    function extractTextDate(text) {
    let match = text.match(/(?:^|[^\d])(20\d{2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{1,2})(?!\d)/);
    if (match) {
      const date = validDate(Number(match[1]), Number(match[2]), Number(match[3]));
      if (date) return date;
    }
    match = text.match(/(?:民國\s*)?(\d{2,3})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/);
    if (match) return validDate(Number(match[1]) + 1911, Number(match[2]), Number(match[3]));
    match = text.match(/(?:^|[^\d])(\d{3})(\d{2})(\d{2})(?!\d)/);
    if (match) return validDate(Number(match[1]) + 1911, Number(match[2]), Number(match[3]));
    return null;
  }

  function parseMoney(value) {
    if (!value) return null;
    const normalized = String(value).replace(/[，,\s$元]/g, "").replace(/[^\d.]/g, "");
    const amount = Number(normalized);
    return Number.isFinite(amount) && amount > 0 ? String(amount) : null;
  }

  function extractTextAmount(text) {
    const labelPattern = /(?:總計額|總計|應付金額|應付|合計|實付金額|實付|總金額|總額|金額|TOTAL|AMOUNT\s*DUE)\s*[：:=]?\s*(?:(?:NTD|TWD|NT\s*\$)\s*)?\$?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
    const matches = Array.from(text.matchAll(labelPattern));
    if (matches.length) return parseMoney(matches[matches.length - 1][1]);

    const lineMatches = text.split(/\r?\n/).map((line) => {
      if (!/(總計|應付|合計|實付|TOTAL)/i.test(line)) return null;
      const values = Array.from(line.matchAll(/(?:NTD|TWD|NT\s*\$)?\s*\$?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi));
      return values.length ? parseMoney(values[values.length - 1][1]) : null;
    }).filter(Boolean);
    return lineMatches.length ? lineMatches[lineMatches.length - 1] : null;
  }

  function extractLabeledValue(text, labels, pattern) {
    for (const label of labels) {
      const expression = new RegExp("(?:" + label + ")\\s*[：:]?\\s*(" + pattern + ")", "i");
      const match = text.match(expression);
      if (match) return match[1].trim();
    }
    return null;
  }

  function extractMerchant(text) {
    const explicit = extractLabeledValue(
      text,
      ["商家名稱", "營業人名稱", "賣方名稱", "店家名稱", "店名", "商號"],
      "[^\\r\\n]{2,60}"
    );
    if (explicit) return explicit.replace(/^[：:\s]+/, "").trim().slice(0, 100);

    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const titleIndex = lines.findIndex((line) => /電子發票證明聯|統一發票/.test(line));
    const candidates = lines.slice(0, titleIndex >= 0 ? Math.min(titleIndex, 5) : 3);
    const ignored = /^(電子發票|發票|統一發票|收據|買方|賣方|日期|時間|總計|隨機碼|統編|統一編號|號碼)/;
    const candidate = candidates.find((line) =>
      line.length >= 2 &&
      line.length <= 40 &&
      !ignored.test(line) &&
      !/^\d[\d\s./:-]*$/.test(line) &&
      /[\u3400-\u9fffA-Za-z]/.test(line)
    );
    return candidate ? candidate.replace(/^[#*·\s]+|[#*·\s]+$/g, "").slice(0, 100) : null;
  }

  function detectReceiptType(text, hasElectronicQr) {
    if (hasElectronicQr) return "electronic_invoice";
    if (/三聯式(?:統一)?發票|三聯式/.test(text)) return "three_part_invoice";
    if (/二聯式(?:統一)?發票|二聯式/.test(text)) return "two_part_invoice";
    if (/收據|receipt/i.test(text)) return /手寫|手開/.test(text) ? "handwritten" : "receipt";
    if (/手寫|手開/.test(text)) return "handwritten";
    return "unknown";
  }

  function extractBarcodeInvoiceNumber(codes) {
    for (const code of codes || []) {
      if (!/barcode|code.?39|code.?128|ean/i.test(String(code.format || ""))) continue;
      const value = String(code.value || "").replace(/^\*|\*$/g, "").trim().toUpperCase();
      const match = value.match(/^\d{5}([A-Z]{2}\d{8})\d{4}$/);
      if (match) return match[1];
    }
    return null;
  }

  function parseReceiptData(text, codeResults) {
    const sourceText = String(text || "");
    const codes = Array.isArray(codeResults) ? codeResults : [];
    const qrCodes = codes.filter((item) => /qr/i.test(String(item.format || "")) || String(item.value || "").startsWith("**"));
    let leftQr = qrCodes.find((item) => item.side === "left" && !String(item.value || "").startsWith("**"));
    let rightQr = qrCodes.find((item) => item.side === "right" && String(item.value || "").startsWith("**"));
    if (!leftQr) leftQr = qrCodes.find((item) => !String(item.value || "").startsWith("**") && String(item.value || "").length >= 77);
    if (!rightQr) rightQr = qrCodes.find((item) => String(item.value || "").startsWith("**"));

    const qr = leftQr ? parseTaiwanInvoiceQr(leftQr.value, rightQr && rightQr.value) : null;
    const textInvoiceNumber = (sourceText.match(/\b([A-Z]{2})[\s-]?(\d{8})\b/i) || []);
    const barcodeInvoiceNumber = extractBarcodeInvoiceNumber(codes);
    const invoiceNumber = qr && qr.invoiceNumber
      ? qr.invoiceNumber
      : (textInvoiceNumber[1] ? textInvoiceNumber[1].toUpperCase() + textInvoiceNumber[2] : barcodeInvoiceNumber);
    const invoiceNumberSource = qr && qr.invoiceNumber
      ? "qr"
      : (textInvoiceNumber[1] ? "ocr" : (barcodeInvoiceNumber ? "barcode" : "none"));

    const sellerTaxId = qr && qr.sellerTaxId
      ? qr.sellerTaxId
      : extractLabeledValue(sourceText, ["賣方統編", "賣方統一編號", "賣方"], "\\d{8}");
    const buyerTaxId = qr && qr.buyerTaxId
      ? qr.buyerTaxId
      : extractLabeledValue(sourceText, ["買方統編", "買方統一編號", "買方"], "\\d{8}");

    const fields = {
      type: detectReceiptType(sourceText, Boolean(qr)),
      merchant: extractMerchant(sourceText),
      date: qr && qr.date ? qr.date : extractTextDate(sourceText),
      amount: qr && qr.totalAmount ? qr.totalAmount : extractTextAmount(sourceText),
      invoiceNumber: invoiceNumber || null,
      sellerTaxId: sellerTaxId || null,
      buyerTaxId: buyerTaxId || null,
      items: qr ? qr.items : [],
      source: qr ? "qr" : "ocr",
      hasElectronicQr: Boolean(qr),
      codeCount: codes.length,
      // Per-field provenance distinguishes QR values from OCR candidates.
      fieldSources: {
        merchant: extractMerchant(sourceText) ? "ocr" : "none",
        date: qr && qr.date ? "qr" : (extractTextDate(sourceText) ? "ocr" : "none"),
        amount: qr && qr.totalAmount ? "qr" : (extractTextAmount(sourceText) ? "ocr" : "none"),
        invoiceNumber: invoiceNumberSource
      }
    };
    fields.typeLabel = TYPE_LABELS[fields.type] || TYPE_LABELS.unknown;
    return fields;
  }

  return {
    TYPE_LABELS: TYPE_LABELS,
    parseTaiwanInvoiceQr: parseTaiwanInvoiceQr,
    inspectTaiwanInvoiceQr: inspectTaiwanInvoiceQr,
    parseReceiptData: parseReceiptData,
    detectReceiptType: detectReceiptType
  };
});
