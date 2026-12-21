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

  function amountByCurrency(rows) {
    const amounts = new Map();
    for (const item of rows || []) {
      const currency = String(item.currency_code || "");
      if (!currency) continue;
      amounts.set(currency, (amounts.get(currency) || 0) + numberAmount(item.amount));
    }
    return amounts;
  }

  function fxTotalsByCurrency(data) {
    const totals = new Map();
    for (const item of data?.summary || []) {
      const currency = String(item.account_currency_code || "");
      if (!currency) continue;
      if (!totals.has(currency)) {
        totals.set(currency, { gain: 0, loss: 0, net: 0, refundCount: 0 });
      }
      const summary = totals.get(currency);
      summary.gain += numberAmount(item.gross_gain_amount);
      summary.loss += numberAmount(item.gross_loss_amount);
      summary.net += numberAmount(item.net_amount);
      summary.refundCount += Number(item.refund_count || 0);
    }
    return totals;
  }

  function financeOverviewMetric(label, value, currency, kind = "") {
    const metric = element("div", "finance-overview-metric " + kind);
    metric.append(
      element("span", "", label),
      element("strong", "", formatTrendAmount(value, 4) + " " + currency)
    );
    return metric;
  }

  function accountTypeLabel(accountType) {
    const labels = {
      bank: "銀行帳戶",
      time_deposit: "定期存款",
      cash: "現金",
      e_wallet: "電子支付",
      e_payment: "電子支付",
      credit_card: "信用卡",
      investment: "投資帳戶",
      other: "其他帳戶"
    };
    return labels[accountType] || "其他帳戶";
  }

  function renderFinancialOverview(yearly, accountOverview, fxData, year, dataStatus = {}) {
    const host = $("financial-overview-grid");
    const empty = $("financial-overview-empty");
    const status = $("financial-overview-status");
    host.replaceChildren();

    const income = amountByCurrency(yearly?.total_income);
    const expense = amountByCurrency(yearly?.total_expense);
    const net = amountByCurrency(yearly?.net_amount);
    const accountCurrencyRows = accountOverview?.currency_summaries || [];
    const accountCurrencies = new Map(
      accountCurrencyRows.map((item) => [String(item.currency_code), item])
    );
    const fxCurrencies = fxTotalsByCurrency(fxData);
    const allCurrencies = new Set([
      ...income.keys(), ...expense.keys(), ...net.keys(),
      ...accountCurrencies.keys(), ...fxCurrencies.keys()
    ]);

    if (allCurrencies.size === 0) {
      empty.textContent = "所選年度沒有收支或匯差資料，目前也沒有可顯示的啟用帳戶。";
      empty.classList.remove("hidden");
      status.textContent = accountOverview
        ? year + " 年度資料已更新。"
        : year + " 年度收支及匯差已更新；目前角色無法讀取帳戶資產總覽。";
      return;
    }
    empty.classList.add("hidden");

    const accounts = accountOverview?.accounts || [];
    const sortedCurrencies = [...allCurrencies].sort((a, b) => a.localeCompare(b));

    for (const currency of sortedCurrencies) {
      const incomeAmount = income.get(currency) || 0;
      const expenseAmount = expense.get(currency) || 0;
      const netAmount = net.has(currency) ? net.get(currency) : incomeAmount - expenseAmount;
      const position = accountCurrencies.get(currency);
      const fx = fxCurrencies.get(currency) || { gain: 0, loss: 0, net: 0, refundCount: 0 };
      const currencyAccounts = accounts
        .filter((item) => String(item.currency_code) === currency)
        .sort((a, b) => String(a.account_name || "").localeCompare(String(b.account_name || ""), "zh-Hant"));

      const card = element("article", "finance-overview-card");
      const cardHeading = element("h4", "", currency + " 財務摘要");
      card.append(cardHeading);

      const sections = element("div", "finance-overview-sections");

      const flowSection = element("section", "finance-overview-section");
      flowSection.append(element("h5", "", "年度收支 · 期間累計"));
      if (dataStatus.yearlyAvailable !== false) {
        const flowMetrics = element("div", "finance-overview-metrics");
        flowMetrics.append(
          financeOverviewMetric("總收入", incomeAmount, currency, "income"),
          financeOverviewMetric("總支出", expenseAmount, currency, "expense"),
          financeOverviewMetric("淨收支", netAmount, currency, "net")
        );
        flowSection.append(flowMetrics);
      } else {
        flowSection.append(element("p", "tiny muted finance-overview-unavailable", "年度收支資料目前無法讀取。"));
      }
      sections.append(flowSection);

      const positionSection = element("section", "finance-overview-section");
      positionSection.append(element("h5", "", "帳戶資產 · 目前餘額"));
      if (accountOverview) {
        const assets = numberAmount(position?.total_asset_balance);
        const debt = numberAmount(position?.total_credit_card_debt);
        const netPosition = position
          ? numberAmount(position.net_position)
          : assets - debt;
        const positionMetrics = element("div", "finance-overview-metrics");
        positionMetrics.append(
          financeOverviewMetric("資產帳戶餘額", assets, currency, "income"),
          financeOverviewMetric("信用卡未繳", debt, currency, "expense"),
          financeOverviewMetric("目前淨部位", netPosition, currency, "net")
        );
        positionSection.append(positionMetrics);
        const counts = element("p", "tiny muted",
          "資產帳戶 " + Number(position?.asset_account_count || 0) +
          " 個 · 信用卡 " + Number(position?.credit_card_count || 0) + " 張");
        positionSection.append(counts);
      } else {
        positionSection.append(element(
          "p",
          "tiny muted finance-overview-unavailable",
          "目前角色的帳戶或交易資料範圍不允許讀取資產餘額；年度收支及匯差仍可查看。"
        ));
      }
      sections.append(positionSection);

      const fxSection = element("section", "finance-overview-section");
      fxSection.append(element("h5", "", "年度已實現匯差 · 獨立備忘"));
      if (dataStatus.fxAvailable !== false) {
        const fxMetrics = element("div", "finance-overview-metrics");
        fxMetrics.append(
          financeOverviewMetric("匯兌收益", fx.gain, currency, "income"),
          financeOverviewMetric("匯兌損失", fx.loss, currency, "expense"),
          financeOverviewMetric("淨匯差", fx.net, currency, "net")
        );
        fxSection.append(fxMetrics);
        fxSection.append(element("p", "tiny muted", fx.refundCount + " 筆有效退款匯差；不計入一般收支。"));
      } else {
        fxSection.append(element("p", "tiny muted finance-overview-unavailable", "年度匯差資料目前無法讀取。"));
      }
      sections.append(fxSection);

      card.append(sections);

      if (accountOverview && currencyAccounts.length > 0) {
        const details = document.createElement("details");
        details.className = "finance-overview-accounts";
        const summary = document.createElement("summary");
        summary.append(
          element("span", "", "查看帳戶餘額"),
          element("small", "", currencyAccounts.length + " 個帳戶")
        );
        details.append(summary);
        const list = element("div", "finance-overview-account-list");
        for (const account of currencyAccounts) {
          const row = element("div", "finance-overview-account-row");
          const identity = element("div", "finance-overview-account-identity");
          identity.append(
            element("strong", "", account.account_name || ("帳戶 #" + account.account_id)),
            element("small", "", accountTypeLabel(account.account_type))
          );
          const balanceLabel = account.account_type === "credit_card" ? "未繳金額" : "目前餘額";
          const balance = element("strong", "finance-overview-account-balance",
            balanceLabel + " " + formatTrendAmount(account.current_balance, 4) + " " + currency);
          row.append(identity, balance);
          list.append(row);
        }
        details.append(list);
        card.append(details);
      }

      host.append(card);
    }

    const notes = [];
    if (dataStatus.yearlyAvailable === false) notes.push("年度收支資料目前無法讀取");
    if (!accountOverview) notes.push("帳戶資產資料因目前權限範圍無法讀取");
    if (dataStatus.fxAvailable === false) notes.push("年度匯差資料目前無法讀取");
    notes.push("年度收支為期間累計；帳戶餘額為目前快照；匯兌損益為獨立備忘，不重複計入收支");
    status.textContent = year + " 年度總覽已更新。 " + notes.join("；") + "。";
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

    const allFxParams = new URLSearchParams({ family_id: String(familyId) });
    allFxParams.set("start_date", year + "-01-01");
    allFxParams.set("end_date", year + "-12-31");
    const accountsRequest = bridge.api(
      "/accounts?family_id=" + familyId + "&include_inactive=true"
    ).catch(() => ({ accounts: [] }));
    const yearlyRequest = bridge.api(
      "/reports/yearly-summary?family_id=" + familyId + "&year=" + year
    ).then((data) => ({ data })).catch((error) => ({ error }));
    const accountOverviewRequest = bridge.api(
      "/reports/account-overview?family_id=" + familyId + "&active_only=true"
    ).then((data) => ({ data })).catch((error) => ({ error }));
    const allFxRequest = accountId
      ? bridge.api("/reports/realized-fx-summary?" + allFxParams.toString())
          .then((data) => ({ data })).catch((error) => ({ error }))
      : null;

    try {
      const [data, accountData, yearlyResult, accountOverviewResult, allFxResult] = await Promise.all([
        bridge.api("/reports/realized-fx-summary?" + params.toString()),
        accountsRequest,
        yearlyRequest,
        accountOverviewRequest,
        allFxRequest
      ]);
      if (!isCurrentRequest()) return;
      const accounts = Array.isArray(accountData.accounts) ? accountData.accounts : [];
      renderRealizedFxYearTrend(data, year, accounts);
      status.textContent = year + " 年度有效匯差退款 " +
        Number(data.refund_count || 0) + " 筆；依帳戶及幣別分開統計。";

      const overviewFxData = accountId
        ? allFxResult?.data
        : data;
      const overviewAvailable = Boolean(
        yearlyResult.data || accountOverviewResult.data || overviewFxData
      );
      if (overviewAvailable) {
        renderFinancialOverview(
          yearlyResult.data || null,
          accountOverviewResult.data || null,
          overviewFxData || null,
          year,
          {
            yearlyAvailable: Boolean(yearlyResult.data),
            fxAvailable: Boolean(overviewFxData)
          }
        );
      } else {
        $("financial-overview-grid").replaceChildren();
        $("financial-overview-empty").textContent =
          year + " 年度總覽資料目前無法讀取，請稍後重新整理。";
        $("financial-overview-empty").classList.remove("hidden");
        $("financial-overview-status").textContent =
          "年度收支、帳戶資產及年度匯差資料目前均無法讀取。";
      }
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
    "refresh-realized-fx-year-trend",
    "refresh-financial-overview"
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
