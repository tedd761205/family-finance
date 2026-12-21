/* Annual realized FX trend.
 * Uses the existing permission-protected report endpoint and the existing
 * account list API. No ledger data is written and currencies are never mixed.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  let requestSequence = 0;
  let lastFamilyId = null;

  function numberAmount(value) {
    const amount = Number(value || 0);
    return Number.isFinite(amount) ? amount : 0;
  }

  function formatTrendAmount(value, maximumFractionDigits = 2) {
    return new Intl.NumberFormat("zh-TW", {
      minimumFractionDigits: 0,
      maximumFractionDigits
    }).format(numberAmount(value));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function renderRealizedFxYearTrend(data, year, accounts) {
    const host = $("realized-fx-year-trend-list");
    const empty = $("realized-fx-year-trend-empty");
    host.replaceChildren();

    const accountMap = new Map(
      (accounts || []).map((account) => [Number(account.id), account])
    );
    const groups = new Map();

    for (const item of data.summary || []) {
      const monthText = String(item.month || "");
      if (!monthText.startsWith(String(year) + "-")) continue;
      const accountId = Number(item.account_id);
      const currency = String(item.account_currency_code || "");
      const groupKey = accountId + "|" + currency;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          accountId,
          currency,
          months: Array.from({ length: 12 }, () => null)
        });
      }
      const monthNumber = Number(monthText.slice(5, 7));
      if (monthNumber >= 1 && monthNumber <= 12) {
        groups.get(groupKey).months[monthNumber - 1] = item;
      }
    }

    if (groups.size === 0) {
      empty.textContent = year + " 年沒有有效匯差退款。作廢退款、零匯差及同幣別退款不列入統計。";
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    const sortedGroups = [...groups.values()].sort((a, b) =>
      a.currency.localeCompare(b.currency) || a.accountId - b.accountId
    );

    for (const group of sortedGroups) {
      const monthRows = group.months.map((item) => ({
        gain: numberAmount(item?.gross_gain_amount),
        loss: numberAmount(item?.gross_loss_amount),
        net: numberAmount(item?.net_amount),
        count: Number(item?.refund_count || 0)
      }));
      const totalGain = monthRows.reduce((sum, item) => sum + item.gain, 0);
      const totalLoss = monthRows.reduce((sum, item) => sum + item.loss, 0);
      const totalNet = monthRows.reduce((sum, item) => sum + item.net, 0);
      const maxBar = Math.max(
        0,
        ...monthRows.map((item) => Math.max(item.gain, item.loss))
      );

      const account = accountMap.get(group.accountId);
      const accountLabel = account
        ? account.name + "（#" + group.accountId + "）"
        : "帳戶 #" + group.accountId;
      const card = element("article", "fx-year-trend-card");
      const heading = element("h5", "", accountLabel + " · " + group.currency);
      card.append(heading);

      const totals = element("div", "fx-year-trend-totals");
      for (const [label, value, kind] of [
        ["全年匯兌收益", totalGain, "gain"],
        ["全年匯兌損失", totalLoss, "loss"],
        ["全年淨匯差", totalNet, "net"]
      ]) {
        const metric = element("div", "fx-year-trend-total " + kind);
        metric.append(
          element("span", "", label),
          element("strong", "", formatTrendAmount(value, 4) + " " + group.currency)
        );
        totals.append(metric);
      }
      card.append(totals);

      const legend = element("div", "fx-year-trend-legend");
      legend.append(
        element("span", "gain", "收益"),
        element("span", "loss", "損失")
      );
      card.append(legend);

      const chart = element("div", "fx-year-trend-chart");
      chart.setAttribute("role", "group");
      chart.setAttribute("aria-label", year + " 年 " + accountLabel + " " + group.currency + " 每月匯兌收益與損失");
      const months = element("div", "fx-year-trend-months");

      monthRows.forEach((item, index) => {
        const monthNumber = index + 1;
        const month = element("div", "fx-year-trend-month");
        month.append(element("span", "fx-year-trend-month-label", monthNumber + " 月"));

        const bars = element("div", "fx-year-trend-bars");
        const gainBar = element("span", "fx-year-trend-bar gain");
        const lossBar = element("span", "fx-year-trend-bar loss");
        const gainHeight = item.gain > 0 && maxBar > 0
          ? Math.max(3, Math.round(item.gain / maxBar * 48))
          : 0;
        const lossHeight = item.loss > 0 && maxBar > 0
          ? Math.max(3, Math.round(item.loss / maxBar * 48))
          : 0;
        gainBar.style.height = gainHeight + "px";
        lossBar.style.height = lossHeight + "px";
        gainBar.title = "匯兌收益 " + formatTrendAmount(item.gain, 4) + " " + group.currency;
        lossBar.title = "匯兌損失 " + formatTrendAmount(item.loss, 4) + " " + group.currency;
        bars.append(gainBar, lossBar);
        month.append(bars);

        const gainText = item.gain > 0 ? "+" + formatTrendAmount(item.gain) : "—";
        const lossText = item.loss > 0 ? "-" + formatTrendAmount(item.loss) : "—";
        month.append(
          element("span", "fx-year-trend-month-gain", gainText),
          element("span", "fx-year-trend-month-loss", lossText)
        );
        const netText = (item.net > 0 ? "+" : "") + formatTrendAmount(item.net);
        month.append(element("strong", "fx-year-trend-month-net", netText));
        month.setAttribute(
          "aria-label",
          monthNumber + " 月：收益 " + formatTrendAmount(item.gain, 4) +
          "、損失 " + formatTrendAmount(item.loss, 4) +
          "、淨匯差 " + formatTrendAmount(item.net, 4) + " " + group.currency +
          "，" + item.count + " 筆"
        );
        months.append(month);
      });

      chart.append(months);
      card.append(chart);
      host.append(card);
    }
  }

  async function loadRealizedFxYearTrend() {
    const bridge = window.FamilyFinanceBridge;
    const familyId = bridge?.getSelectedFamilyId?.();
    const year = Number($("report-year")?.value);
    let accountId = $("realized-fx-account-filter")?.value || "";
    if (lastFamilyId !== null && lastFamilyId !== familyId) {
      $("realized-fx-account-filter").value = "";
      accountId = "";
    }
    lastFamilyId = familyId;
    const host = $("realized-fx-year-trend-list");
    const empty = $("realized-fx-year-trend-empty");
    const loading = $("realized-fx-year-trend-loading");
    const status = $("realized-fx-year-trend-status");

    if (!familyId) return;
    const requestId = ++requestSequence;
    host.replaceChildren();
    empty.classList.add("hidden");

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      status.textContent = "請輸入 2000 至 2100 之間的報表年份。";
      return;
    }

    const isCurrentRequest = () =>
      requestId === requestSequence &&
      bridge.getSelectedFamilyId() === familyId &&
      Number($("report-year")?.value) === year &&
      ($("realized-fx-account-filter")?.value || "") === accountId;

    const params = new URLSearchParams({ family_id: String(familyId) });
    params.set("start_date", year + "-01-01");
    params.set("end_date", year + "-12-31");
    if (accountId) params.set("account_id", accountId);

    status.textContent = "正在載入 " + year + " 年度匯兌趨勢…";
    loading.classList.remove("hidden");

    const accountsRequest = bridge.api(
      "/accounts?family_id=" + familyId + "&include_inactive=true"
    ).catch(() => ({ accounts: [] }));

    try {
      const [data, accountData] = await Promise.all([
        bridge.api("/reports/realized-fx-summary?" + params.toString()),
        accountsRequest
      ]);
      if (!isCurrentRequest()) return;
      const accounts = Array.isArray(accountData.accounts) ? accountData.accounts : [];
      renderRealizedFxYearTrend(data, year, accounts);
      status.textContent = year + " 年度有效匯差退款 " +
        Number(data.refund_count || 0) + " 筆；依帳戶及幣別分開統計。";
    } catch (error) {
      if (!isCurrentRequest()) return;
      status.textContent = "年度匯兌趨勢載入失敗：" + (error?.message || "請稍後再試。");
      host.replaceChildren();
      empty.classList.add("hidden");
    } finally {
      if (requestId === requestSequence) loading.classList.add("hidden");
    }
  }

  [
    "open-reports",
    "apply-reports",
    "refresh-reports",
    "apply-realized-fx-filter",
    "refresh-realized-fx-year-trend"
  ].forEach((id) => {
    $(id)?.addEventListener("click", () => {
      void loadRealizedFxYearTrend();
    });
  });

  $("report-year")?.addEventListener("change", () => {
    if (!$("reports-view")?.classList.contains("hidden")) {
      void loadRealizedFxYearTrend();
    }
  });
})();
