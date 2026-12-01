const test = require("node:test");
const assert = require("node:assert/strict");
const parser = require("../static/local-receipt-parser.js");

// Official MoF example: exactly 77 fixed-header characters before the extension.
const leftQr = "AB112233441020523999900000144000001540000000001234567ydXZt4LAN1UHN/j1juVcRA==:**********:3:3:1:乾電池:1:105:";
const rightQr = "**口罩:1:210:牛奶:1:25";

test("parses Taiwan e-invoice QR header, date, total and seller tax ID", () => {
  const result = parser.parseTaiwanInvoiceQr(leftQr, rightQr);
  assert.equal(result.invoiceNumber, "AB11223344");
  assert.equal(result.date, "2013-05-23");
  assert.equal(result.totalAmount, "340");
  assert.equal(result.salesAmount, "324");
  assert.equal(result.sellerTaxId, "01234567");
  assert.deepEqual(result.items.map((item) => item.name), ["乾電池", "口罩", "牛奶"]);
});

test("accepts a valid 77-character left QR even without optional item extension", () => {
  const fixedHeader = leftQr.split(":")[0];
  assert.ok(fixedHeader.length >= 77 && fixedHeader.length <= 79);
  const result = parser.parseTaiwanInvoiceQr(fixedHeader, null);
  assert.ok(result);
  assert.equal(result.invoiceNumber, "AB11223344");
  assert.equal(result.totalAmount, "340");
  assert.deepEqual(result.items, []);
});

test("classifies an electronic invoice and prioritizes verified QR fields", () => {
  const result = parser.parseReceiptData(
    "電子發票證明聯\nAB-11223344\n總計：999\n2013-05-23",
    [
      { format: "QR Code", value: leftQr, side: "left" },
      { format: "QR Code", value: rightQr, side: "right" }
    ]
  );
  assert.equal(result.type, "electronic_invoice");
  assert.equal(result.typeLabel, "電子發票證明聯");
  assert.equal(result.invoiceNumber, "AB11223344");
  assert.equal(result.amount, "340");
  assert.equal(result.date, "2013-05-23");
  assert.equal(result.source, "qr");
  assert.equal(result.items.length, 3);\n  assert.equal(result.itemSource, "qr");\n  assert.equal(result.itemsRequireReview, false);
});

test("extracts traditional two-part invoice merchant, date, amount and seller ID", () => {
  const result = parser.parseReceiptData(
    "松山商店\n二聯式統一發票\n日期：2026/11/25\n總計：1,250\n賣方統編：12345678",
    []
  );
  assert.equal(result.type, "two_part_invoice");
  assert.equal(result.merchant, "松山商店");
  assert.equal(result.date, "2026-11-25");
  assert.equal(result.amount, "1250");
  assert.equal(result.sellerTaxId, "12345678");
});

test("extracts paper receipt product rows as candidates that require manual review", () => {
  const result = parser.parseReceiptData(
    [
      "統一超商",
      "一般收據",
      "日期：2026/11/30",
      "品名 數量 單價 金額",
      "鮮乳 1 89 89",
      "御飯糰 2 35 70",
      "折扣 -10",
      "合計 159",
      "找零 0"
    ].join("\\n"),
    []
  );
  assert.equal(result.type, "receipt");
  assert.equal(result.merchant, "統一超商");
  assert.equal(result.date, "2026-11-30");
  assert.equal(result.amount, "159");
  assert.equal(result.itemSource, "ocr");
  assert.equal(result.itemsRequireReview, true);
  assert.equal(result.itemsReviewed, false);
  assert.equal(result.itemsTotal, 159);
  assert.deepEqual(result.items, [
    { name: "鮮乳", quantity: 1, unitPrice: 89 },
    { name: "御飯糰", quantity: 2, unitPrice: 35 }
  ]);
});

test("parses paper receipt rows with quantity and line amount but ignores summary rows", () => {
  const result = parser.parseReceiptData(
    [
      "小吃店 收據",
      "豆漿 x 2 50",
      "茶葉蛋 3 45",
      "小計 95",
      "現金 100",
      "找零 5"
    ].join("\\n"),
    []
  );
  assert.deepEqual(result.items, [
    { name: "豆漿", quantity: 2, unitPrice: 25 },
    { name: "茶葉蛋", quantity: 3, unitPrice: 15 }
  ]);
  assert.equal(result.itemsRequireReview, true);
});

test("distinguishes three-part invoices and ordinary receipts", () => {
  assert.equal(parser.detectReceiptType("三聯式統一發票", false), "three_part_invoice");
  assert.equal(parser.detectReceiptType("收據", false), "receipt");
  assert.equal(parser.detectReceiptType("手寫收據", false), "handwritten");
  assert.equal(parser.detectReceiptType("一般交易單", false), "unknown");
});


