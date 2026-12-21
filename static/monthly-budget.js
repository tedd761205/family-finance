/* Monthly budget vs actual expense comparison. */
(() => {
  const $ = (id) => document.getElementById(id);
  const bridge = () => window.FamilyFinanceBridge;
  let requestId = 0;
  let lastFamilyId = null;
  let categoryRows = [];
  let latestReport = null;
  let editingExisting = false;
  let editingPeriod = null;
  let editingFamilyId = null;

  function enabled() {
    return Boolean(bridge()?.isMonthlyBudgetsEnabled?.()) &&
      !$("monthly-budget-block")?.classList.contains("hidden");
  }

  function canCreate() {
    return Boolean(bridge()?.hasPermission?.("categories.create"));
  }

  function canUpdate() {
    return Boolean(bridge()?.hasPermission?.("categories.update"));
  }

  function canManage() {
    return canCreate() || canUpdate();
  }

  function canVoid() {
    return Boolean(bridge()?.hasPermission?.("categories.void"));
  }

  function amount(value) {
    const result = Number(value ?? 0);
    return Number.isFinite(result) ? result : 0;
  }

  function formatAmount(value) {
    return new Intl.NumberFormat("zh-TW", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    }).format(amount(value));
  }

  function money(value, currency) {
    return formatAmount(value) + " " + currency;
  }

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined && text !== null) result.textContent = String(text);
    return result;
  }

  function status(message, isError = false) {
    const element = $("monthly-budget-status");
    if (!element) return;
    element.textContent = message || "";
    element.classList.toggle("error-text", isError);
  }

  function period() {
    return {
      year: Number($("report-year")?.value),
      month: Number($("report-month")?.value)
    };
  }

  function periodLabel(year, month) {
    return year + " 年 " + month + " 月";
  }

  function setManagerVisibility() {
    const fold = $("monthly-budget-manage-fold");
    if (!fold) return;
    fold.classList.toggle("hidden", !canManage());
  }

  async function loadCategories(familyId, expectedRequestId) {
    const result = await bridge().api(
      "/categories?family_id=" + encodeURIComponent(familyId) +
      "&category_type=expense&include_inactive=true"
    );
    const rows = Array.isArray(result.categories) ? result.categories : [];
    // Ignore stale category responses after a family switch or a newer report request.
    if (expectedRequestId !== requestId ||
        bridge()?.getSelectedFamilyId?.() !== familyId) return;
    categoryRows = rows;
    const select = $("monthly-budget-category");
    if (!select) return;
    const selected = select.value;
    select.replaceChildren();
    if (!categoryRows.length) {
      select.add(new Option("目前沒有可用的支出分類", ""));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.add(new Option("請選擇支出分類", ""));
    for (const category of categoryRows) {
      const option = new Option(
        category.name + (category.is_active === false ? "（已停用）" : ""),
        String(category.id)
      );
      option.disabled = category.is_active === false;
      select.add(option);
    }
    if (selected && categoryRows.some((row) => String(row.id) === selected)) {
      select.value = selected;
    }
  }

  function renderSummary(summaries) {
    const host = $("monthly-budget-summary");
    host.replaceChildren();
    for (const summary of summaries || []) {
      const card = node("article", "monthly-budget-summary-card");
      card.append(node("h4", "", summary.currency_code + " 預算摘要"));
      const metrics = node("div", "monthly-budget-summary-metrics");
      const rows = [
        ["已編列預算", summary.total_budget_amount],
        ["全部實際支出", summary.total_actual_amount],
        ["編列分類支出", summary.actual_for_budgeted_categories],
        ["預算餘額", summary.remaining_budget_amount]
      ];
      for (const [label, value] of rows) {
        const metric = node("div", "monthly-budget-summary-metric");
        metric.append(
          node("span", "", label),
          node("strong", "", money(value, summary.currency_code))
        );
        metrics.append(metric);
      }
      card.append(metrics);
      const meta = node(
        "p",
        "tiny muted",
        "超出預算分類 " + Number(summary.over_budget_category_count || 0) +
        " 個 · 已編列 " + Number(summary.budgeted_category_count || 0) +
        " 個 · 尚未編列 " + Number(summary.unbudgeted_category_count || 0) + " 個"
      );
      card.append(meta);
      host.append(card);
    }
  }

  function renderItem(item) {
    const card = node(
      "article",
      "monthly-budget-item" + (item.has_budget && amount(item.over_budget_amount) > 0 ? " over-budget" : "")
    );
    const top = node("div", "monthly-budget-item-top");
    const identity = node("div", "monthly-budget-item-identity");
    identity.append(
      node("strong", "", item.category_name),
      node("small", "", item.currency_code + (item.has_budget ? " · 已編列預算" : " · 尚未編列預算"))
    );
    top.append(identity);
    if (item.has_budget) {
      const badge = node(
        "span",
        "monthly-budget-status-pill" + (amount(item.over_budget_amount) > 0 ? " warning" : " normal"),
        amount(item.over_budget_amount) > 0 ? "超出預算" : "預算內"
      );
      top.append(badge);
    }
    card.append(top);

    const metrics = node("div", "monthly-budget-item-metrics");
    if (item.has_budget) {
      metrics.append(
        makeMetric("每月預算", money(item.budget_amount, item.currency_code)),
        makeMetric("實際支出", money(item.actual_amount, item.currency_code)),
        makeMetric(
          amount(item.over_budget_amount) > 0 ? "超支金額" : "剩餘預算",
          money(Math.abs(amount(item.remaining_amount)), item.currency_code)
        ),
        makeMetric("使用率", item.usage_percentage === null ? "—" : formatAmount(item.usage_percentage) + "%")
      );
    } else {
      metrics.append(
        makeMetric("實際支出", money(item.actual_amount, item.currency_code)),
        makeMetric("交易筆數", Number(item.transaction_count || 0) + " 筆")
      );
    }
    card.append(metrics);

    if (item.has_budget) {
      const track = node("div", "monthly-budget-progress");
      const fill = node("span", "monthly-budget-progress-fill" +
        (amount(item.over_budget_amount) > 0 ? " warning" : ""));
      const usage = Math.max(0, amount(item.usage_percentage));
      fill.style.width = Math.min(100, usage) + "%";
      track.append(fill);
      card.append(track);
      const note = item.note ? item.note : "尚未填寫備註";
      card.append(node("p", "tiny muted monthly-budget-note", note));
    }
    card.append(node("p", "tiny muted monthly-budget-transaction-count",
      Number(item.transaction_count || 0) + " 筆實際支出交易"));

    if (item.has_budget && (canUpdate() || canVoid())) {
      const actions = node("div", "monthly-budget-actions");
      if (canUpdate()) {
        const edit = node("button", "secondary small", "修改預算");
        edit.type = "button";
        edit.addEventListener("click", () => beginEdit(item));
        actions.append(edit);
      }
      if (canVoid()) {
        const remove = node("button", "danger small", "停用預算");
        remove.type = "button";
        remove.addEventListener("click", () => voidBudget(item, remove));
        actions.append(remove);
      }
      card.append(actions);
    }
    return card;
  }

  function makeMetric(label, value) {
    const result = node("div", "monthly-budget-item-metric");
    result.append(node("span", "", label), node("strong", "", value));
    return result;
  }

  function render(data) {
    latestReport = data;
    const host = $("monthly-budget-list");
    const empty = $("monthly-budget-empty");
    host.replaceChildren();
    $("monthly-budget-period").textContent = periodLabel(data.year, data.month);
    renderSummary(data.currency_summaries || []);
    const items = data.items || [];
    empty.classList.toggle("hidden", items.length > 0);
    for (const item of items) host.append(renderItem(item));
    setManagerVisibility();
  }

  function updateFormPermission() {
    const submit = $("monthly-budget-submit");
    if (!submit) return;
    submit.disabled = editingExisting ? !canUpdate() : !canCreate();
  }

  function resetForm() {
    $("monthly-budget-form")?.reset();
    editingExisting = false;
    editingPeriod = null;
    editingFamilyId = null;
    $("monthly-budget-submit").textContent = "儲存這個月份的預算";
    $("monthly-budget-category").disabled = categoryRows.length === 0;
    updateFormPermission();
  }

  function beginEdit(item) {
    editingExisting = true;
    const report = latestReport || period();
    editingPeriod = { year: Number(report.year), month: Number(report.month) };
    editingFamilyId = String(bridge().getSelectedFamilyId());
    const fold = $("monthly-budget-manage-fold");
    if (fold) fold.open = true;
    $("monthly-budget-category").value = String(item.category_id);
    $("monthly-budget-currency").value = item.currency_code;
    $("monthly-budget-amount").value = String(item.budget_amount);
    $("monthly-budget-note").value = item.note || "";
    $("monthly-budget-submit").textContent = "更新這個月份的預算";
    updateFormPermission();
    status("正在修改 " + periodLabel(editingPeriod.year, editingPeriod.month) + " 的預算。");
    $("monthly-budget-amount").focus();
  }

  async function voidBudget(item, button) {
    const accepted = window.confirm(
      "確定停用「" + item.category_name + "」的 " + item.currency_code +
      " 預算？\n\n實際支出交易不會被修改，預算紀錄會保留在稽核紀錄中。"
    );
    if (!accepted) return;
    if (button) {
      button.disabled = true;
      button.textContent = "正在停用…";
    }
    const familyId = bridge().getSelectedFamilyId();
    try {
      await bridge().api(
        "/budgets/monthly/" + encodeURIComponent(item.budget_id) +
        "?family_id=" + encodeURIComponent(familyId),
        {
          method: "DELETE",
          body: JSON.stringify({ reason: "使用者停用每月預算" })
        }
      );
      status("預算已停用，實際交易沒有變更。");
      await load();
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = "停用預算";
      }
      status(error.message || "停用預算失敗。", true);
    }
  }

  async function save(event) {
    event.preventDefault();
    if (editingExisting ? !canUpdate() : !canCreate()) {
      status(
        editingExisting
          ? "目前帳號沒有修改預算的權限。"
          : "目前帳號沒有新增預算的權限。",
        true
      );
      return;
    }
    const familyId = bridge().getSelectedFamilyId();
    const selected = period();
    if (editingExisting && editingFamilyId &&
        String(familyId) !== editingFamilyId) {
      status("家庭已切換；此表單仍在編輯原家庭的預算。請先按「清除表單」，再選擇新家庭的預算。", true);
      return;
    }
    if (editingExisting && editingPeriod &&
        (selected.year !== editingPeriod.year || selected.month !== editingPeriod.month)) {
      status(
        "報表年月已切換；此表單仍在編輯 " +
        periodLabel(editingPeriod.year, editingPeriod.month) +
        " 的預算。請先按「清除表單」，再選擇其他月份。",
        true
      );
      return;
    }
    const amountText = $("monthly-budget-amount").value;
    const amountValue = Number(amountText);
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      status("預算金額必須大於 0。", true);
      return;
    }
    const payload = {
      category_id: Number($("monthly-budget-category").value),
      year: editingExisting && editingPeriod ? editingPeriod.year : selected.year,
      month: editingExisting && editingPeriod ? editingPeriod.month : selected.month,
      currency_code: $("monthly-budget-currency").value,
      budget_amount: amountText,
      note: $("monthly-budget-note").value.trim() || null
    };
    if (!payload.category_id) {
      status("請先選擇支出分類。", true);
      return;
    }
    const submit = $("monthly-budget-submit");
    submit.disabled = true;
    try {
      const result = await bridge().api(
        "/budgets/monthly?family_id=" + encodeURIComponent(familyId),
        { method: "PUT", body: JSON.stringify(payload) }
      );
      status(result.message || "預算已儲存。");
      resetForm();
      await load();
    } catch (error) {
      status(error.message || "儲存預算失敗。", true);
    } finally {
      updateFormPermission();
    }
  }

  async function load() {
    const api = bridge();
    if (!enabled() || !api?.getSelectedFamilyId?.()) return;
    const familyId = api.getSelectedFamilyId();
    const selected = period();
    if (!Number.isInteger(selected.year) || selected.year < 2000 ||
        selected.year > 2100 || !Number.isInteger(selected.month) ||
        selected.month < 1 || selected.month > 12) {
      status("請先確認上方報表年月。", true);
      return;
    }
    const currentRequest = ++requestId;
    if (lastFamilyId !== familyId) {
      lastFamilyId = familyId;
      categoryRows = [];
      const select = $("monthly-budget-category");
      if (select) {
        select.replaceChildren(new Option("正在載入新家庭的支出分類…", ""));
        select.disabled = true;
      }
    }
    status("正在載入預算與實際支出…");
    $("monthly-budget-period").textContent = periodLabel(selected.year, selected.month);

    const categoryTask = canManage()
      ? loadCategories(familyId, currentRequest).catch((error) => ({ error }))
      : Promise.resolve(null);
    try {
      const [reportResult, categoryResult] = await Promise.all([
        api.api(
          "/budgets/monthly?family_id=" + encodeURIComponent(familyId) +
          "&year=" + selected.year + "&month=" + selected.month
        ),
        categoryTask
      ]);
      if (currentRequest !== requestId ||
          api.getSelectedFamilyId() !== familyId ||
          period().year !== selected.year ||
          period().month !== selected.month) return;
      render(reportResult);
      const budgetScope = reportResult.budget_scope === "own" ? "個人預算範圍" : "家庭預算範圍";
      const actualScope = reportResult.actual_scope === "own" ? "個人交易範圍" : "家庭交易範圍";
      const categoryWarning = categoryResult?.error
        ? "；分類選單目前無法讀取，請確認分類查看權限"
        : "";
      status("已更新 " + periodLabel(selected.year, selected.month) +
        " 的預算與支出比較（" + budgetScope + "／" + actualScope +
        "）；未編列預算的支出也會另外列示" + categoryWarning + "。");
    } catch (error) {
      if (currentRequest !== requestId) return;
      $("monthly-budget-list").replaceChildren();
      $("monthly-budget-summary").replaceChildren();
      $("monthly-budget-empty").classList.add("hidden");
      status(error.message || "預算比較載入失敗。", true);
    }
  }

  function initialize() {
    $("refresh-monthly-budgets")?.addEventListener("click", () => void load());
    $("monthly-budget-form")?.addEventListener("submit", (event) => void save(event));
    $("monthly-budget-reset")?.addEventListener("click", resetForm);
    window.addEventListener("family-finance:monthly-budgets-feature-updated", () => {
      if (enabled()) void load();
    });
    window.addEventListener("family-finance:permissions-updated", () => {
      setManagerVisibility();
      if (enabled()) void load();
    });
    if (enabled()) void load();
  }

  window.FamilyFinanceMonthlyBudgets = { load };
  initialize();
})();
