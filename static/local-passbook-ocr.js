(() => {
  "use strict";
  const TESSERACT_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js";
  const PDFJS_VERSION = "6.5.438";
  const PDFJS_SRC = "https://cdn.jsdelivr.net/npm/pdfjs-dist@" + PDFJS_VERSION + "/build/pdf.mjs";
  const PDFJS_WORKER_SRC = "https://cdn.jsdelivr.net/npm/pdfjs-dist@" + PDFJS_VERSION + "/build/pdf.worker.mjs";
  const LANGUAGE_PATH = "https://tessdata.projectnaptha.com/4.0.0";
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
  const MAX_FILES = 12;
  const MAX_ROWS = 5000;
  let workerPromise = null;
  let worker = null;
  let pdfJsPromise = null;
  const pdfDocuments = new WeakMap();
  const pdfLoadingTasks = new WeakMap();
  const MAX_PDF_PAGES = 12;
  const MAX_PDF_PAGE_PIXELS = 4000000;

  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector("script[data-passbook-tesseract]");
      if (existing) {
        existing.addEventListener("load", () => window.Tesseract
          ? resolve(window.Tesseract) : reject(new Error("本機 OCR 程式載入後無法啟動。")), { once: true });
        existing.addEventListener("error", () => reject(new Error("無法下載本機 OCR 程式，請確認網路後重試。")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = TESSERACT_SRC;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.passbookTesseract = "true";
      script.onload = () => window.Tesseract
        ? resolve(window.Tesseract) : reject(new Error("本機 OCR 程式載入後無法啟動。"));
      script.onerror = () => {
        script.remove();
        reject(new Error("無法下載本機 OCR 程式，請確認網路後重試。"));
      };
      document.head.appendChild(script);
    });
  }

  async function getWorker(onProgress) {
    if (worker) return worker;
    if (!workerPromise) {
      workerPromise = (async () => {
        onProgress?.({ stage: "prepare", message: "第一次使用：正在下載本機 OCR 引擎及繁體中文模型；照片不會上傳。" });
        const tesseract = await loadTesseract();
        worker = await tesseract.createWorker(["chi_tra", "eng"], 1, {
          langPath: LANGUAGE_PATH,
          cacheMethod: "write",
          gzip: true,
          logger: message => {
            if (!message) return;
            onProgress?.({
              stage: "prepare",
              status: message.status || "",
              progress: typeof message.progress === "number" ? message.progress : null
            });
          }
        });
        return worker;
      })().catch(error => {
        workerPromise = null;
        worker = null;
        throw error;
      });
    }
    return workerPromise;
  }

  async function loadPdfJs() {
    if (!pdfJsPromise) {
      pdfJsPromise = import(PDFJS_SRC).then(pdfjs => {
        if (!pdfjs || typeof pdfjs.getDocument !== "function") {
          throw new Error("PDF 本機讀取元件載入後無法啟動。");
        }
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
        return pdfjs;
      }).catch(error => {
        pdfJsPromise = null;
        throw new Error("無法下載 PDF 本機讀取元件，請確認網路後重試。");
      });
    }
    return pdfJsPromise;
  }

  async function getPdfDocument(file) {
    const cached = pdfDocuments.get(file);
    if (cached) return cached;
    const pdfjs = await loadPdfJs();
    const data = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      enableXfa: false,
      useWorkerFetch: true
    });
    pdfLoadingTasks.set(file, loadingTask);
    try {
      const pdf = await loadingTask.promise;
      pdfDocuments.set(file, pdf);
      return pdf;
    } catch (error) {
      try { await loadingTask.destroy(); } catch {}
      pdfLoadingTasks.delete(file);
      throw error;
    }
  }

  async function destroyPdfDocument(file) {
    const loadingTask = pdfLoadingTasks.get(file);
    if (loadingTask) await loadingTask.destroy();
    pdfLoadingTasks.delete(file);
    pdfDocuments.delete(file);
  }

  async function inspectPdf(file, onProgress) {
    if (!file || !String(file.name || "").toLowerCase().endsWith(".pdf")) {
      throw new Error("請選擇 PDF 檔案。");
    }
    if (file.size > MAX_FILE_BYTES) throw new Error("PDF 檔案不可超過 10 MB。");
    onProgress?.({ stage: "pdf-inspect", message: "正在本機檢查 PDF 是否含可選取文字；原始 PDF 不會上傳。" });
    let pdf = null;
    try {
      pdf = await getPdfDocument(file);
      if (!pdf.numPages) throw new Error("PDF 沒有可讀取的頁面。");
      if (pdf.numPages > 100) throw new Error("單一 PDF 最多檢查 100 頁。");
      let totalCharacters = 0;
      let pagesWithText = 0;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const pageCharacters = (content.items || []).reduce((sum, item) =>
          sum + (typeof item.str === "string" ? item.str.replace(/\s+/g, "").length : 0), 0);
        totalCharacters += pageCharacters;
        if (pageCharacters >= 8) pagesWithText += 1;
        page.cleanup();
      }
      const requiredPages = Math.max(1, Math.ceil(pdf.numPages * 0.35));
      const hasTextLayer = totalCharacters >= Math.max(40, pdf.numPages * 12) &&
        pagesWithText >= requiredPages;
      if (!hasTextLayer) {
        // Keep the parsed document alive so recognizePdf can render it without
        // parsing the same PDF a second time. The document is destroyed after OCR.
        return { isScanned: true, pageCount: pdf.numPages, textCharacters: totalCharacters };
      }
      await destroyPdfDocument(file);
      return { isScanned: false, pageCount: pdf.numPages, textCharacters: totalCharacters };
    } catch (error) {
      if (pdf) {
        try { await destroyPdfDocument(file); } catch {}
      }
      throw error;
    }
  }

  async function canvasToPng(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error("無法將 PDF 頁面轉換成圖片，請重新下載 PDF 後再試。"));
      }, "image/png");
    });
  }

  async function recognizePdf(file, onProgress) {
    if (!file || !String(file.name || "").toLowerCase().endsWith(".pdf")) throw new Error("請選擇 PDF 檔案。");
    if (file.size > MAX_FILE_BYTES) throw new Error("PDF 檔案不可超過 10 MB。");
    let pdf = null;
    const pageImages = [];
    try {
      pdf = await getPdfDocument(file);
      if (pdf.numPages > MAX_PDF_PAGES) {
        throw new Error("掃描 PDF 一次最多辨識 12 頁；請先分割成較小的 PDF 再匯入。");
      }
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        onProgress?.({
          stage: "pdf-render",
          message: "正在本機轉換 PDF 第 " + pageNumber + "/" + pdf.numPages + " 頁；原始 PDF 不會上傳。"
        });
        const page = await pdf.getPage(pageNumber);
        const originalViewport = page.getViewport({ scale: 1 });
        const originalPixels = originalViewport.width * originalViewport.height;
        const scale = Math.min(2.2, Math.sqrt(MAX_PDF_PAGE_PIXELS / Math.max(1, originalPixels)));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("瀏覽器無法建立 PDF 頁面影像，請關閉其他分頁後再試。");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvasContext: context,
          viewport,
          background: "#ffffff"
        }).promise;
        const blob = await canvasToPng(canvas);
        if (blob.size > MAX_FILE_BYTES) {
          throw new Error("PDF 第 " + pageNumber + " 頁轉成圖片後超過 10 MB，請降低掃描解析度或分割 PDF。");
        }
        pageImages.push(new File(
          [blob],
          String(file.name || "存摺").slice(0, -4) + "-第" + pageNumber + "頁.png",
          { type: "image/png" }
        ));
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    } catch (error) {
      if (pdf) {
        try { await destroyPdfDocument(file); } catch {}
      }
      throw error;
    }
    if (pdf) await destroyPdfDocument(file);
    onProgress?.({ stage: "recognize", message: "PDF 頁面已在本機轉換完成，開始逐頁辨識。" });
    const result = await recognize(pageImages, onProgress);
    return {
      ...result,
      sourceFiles: [file.name || "存摺 PDF"],
      sourceKind: "pdf",
      pageCount: pageImages.length
    };
  }

  function median(values) {
    if (!values.length) return 12;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] || 12;
  }

  function groupLines(words) {
    const valid = (words || []).filter(word =>
      word && word.text && word.bbox &&
      Number.isFinite(word.bbox.x0) && Number.isFinite(word.bbox.x1) &&
      Number.isFinite(word.bbox.y0) && Number.isFinite(word.bbox.y1)
    ).map(word => ({
      text: String(word.text).trim(),
      x0: Number(word.bbox.x0), x1: Number(word.bbox.x1),
      y0: Number(word.bbox.y0), y1: Number(word.bbox.y1),
      confidence: Number.isFinite(Number(word.confidence)) ? Number(word.confidence) : null
    })).filter(word => word.text);
    const typicalHeight = median(valid.map(word => Math.max(1, word.y1 - word.y0)));
    const tolerance = Math.max(7, typicalHeight * 0.65);
    const lines = [];
    for (const word of valid.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1) || a.x0 - b.x0)) {
      const centerY = (word.y0 + word.y1) / 2;
      let target = null;
      let distance = Infinity;
      for (const line of lines) {
        const candidate = Math.abs(centerY - line.centerY);
        if (candidate <= tolerance && candidate < distance) {
          target = line;
          distance = candidate;
        }
      }
      if (!target) {
        target = { centerY, words: [] };
        lines.push(target);
      }
      target.words.push(word);
      target.centerY = target.words.reduce((sum, item) => sum + (item.y0 + item.y1) / 2, 0) / target.words.length;
    }
    return lines.map(line => ({
      ...line,
      words: line.words.sort((a, b) => a.x0 - b.x0),
      top: Math.min(...line.words.map(word => word.y0)),
      bottom: Math.max(...line.words.map(word => word.y1))
    })).sort((a, b) => a.centerY - b.centerY);
  }

  function normalizeLabel(value) {
    return String(value || "").toLowerCase().replace(/[\s_:：/／()（）【】\[\].-]+/g, "");
  }

  function classifyHeader(value) {
    const text = normalizeLabel(value);
    if (!text) return null;
    if (/餘額|結存|餘存|balance/.test(text)) return "balance";
    if (/日期|交易日|交易日期|存摺日期|交易時間|date|postingdate/.test(text)) return "date";
    if (/摘要|明細|交易內容|交易說明|備註|說明|項目|商店|description|particular|memo/.test(text)) return "description";
    if (/(支出|提款|提領|扣款|轉出|借方|debit|withdrawal|outflow).*(存入|存款|入款|收入|貸方|deposit|credit|inflow)|(存入|存款|入款|收入|貸方|deposit|credit|inflow).*(支出|提款|提領|扣款|轉出|借方|debit|withdrawal|outflow)/.test(text)) return "amount";
    if (/支出|提款|提領|扣款|轉出|借方|debit|withdrawal|outflow/.test(text)) return "debit";
    if (/存入|存款|入款|匯入|轉入|收入|貸方|deposit|credit|inflow/.test(text)) return "credit";
    if (/收支別|交易類別|交易類型|借貸別|交易別|收支|借貸|type/.test(text)) return "type";
    if (/金額|amount/.test(text) && !/幣別|匯率|額度|餘額/.test(text)) return "amount";
    if (/序號|交易編號|參考編號|reference/.test(text)) return "reference";
    return null;
  }

  function groupHeaderWords(words) {
    const gapLimit = Math.max(9, median(words.map(word => Math.max(1, word.y1 - word.y0))) * 1.05);
    const groups = [];
    for (const word of words.slice().sort((a, b) => a.x0 - b.x0)) {
      const last = groups[groups.length - 1];
      if (last && word.x0 - last.x1 <= gapLimit) {
        last.words.push(word);
        last.x1 = Math.max(last.x1, word.x1);
      } else {
        groups.push({ x0: word.x0, x1: word.x1, words: [word] });
      }
    }
    return groups.map(group => ({
      label: group.words.map(word => word.text).join(" "),
      kind: classifyHeader(group.words.map(word => word.text).join(" ")),
      center: (group.x0 + group.x1) / 2
    }));
  }

  function detectLayout(lines) {
    for (const line of lines) {
      const columns = groupHeaderWords(line.words);
      const kinds = columns.map(column => column.kind);
      if (kinds.includes("date") && kinds.includes("description") &&
          (kinds.includes("debit") || kinds.includes("credit") || kinds.includes("amount"))) {
        return {
          columns,
          headerBottom: line.bottom,
          splitAmounts: kinds.includes("debit") || kinds.includes("credit")
        };
      }
    }
    return null;
  }

  function cellText(words) {
    return words.map(word => word.text).join(" ").replace(/\s+/g, " ").trim();
  }

  function cellsForLine(line, layout) {
    const cells = new Map();
    for (const column of layout.columns) cells.set(column, []);
    for (const word of line.words) {
      const center = (word.x0 + word.x1) / 2;
      let nearest = null;
      let best = Infinity;
      for (const column of layout.columns) {
        const distance = Math.abs(center - column.center);
        if (distance < best) {
          best = distance;
          nearest = column;
        }
      }
      if (nearest) cells.get(nearest).push(word);
    }
    const byKind = {};
    for (const column of layout.columns) {
      if (!column.kind || byKind[column.kind]) continue;
      byKind[column.kind] = cellText(cells.get(column) || []);
    }
    return byKind;
  }

  function parseDate(raw) {
    let value = String(raw || "").replace(/\s+/g, "").replace(/^民國/, "");
    value = value.replace(/[年月日]/g, "/").replace(/\/+$/, "");
    let match = value.match(/^(20\d{2}|\d{2,3})[./-](\d{1,2})[./-](\d{1,2})$/);
    if (!match) {
      match = value.match(/^(\d{3})(\d{2})(\d{2})$/);
      if (!match) match = value.match(/^(20\d{2})(\d{2})(\d{2})$/);
    }
    if (!match) return null;
    let year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1000) year += 1911;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
  }

  function parseMoney(raw, allowZero = false) {
    let value = String(raw || "").replace(/\s+/g, "").replace(/[，,]/g, "");
    value = value.replace(/(?:NT\$?|TWD|NTD|元)/gi, "");
    if (!value || /^[-—–]+$/.test(value)) return null;
    const negative = (value.startsWith("(") && value.endsWith(")")) || value.startsWith("-");
    value = value.replace(/[()]/g, "");
    const match = value.match(/[-+]?\d+(?:\.\d{1,2})?/);
    if (!match) return null;
    const amount = Math.abs(Number(match[0]));
    if (!Number.isFinite(amount) || (!allowZero && amount <= 0) || amount > 999999999999) return null;
    return { amount, negative };
  }

  function classifyType(raw, description) {
    const value = normalizeLabel(raw);
    if (/^(支出|支取|提款|提領|扣款|轉出|借方|借|debit|withdrawal|d|out)$/.test(value)) return "expense";
    if (/^(存入|存款|入款|匯入|轉入|收入|貸方|貸|credit|deposit|c|in)$/.test(value)) return "income";
    const text = normalizeLabel(description);
    if (/提款|提領|支出|支取|扣款|轉出|繳費|手續費|刷卡/.test(text)) return "expense";
    if (/存入|存款|入款|匯入|轉入|收入|利息/.test(text)) return "income";
    return null;
  }

  function rowSignature(row) {
    return [row.date, row.description, row.debit || "", row.credit || "", row.amount || "", row.type || "", row.balance ?? ""].join("|");
  }

  function csvEscape(value) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  async function recognize(files, onProgress) {
    const selected = Array.from(files || []);
    if (!selected.length) throw new Error("請先選擇存摺照片。");
    if (selected.length > MAX_FILES) throw new Error("一次最多選擇 12 張存摺照片，避免手機記憶體不足。");
    const totalBytes = selected.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (selected.some(file => !/^image\/(jpeg|png|webp)$/i.test(file.type) &&
        !/\.(jpe?g|png|webp)$/i.test(file.name || ""))) {
      throw new Error("存摺照片目前支援 JPG、PNG、WebP；掃描 PDF 暫不支援。");
    }
    if (selected.some(file => file.size > MAX_FILE_BYTES)) throw new Error("每張存摺照片不可超過 10 MB。");
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error("照片總容量不可超過 50 MB，請分批辨識。");

    const ocrWorker = await getWorker(onProgress);
    const allRows = [];
    const pageWarnings = [];
    let priorLayout = null;
    let lowConfidenceWords = 0;
    let totalWords = 0;
    let splitAmounts = false;

    for (let index = 0; index < selected.length; index += 1) {
      const file = selected[index];
      onProgress?.({ stage: "recognize", message: "正在辨識第 " + (index + 1) + "/" + selected.length + " 張照片：" + file.name });
      const result = await ocrWorker.recognize(file);
      const words = result?.data?.words || [];
      totalWords += words.length;
      lowConfidenceWords += words.filter(word => Number(word.confidence) < 60).length;
      const lines = groupLines(words);
      const detectedLayout = detectLayout(lines);
      const layout = detectedLayout || priorLayout;
      if (!layout) {
        pageWarnings.push("第 " + (index + 1) + " 張照片沒有辨識到完整欄位標題；請確認照片包含日期、摘要及金額欄。");
        continue;
      }
      if (detectedLayout) priorLayout = detectedLayout;
      splitAmounts = splitAmounts || layout.splitAmounts;
      const pageRows = [];
      for (const line of lines) {
        if (detectedLayout && line.centerY <= layout.headerBottom + 3) continue;
        const cells = cellsForLine(line, layout);
        const date = parseDate(cells.date);
        if (!date) continue;
        const description = String(cells.description || "").replace(/\s+/g, " ").trim();
        if (!description) continue;

        const row = { date, description, debit: null, credit: null, amount: null, type: null, balance: null };
        if (layout.splitAmounts) {
          const debit = parseMoney(cells.debit);
          const credit = parseMoney(cells.credit);
          if (debit && credit) {
            pageWarnings.push("第 " + (index + 1) + " 張照片有一列同時辨識到支出與存入金額，該列未納入候選。");
            continue;
          }
          if (!debit && !credit) continue;
          if (debit) row.debit = debit.amount;
          if (credit) row.credit = credit.amount;
          row.type = debit ? "expense" : "income";
        } else {
          const parsed = parseMoney(cells.amount);
          if (!parsed) continue;
          const type = classifyType(cells.type, description);
          if (!type) {
            pageWarnings.push("有交易金額但無法判斷是存入或支出，該列未納入候選；請勿由金額正負自行猜測。");
            continue;
          }
          row.amount = parsed.amount;
          row.type = type;
        }
        const balance = parseMoney(cells.balance, true);
        row.balance = balance ? (balance.negative ? -balance.amount : balance.amount) : null;
        row.confidence = line.words.length
          ? line.words.reduce((sum, word) => sum + (word.confidence ?? 0), 0) / line.words.length
          : 0;
        pageRows.push(row);
      }

      const previousTail = allRows.slice(-4);
      for (const row of pageRows) {
        const signature = rowSignature(row);
        const isRepeatedPageEdge = row.balance !== null &&
          previousTail.some(previous => previous.balance !== null && rowSignature(previous) === signature);
        if (!isRepeatedPageEdge) allRows.push(row);
      }
      if (!pageRows.length) {
        pageWarnings.push("第 " + (index + 1) + " 張照片未能擷取交易列；可能是欄位位置、光線或字跡不清。");
      }
      if (allRows.length > MAX_ROWS) throw new Error("辨識結果超過 5,000 筆，請分批處理。");
    }

    if (!allRows.length) {
      throw new Error("照片中沒有找到可用的存摺交易列。請拍清楚包含欄位標題的頁面，讓日期、摘要、支出／存入金額都完整入鏡。");
    }

    const hasSplit = splitAmounts || allRows.some(row => row.debit !== null || row.credit !== null);
    const headers = hasSplit
      ? ["交易日期", "交易摘要", "支出金額", "收入金額", "存摺餘額"]
      : ["交易日期", "交易摘要", "交易金額", "收支別", "存摺餘額"];
    const outputRows = [];
    for (const row of allRows) {
      if (hasSplit) {
        let debit = row.debit;
        let credit = row.credit;
        if (row.amount !== null) {
          if (row.type === "expense") debit = row.amount;
          else if (row.type === "income") credit = row.amount;
        }
        if (debit === null && credit === null) continue;
        outputRows.push([row.date, row.description, debit ?? "", credit ?? "", row.balance ?? ""]);
      } else {
        const amount = row.amount !== null ? row.amount : (row.debit ?? row.credit ?? "");
        const type = row.type || (row.debit !== null ? "expense" : row.credit !== null ? "income" : null);
        if (!amount || !type) continue;
        outputRows.push([row.date, row.description, amount, type === "expense" ? "支出" : "存入", row.balance ?? ""]);
      }
    }
    if (!outputRows.length) throw new Error("OCR 沒有辨識到方向明確的交易金額，請檢查存摺欄位或換一張清晰照片。");

    let balanceChecks = 0;
    let balanceMismatches = 0;
    const balanceRows = allRows.filter(row => row.balance !== null);
    const datesAscending = balanceRows.length > 1 && balanceRows.every((row, index) =>
      index === 0 || row.date >= balanceRows[index - 1].date
    );
    if (datesAscending) {
      for (let index = 1; index < balanceRows.length; index += 1) {
        const previous = balanceRows[index - 1];
        const current = balanceRows[index];
        const effect = current.credit !== null ? current.credit :
          current.debit !== null ? -current.debit :
          current.type === "income" ? current.amount :
          current.type === "expense" ? -current.amount : null;
        if (effect === null) continue;
        balanceChecks += 1;
        if (Math.abs((current.balance - previous.balance) - effect) > 1) balanceMismatches += 1;
      }
    } else if (balanceRows.length > 1) {
      pageWarnings.push("存摺日期可能是倒序或跨頁不連續，本次不進行餘額連續性判斷。");
    }
    const lowConfidenceRate = totalWords ? lowConfidenceWords / totalWords : 0;
    if (lowConfidenceRate > 0.12) {
      pageWarnings.push("部分文字辨識信心較低（低信心字詞約 " + Math.round(lowConfidenceRate * 100) + "%），請特別核對日期與金額。");
    }
    if (balanceMismatches) {
      pageWarnings.push("有 " + balanceMismatches + "/" + balanceChecks + " 組相鄰餘額與交易金額不符；可能是 OCR 誤讀、缺頁或跨頁資料不完整，請逐筆核對。");
    }

    const csv = [headers, ...outputRows].map(row => row.map(csvEscape).join(",")).join("\r\n");
    return {
      csv, headers, totalRows: outputRows.length,
      sourceFiles: selected.map(file => file.name),
      warnings: Array.from(new Set(pageWarnings)),
      lowConfidenceWords, totalWords, balanceChecks, balanceMismatches,
      samples: outputRows.slice(0, 5)
    };
  }

  window.FamilyPassbookOcr = { recognize, inspectPdf, recognizePdf };
})();