test("parses a current ROC-year QR header and reads date and total from its fixed fields", () => {
  const currentLeftQr = [
    "CD12345678",
    "1151126",
    "9876",
    (1250).toString(16).toUpperCase().padStart(8, "0"),
    (1313).toString(16).toUpperCase().padStart(8, "0"),
    "00000000",
    "87654321",
    "AAAAAAAAAAAAAAAAAAAAAAAA"
  ].join("");
  assert.equal(currentLeftQr.length, 77);
  const result = parser.parseTaiwanInvoiceQr(currentLeftQr, null);
  assert.ok(result);
  assert.equal(result.invoiceNumber, "CD12345678");
  assert.equal(result.date, "2026-11-26");
  assert.equal(result.salesAmount, "1250");
  assert.equal(result.totalAmount, "1313");
  assert.equal(result.sellerTaxId, "87654321");
});

test("multi-QR capture fallback preserves the decoded basic QR for field parsing", () => {
  const result = parser.parseReceiptData(
    "發票號碼 CD12345678",
    [
      { format: "QR Code", value: leftQr.split(":")[0], side: null },
      { format: "QR Code", value: rightQr, side: null }
    ]
  );
  assert.equal(result.source, "qr");
  assert.equal(result.invoiceNumber, "AB11223344");
  assert.equal(result.date, "2013-05-23");
  assert.equal(result.amount, "340");
});


const userLeftQr = "FR194344931150928247100000000000002620000000090425247:**********:2:2:1::3.蒜香嫩雞胸鍋:2:200.0:14.南瓜";
const userRightQr = "**牛奶鍋:1:210.0";

test("reads a 53-character legacy POS left header as partial data without claiming full QR verification", () => {
  const inspection = parser.inspectTaiwanInvoiceQr(userLeftQr, userRightQr);
  assert.equal(inspection.valid, true);
  assert.equal(inspection.complete, false);
  assert.equal(inspection.code, "auth_missing");
  const result = parser.parseTaiwanInvoiceQr(userLeftQr, userRightQr);
  assert.equal(result.invoiceNumber, "FR19434493");
  assert.equal(result.date, "2026-09-28");
  assert.equal(result.totalAmount, "610");
  assert.equal(result.sellerTaxId, "90425247");
  assert.equal(result.itemCount, 2);
  assert.equal(result.totalItemCount, 2);
  assert.deepEqual(result.items, [
    { name: "3.蒜香嫩雞胸鍋", quantity: 2, unitPrice: 200 },
    { name: "14.南瓜牛奶鍋", quantity: 1, unitPrice: 210 }
  ]);
  assert.equal(result.supplementalNotes, "");
  assert.equal(result.itemsTotal, 610);
  assert.equal(result.itemsTotalMatches, true);
  assert.equal(result.qrFormatComplete, false);
  assert.match(result.qrWarnings.join(" "), /加密驗證資訊/);
});

test("parseReceiptData detects a partial left QR without a side label and merges the right detail QR", () => {
  const result = parser.parseReceiptData("", [
    { format: "QR Code", value: userLeftQr },
    { format: "QR Code", value: userRightQr }
  ]);
  assert.equal(result.hasElectronicQr, true);
  assert.equal(result.qrFormatComplete, false);
  assert.equal(result.invoiceNumber, "FR19434493");
  assert.equal(result.amount, "610");
  assert.equal(result.date, "2026-09-28");
  assert.equal(result.items.length, 2);
  assert.equal(result.itemsTotalMatches, true);
});

test("preserves ordinary supplemental text instead of merging it into the next QR product", () => {
  const fixedHeader = [
    "EF12345678",
    "1151126",
    "1234",
    "00000000",
    "000000C8",
    "00000000",
    "12345678",
    "AAAAAAAAAAAAAAAAAAAAAAAA"
  ].join("");
  const left = fixedHeader + ":**********:2:2:1::第一品:1:100:促銷文字";
  const right = "**第二品:1:100";
  const result = parser.parseTaiwanInvoiceQr(left, right);

  assert.deepEqual(result.items.map((item) => item.name), ["第一品", "第二品"]);
  assert.equal(result.supplementalNotes, "促銷文字");
  assert.equal(result.itemsTotalMatches, true);
});

test("explains why a left invoice QR payload does not pass the official layout checks", () => {
  const invalidHeader = parser.inspectTaiwanInvoiceQr("NOT-A-TAIWAN-INVOICE-QR", null);
  assert.equal(invalidHeader.valid, false);
  assert.equal(invalidHeader.code, "header");
  assert.match(invalidHeader.message, /左碼開頭格式不符/);

  const truncated = parser.inspectTaiwanInvoiceQr(leftQr.split(":")[0].slice(0, 60), null);
  assert.equal(truncated.valid, false);
  assert.ok(["length", "truncated", "auth"].includes(truncated.code));

  const officialExample = parser.inspectTaiwanInvoiceQr(leftQr, rightQr);
  assert.equal(officialExample.valid, true);
  assert.equal(officialExample.data.invoiceNumber, "AB11223344");
  assert.equal(officialExample.data.totalAmount, "340");
});
