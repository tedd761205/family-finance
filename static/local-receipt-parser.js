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

  function parseItemDetails(parts, encoding, maxItems) {
    const values = Array.isArray(parts) ? parts.slice() : [];
    let index = 0;
    // Some POS systems emit an empty delimiter immediately before the first item.
    while (index < values.length && String(values[index] || "").trim() === "") index += 1;

    const items = [];
    const limit = Number.isFinite(maxItems) && maxItems >= 0 ? maxItems : Infinity;
    while (index + 2 < values.length && items.length < limit) {
      const name = decodeItemName(values[index], encoding).trim();
      const quantityText = String(values[index + 1] || "").trim().replace(/,/g, "");
      const priceText = String(values[index + 2] || "").trim().replace(/,/g, "");
      const quantity = Number(quantityText);
      const unitPrice = Number(priceText);
      if (!name || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(quantityText) ||
          !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(priceText) ||
          !Number.isFinite(quantity) || quantity <= 0 ||
          !Number.isFinite(unitPrice) || unitPrice < 0) break;

      items.push({
        name: name.slice(0, 120),
        quantity,
        unitPrice
      });
      index += 3;
    }

    return {
      items,
      // Remaining text belongs to the optional supplemental-information field;
      // it must never be mistaken for another product name.
      supplementalNotes: values.slice(index).filter((value) => String(value || "").length > 0).join(":")
    };
  }

  function inspectTaiwanInvoiceQr(leftValue, rightValue) {
    const left = String(leftValue || "").trim();
    const right = String(rightValue || "").trim();
    const fail = (code, message) => ({ valid: false, complete: false, code, message, data: null });
    if (!left) return fail("empty", "尚未讀到左側基本資料 QR Code。");

    // Preserve payload characters and remove only transport line breaks.
    const normalizedLeft = left.replace(/\r\n?/g, "");
    const headerMatch = normalizedLeft.match(/^([A-Z]{2}\d{8})(\d{7})(\d{4})([0-9A-F]{16})/i);
    if (!headerMatch) {
      return fail("header", "左碼開頭格式不符：應依序包含 10 碼發票號碼、7 碼民國日期、4 碼隨機碼及 16 碼十六進位金額。");
    }

    const salesHex = normalizedLeft.slice(21, 29);
    const totalHex = normalizedLeft.slice(29, 37);
    const buyerTaxIdRaw = normalizedLeft.slice(37, 45);
    const sellerTaxIdRaw = normalizedLeft.slice(45, 53);
    if (!/^[0-9A-F]{8}$/i.test(salesHex) || !/^[0-9A-F]{8}$/i.test(totalHex) ||
        !/^\d{8}$/.test(buyerTaxIdRaw) || !/^\d{8}$/.test(sellerTaxIdRaw)) {
      return fail("fixed_fields", "左碼固定欄位不符：金額應為 8 碼十六進位，買方與賣方統編應各為 8 碼數字。");
    }

    const rocDate = headerMatch[2];
    const dateMatch = rocDate.match(/^(\d{3})(\d{2})(\d{2})$/);
    const date = dateMatch
      ? validDate(Number(dateMatch[1]) + 1911, Number(dateMatch[2]), Number(dateMatch[3]))
      : null;
    if (!date) return fail("date", "左碼的民國年月日不是有效日期，請重新掃描清晰的左側 QR。");

    // Official domestic layout: 53 fixed characters + 24 Base64 authentication
    // characters = 77, followed by a colon and the 10-character business-use area.
    // Some POS payloads seen in the field omit the 24-character block entirely.
    // That variant can still be read safely as partial data, but is never labelled
    // as a complete-format QR.
    const extensionSeparator = normalizedLeft.indexOf(":", 53);
    let formatComplete = false;
    let extension = "";
    if (extensionSeparator === 77) {
      const auth = normalizedLeft.slice(53, 77);
      if (!/^[A-Za-z0-9+/=]{24}$/.test(auth)) {
        return fail("auth", "左碼加密驗證資訊不是有效的 24 碼 Base64 欄位。");
      }
      formatComplete = true;
      extension = normalizedLeft.slice(78);
    } else if (extensionSeparator === 53) {
      extension = normalizedLeft.slice(54);
    } else if (extensionSeparator === -1 && normalizedLeft.length === 77) {
      const auth = normalizedLeft.slice(53, 77);
      if (!/^[A-Za-z0-9+/=]{24}$/.test(auth)) {
        return fail("auth", "左碼加密驗證資訊不是有效的 24 碼 Base64 欄位。");
      }
      formatComplete = true;
    } else if (extensionSeparator > 77) {
      return fail("separator", "左碼分隔位置錯誤：加密驗證資訊後應立即接冒號。");
    } else {
      return fail("length", "左碼固定欄位長度不符：應有 77 碼固定資料；此碼缺少加密驗證欄位，且無法確認後續欄位位置。");
    }

    const extensionParts = extension ? extension.split(":") : [];
    if (extensionParts.length && String(extensionParts[0] || "").length !== 10) {
      return fail("business_use", "左碼營業人自行使用區應為 10 個字元，請重新掃描。");
    }
    const itemCount = Number(extensionParts[1]);
    const totalItemCount = Number(extensionParts[2]);
    const encoding = String(extensionParts[3] || "1");
    if (extensionParts.length && (!/^\d+$/.test(String(extensionParts[1] || "")) ||
        !/^\d+$/.test(String(extensionParts[2] || "")) || !["0", "1", "2"].includes(encoding))) {
      return fail("extension", "左碼商品明細標頭不完整：請確認品目筆數及中文編碼參數。");
    }

    const declaredItemCount = Number.isFinite(itemCount) && itemCount > 0 ? itemCount : null;
    const leftDetails = parseItemDetails(extensionParts.slice(4), encoding, declaredItemCount);
    const remainingItemCount = declaredItemCount === null
      ? Infinity
      : Math.max(0, declaredItemCount - leftDetails.items.length);
    const rightDetails = right.startsWith("**")
      ? parseItemDetails(right.slice(2).split(":"), encoding, remainingItemCount)
      : { items: [], supplementalNotes: "" };

    // A product name can be split across the two QR codes. When the left QR
    // ends with a numbered product-name prefix and still has an undeclared
    // product slot, join that prefix to the first product decoded from the
    // right QR instead of treating it as supplemental information.
    const pendingLeftItemName = String(leftDetails.supplementalNotes || "").trim();
    const isNumberedProductNamePrefix = /^\d+[.．、]\s*\S/u.test(pendingLeftItemName);
    if (remainingItemCount > 0 &&
        pendingLeftItemName &&
        !pendingLeftItemName.includes(":") &&
        isNumberedProductNamePrefix &&
        rightDetails.items.length > 0) {
      const [firstRightItem, ...remainingRightItems] = rightDetails.items;
      rightDetails.items = [{
        ...firstRightItem,
        name: (pendingLeftItemName + firstRightItem.name).slice(0, 120)
      }, ...remainingRightItems];
      leftDetails.supplementalNotes = "";
    }

    const items = leftDetails.items.concat(rightDetails.items);

    const normalizeTaxId = (value) => {
      const digits = String(value || "");
      if (!/^\d{8,10}$/.test(digits) || /^0+$/.test(digits)) return null;
      const normalized = digits.slice(-8);
      return /^\d{8}$/.test(normalized) ? normalized : null;
    };

    const parsedSales = Number.parseInt(salesHex, 16);
    const parsedTotal = Number.parseInt(totalHex, 16);
    const totalAmount = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;
    const itemsTotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const itemsComplete = declaredItemCount === null || items.length === declaredItemCount;
    const itemsTotalMatches = totalAmount !== null && declaredItemCount !== null && itemsComplete
      ? Math.abs(Math.round(itemsTotal * 100) - Math.round(totalAmount * 100)) < 1
      : null;
    const warnings = [];
    if (!formatComplete) warnings.push("缺少標準 24 碼加密驗證資訊，僅能作備援讀取");
    if (!itemsComplete) warnings.push("讀到的商品明細筆數與 QR 宣告筆數不同");
    if (itemsTotalMatches === false) warnings.push("商品小計與 QR 發票總額不一致，請人工核對");
    const data = {
      invoiceNumber: headerMatch[1].toUpperCase(),
      date,
      randomCode: headerMatch[3],
      salesAmount: Number.isFinite(parsedSales) && parsedSales > 0 ? String(parsedSales) : null,
      totalAmount: totalAmount === null ? null : String(totalAmount),
      buyerTaxId: normalizeTaxId(buyerTaxIdRaw),
      sellerTaxId: normalizeTaxId(sellerTaxIdRaw),
      items,
      itemCount: declaredItemCount,
      totalItemCount: Number.isFinite(totalItemCount) && totalItemCount > 0 ? totalItemCount : null,
      itemsTotal: Math.round(itemsTotal * 100) / 100,
      itemsTotalMatches,
      itemsComplete,
      supplementalNotes: [leftDetails.supplementalNotes, rightDetails.supplementalNotes].filter(Boolean).join(" | "),
      qrFormatComplete: formatComplete,
      qrWarnings: warnings,
      source: formatComplete ? "qr" : "qr_partial"
    };
    return {
      valid: true,
      complete: formatComplete,
      code: formatComplete ? "ok" : "auth_missing",
      message: formatComplete
        ? "左側基本資料 QR 格式完整，可解析發票欄位。"
        : "左碼基本資料可讀，但缺少標準 24 碼加密驗證資訊；已採備援解析，請核對發票金額及商品明細。",
      data
    };
  }

  function parseTaiwanInvoiceQr(leftValue, rightValue) {
    const inspection = inspectTaiwanInvoiceQr(leftValue, rightValue);
    return inspection.valid ? inspection.data : null;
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
      // Reject OCR fragments that begin with receipt timestamps, terminal IDs,
      // or numeric transaction metadata; these are not merchant names.
      !/^\d{3,}/.test(line) &&
      !/^\d{1,2}[:：]\d{2}/.test(line) &&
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

  function looksLikeTaiwanInvoiceLeftQr(value) {
    return /^[A-Z]{2}\d{8}\d{7}\d{4}[0-9A-F]{16}/i.test(String(value || ""));
  }

  function extractReceiptItems(text) {
    const ignoredLine = /(?:小計|合計|總計|應付|實付|實收|找零|折扣|優惠|稅額|發票|收據號碼|統一編號|統編|日期|時間|電話|地址|店員|收銀|交易序號|會員|條碼|barcode|subtotal|total|amount due|cash|change)/i;
    const paymentLine = /^(?:現金|信用卡|刷卡|電子支付|悠遊卡|一卡通|付款方式|支付方式|LINE\s*PAY|APPLE\s*PAY|GOOGLE\s*PAY)(?:\s|[:：$＄\d]|$)/i;
    const rows = [];
    const seen = new Set();

    for (const rawLine of String(text || "").split(/\r?\n/)) {
      const line = rawLine.replace(/[\u00a0\t]+/g, " ").replace(/\s+/g, " ").trim();
      if (line.length < 4 || line.length > 140 || ignoredLine.test(line) || paymentLine.test(line)) continue;

      const numbers = Array.from(line.matchAll(/(?:NTD|TWD|NT\s*\$|[$＄])?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi));
      if (!numbers.length || numbers.length > 8) continue;
      const last = numbers.slice(-3);
      const separators = [];
      for (let index = 0; index < last.length - 1; index += 1) {
        separators.push(line.slice(
          last[index].index + last[index][0].length,
          last[index + 1].index
        ));
      }
      if (separators.some((value) => !/^[\s×xX*=:：$＄件個份瓶包張組入]*$/.test(value))) continue;
      const trailing = line.slice(last[last.length - 1].index + last[last.length - 1][0].length);
      if (!/^[\s.,;。；)）]*$/.test(trailing)) continue;

      let name = line.slice(0, last[0].index)
        .replace(/[\s×xX*=:：$＄]+$/g, "")
        .replace(/^\s*\d{1,3}\s*[.、)）]\s*/, "")
        .trim();
      if (name.length < 2 || name.length > 80 ||
          !/[\u3400-\u9fffA-Za-z]/.test(name) ||
          /^(?:品名|商品名稱|商品|項目|數量|單價|金額|小計|合計|總計)$/i.test(name)) continue;

      const values = last.map((match) => Number(match[1].replace(/,/g, "")));
      let quantity = 1;
      let unitPrice = values[values.length - 1];
      if (values.length >= 3) {
        quantity = values[values.length - 3];
        unitPrice = values[values.length - 2];
        const lineTotal = values[values.length - 1];
        if (Math.abs(quantity * unitPrice - lineTotal) > Math.max(1, lineTotal * 0.03)) continue;
      } else if (values.length === 2) {
        quantity = values[0];
        const lineTotal = values[1];
        if (quantity > 0) unitPrice = lineTotal / quantity;
      }

      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000 ||
          !Number.isFinite(unitPrice) || unitPrice <= 0 || unitPrice > 10000000) continue;
      const item = {
        name: name.slice(0, 120),
        quantity,
        unitPrice: Math.round(unitPrice * 100) / 100
      };
      const key = [item.name, item.quantity, item.unitPrice].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(item);
      if (rows.length >= 40) break;
    }
    return rows;
  }

  function parseReceiptData(text, codeResults) {
    const sourceText = String(text || "");
    const codes = Array.isArray(codeResults) ? codeResults : [];
    const qrCodes = codes.filter((item) => /qr/i.test(String(item.format || "")) || String(item.value || "").startsWith("**"));
    let leftQr = qrCodes.find((item) => item.side === "left" && !String(item.value || "").startsWith("**"));
    let rightQr = qrCodes.find((item) => item.side === "right" && String(item.value || "").startsWith("**"));
    if (!leftQr) leftQr = qrCodes.find((item) => !String(item.value || "").startsWith("**") && looksLikeTaiwanInvoiceLeftQr(item.value));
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
    const ocrItems = qr ? [] : extractReceiptItems(sourceText);
    const items = qr ? qr.items : ocrItems;
    const itemsTotal = qr
      ? qr.itemsTotal
      : Math.round(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) * 100) / 100;

    const fields = {
      type: detectReceiptType(sourceText, Boolean(qr)),
      merchant: extractMerchant(sourceText),
      date: qr && qr.date ? qr.date : extractTextDate(sourceText),
      amount: qr && qr.totalAmount ? qr.totalAmount : extractTextAmount(sourceText),
      invoiceNumber: invoiceNumber || null,
      randomCode: qr && qr.randomCode ? qr.randomCode : null,
      sellerTaxId: sellerTaxId || null,
      buyerTaxId: buyerTaxId || null,
      items,
      itemSource: qr ? "qr" : (ocrItems.length ? "ocr" : "none"),
      itemsRequireReview: !qr && ocrItems.length > 0,
      itemsReviewed: Boolean(qr),
      itemsComplete: qr ? qr.itemsComplete : null,
      source: qr ? qr.source : "ocr",
      hasElectronicQr: Boolean(qr),
      qrFormatComplete: Boolean(qr && qr.qrFormatComplete),
      qrWarnings: qr ? qr.qrWarnings : [],
      itemCount: qr ? qr.itemCount : null,
      totalItemCount: qr ? qr.totalItemCount : null,
      itemsTotal,
      itemsTotalMatches: qr ? qr.itemsTotalMatches : null,
      codeCount: codes.length,
      // OCR product rows are suggestions; they must be manually reviewed before import.
      fieldSources: {
        merchant: extractMerchant(sourceText) ? "ocr" : "none",
        date: qr && qr.date ? "qr" : (extractTextDate(sourceText) ? "ocr" : "none"),
        amount: qr && qr.totalAmount ? "qr" : (extractTextAmount(sourceText) ? "ocr" : "none"),
        invoiceNumber: invoiceNumberSource,
        items: qr ? "qr" : (ocrItems.length ? "ocr" : "none")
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
