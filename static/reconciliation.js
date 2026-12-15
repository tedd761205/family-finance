/* G-03-02-06 Responsive bank and credit-card reconciliation workspace */
(function(){
  let reconciliationAccounts=[];
  let reconciliationBatches=[];
  let reconciliationSessions=[];
  let activeReconciliationSession=null;
  let activeReconciliationRows=[];
  let reconciliationSuggestions=new Map();

  const el=id=>document.getElementById(id);
  const statusLabels={draft:"草稿",in_progress:"進行中",completed:"已完成",cancelled:"已取消"};
  const rowStatusLabels={unmatched:"待核對",partially_matched:"部分核對",matched:"已核對",excluded:"已排除"};

  function reconciliationNotice(message,type="success"){
    const node=el("bank-reconciliation-notice");
    node.textContent=message;
    node.className="notice show "+type;
  }
  function clearReconciliationNotice(){
    const node=el("bank-reconciliation-notice");
    node.textContent="";
    node.className="notice";
  }
  function makeButton(label,className,handler){
    const button=document.createElement("button");
    button.type="button";
    button.className=className||"secondary small";
    button.textContent=label;
    button.addEventListener("click",handler);
    return button;
  }
  function makeText(tag,className,value){
    const node=document.createElement(tag);
    if(className)node.className=className;
    node.textContent=value??"";
    return node;
  }
  function dateLabel(value){
    if(!value)return "—";
    const date=new Date(value);
    return Number.isNaN(date.getTime())?String(value):date.toLocaleDateString("zh-TW",{timeZone:"Asia/Taipei"});
  }
  function dateShift(value,days){
    const date=new Date(value+"T12:00:00Z");
    date.setUTCDate(date.getUTCDate()+days);
    return date.toISOString().slice(0,10);
  }
  function statusClass(value){
    return "reconciliation-status reconciliation-status-"+String(value||"unknown").replace(/[^a-z_]/g,"");
  }
  function fillBatchOptions(){
    const accountId=Number(el("reconciliation-account").value||0);
    const select=el("reconciliation-batch");
    select.replaceChildren(new Option("選擇已確認的匯入批次",""));
    const matches=reconciliationBatches.filter(item=>item.status==="confirmed"&&Number(item.account_id)===accountId);
    for(const batch of matches){
      const label="#"+batch.id+" · "+(batch.source_filename||"銀行明細")+" · "+(batch.confirmed_at?dateLabel(batch.confirmed_at):"已確認")+" · "+(batch.total_rows||0)+" 筆";
      select.add(new Option(label,String(batch.id)));
    }
    if(!matches.length)select.add(new Option("此帳戶沒有已確認的匯入批次",""));
  }
  async function loadReconciliationSetup(){
    const [accountResult,batchResult]=await Promise.all([
      api("/accounts?family_id="+selectedFamilyId),
      api("/imports/batches?family_id="+selectedFamilyId+"&limit=200")
    ]);
    reconciliationAccounts=(accountResult.accounts||[]).filter(item=>item.is_active!==false);
    reconciliationBatches=batchResult.batches||[];
    const accountSelect=el("reconciliation-account");
    const previous=accountSelect.value;
    accountSelect.replaceChildren(new Option("選擇帳戶",""));
    for(const account of reconciliationAccounts){
      accountSelect.add(new Option(account.name+" · "+accountTypeLabel(account.account_type)+" · "+account.currency_code,String(account.id)));
    }
    if(previous&&reconciliationAccounts.some(item=>String(item.id)===previous))accountSelect.value=previous;
    else if(reconciliationAccounts.length)accountSelect.value=String(reconciliationAccounts[0].id);
    fillBatchOptions();
    el("reconciliation-period-start").value=el("reconciliation-period-start").value||localDateString().slice(0,8)+"01";
    el("reconciliation-period-end").value=el("reconciliation-period-end").value||localDateString();
  }
  async function loadReconciliationSessions(){
    const result=await api("/reconciliations/sessions?family_id="+selectedFamilyId+"&limit=100");
    reconciliationSessions=result.sessions||[];
    const host=el("reconciliation-session-list");
    host.replaceChildren();
    el("reconciliation-session-count").textContent=reconciliationSessions.length+" 個工作階段";
    el("reconciliation-session-empty").classList.toggle("hidden",reconciliationSessions.length>0);
    for(const session of reconciliationSessions){
      const account=reconciliationAccounts.find(item=>item.id===session.account_id);
      const card=document.createElement("article");
      card.className="reconciliation-session-card";
      const info=document.createElement("div");
      info.className="reconciliation-session-info";
      info.append(
        makeText("strong",(null),"#"+session.id+" · "+(account?.name||("帳戶 #"+session.account_id))),
        makeText("p","tiny muted",dateLabel(session.period_start)+" 至 "+dateLabel(session.period_end)+" · "+session.currency_code),
        makeText("p","tiny muted","銀行明細 "+session.statement_row_count+" 筆 · 已核對 "+session.matched_row_count+" · 待處理 "+session.difference_row_count+" · 排除 "+(session.excluded_row_count||0))
      );
      const actions=document.createElement("div");
      actions.className="reconciliation-session-actions";
      actions.append(makeText("span",statusClass(session.status),statusLabels[session.status]||session.status));
      actions.append(makeButton("查看明細","secondary small",()=>loadReconciliationDetail(session.id)));
      card.append(info,actions);
      host.append(card);
    }
  }
  function renderKpis(session,rows){
    const host=el("reconciliation-kpis");
    host.replaceChildren();
    const partial=(rows||[]).filter(item=>item.reconciliation_status==="partially_matched").length;
    const metrics=[
      ["銀行明細",session.statement_row_count||0,"本期匯入列數","total"],
      ["已核對",session.matched_row_count||0,"金額已完整配對","matched"],
      ["部分配對",partial,"仍有金額尚未配對","partial"],
      ["待核對",Math.max(0,(session.difference_row_count||0)-partial),"尚未配對任何金額","unmatched"],
      ["已排除",session.excluded_row_count||0,"人工排除，不列入配對","excluded"]
    ];
    host.append(
      makeText("h4","reconciliation-kpi-heading","本次對帳進度"),
      makeText("p","tiny muted reconciliation-kpi-note","部分配對與待核對仍屬未完成；已排除不代表已核對。")
    );
    for(const [label,value,description,state] of metrics){
      const card=document.createElement("div");
      card.className="reconciliation-kpi reconciliation-kpi-"+state;
      card.append(
        makeText("span","tiny muted",label),
        makeText("strong",null,String(value)),
        makeText("small","reconciliation-kpi-description",description)
      );
      host.append(card);
    }
  }
  function renderCreditCardSummary(summary){
    const host=el("reconciliation-credit-card-summary");
    if(!host)return;
    host.replaceChildren();
    host.classList.toggle("hidden",!summary);
    if(!summary)return;

    host.append(
      makeText("h4",null,"信用卡帳單分類合計"),
      makeText("p","tiny muted","涵蓋本次對帳期間全部匯入明細，不受下方明細分頁影響。分類僅供人工核對；收支方向沿用匯入資料，摘要不明或方向不一致的項目會列為待確認。")
    );

    const currency=summary.currency_code||activeReconciliationSession?.currency_code||"TWD";
    const totals=document.createElement("div");
    totals.className="reconciliation-credit-card-summary-totals";
    const metrics=[
      ["增加欠款（支出方向）",summary.expense_total],
      ["減少欠款（收入方向）",summary.income_total],
      ["淨變動（支出－收入）",summary.net_change]
    ];
    for(const [label,value] of metrics){
      const card=document.createElement("div");
      card.className="reconciliation-credit-card-summary-total";
      card.append(
        makeText("span","tiny muted",label),
        makeText("strong",null,money(value,currency))
      );
      totals.append(card);
    }

    const categories=document.createElement("div");
    categories.className="reconciliation-credit-card-summary-categories";
    for(const item of summary.categories||[]){
      const card=document.createElement("div");
      card.className="reconciliation-credit-card-summary-item"+(item.kind==="needs_review"?" is-review":"");
      card.append(
        makeText("span","tiny muted",item.label+" · "+item.count+" 筆"),
        makeText("strong",null,money(item.amount,currency))
      );
      categories.append(card);
    }
    host.append(totals,categories);
  }

  function renderSessionActions(session,report){
    const host=el("reconciliation-session-actions");
    host.replaceChildren();
    if(session.status==="in_progress"){
      const ready=report?.ready_to_complete===true;
      const button=makeButton(ready?"完成對帳":"尚有項目待處理","primary small",completeReconciliationSession);
      button.disabled=!ready;
      host.append(button);
      if(!ready)host.append(makeText("span","tiny muted","請先完成雙向核對、差異說明與餘額檢查。"));
    }else if(session.status==="completed"){
      host.append(makeButton("重新開啟對帳","secondary small",reopenReconciliationSession));
      host.append(makeText("span","tiny muted","已完成於 "+dateLabel(session.completed_at)));
    }
  }
  function appendInvoicePaymentContext(host,item){
    if(item?.source_type!=="einvoice_payment")return;
    const merchant=item.merchant_name||"未提供店家名稱";
    const invoice=item.invoice_number||"未提供發票號碼";
    host.append(
      makeText("p","tiny muted","電子發票付款 · "+merchant+" · "+invoice+" · 發票日 "+dateLabel(item.invoice_date)),
      makeText("p","tiny muted","本次付款 "+money(item.invoice_payment_amount,item.invoice_currency_code)+" · 發票總額 "+money(item.invoice_total_amount,item.invoice_currency_code)+" · 付款日 "+dateLabel(item.payment_date))
    );
  }

  function renderReconciliationRows(rows){
    const host=el("reconciliation-rows");
    host.replaceChildren();
    el("reconciliation-rows-empty").classList.toggle("hidden",rows.length>0);
    const editable=activeReconciliationSession?.status==="in_progress";
    for(const row of rows){
      const card=document.createElement("article");
      card.className="reconciliation-row-card";
      const top=document.createElement("div");
      top.className="reconciliation-row-top";
      const identity=document.createElement("div");
      identity.className="reconciliation-row-identity";
      const entryLabel=row.credit_card_entry?.label||(row.transaction_type==="expense"?"支出":"收入");
      identity.append(
        makeText("strong",null,row.description||"（無交易說明）"),
        makeText("p","tiny muted","第 "+row.row_number+" 列 · "+dateLabel(row.transaction_date)+" · "+entryLabel+" · "+(row.external_reference||"無對帳序號"))
      );
      if(row.credit_card_entry?.needs_review){
        identity.append(makeText("p","tiny muted reconciliation-credit-card-warning",row.credit_card_entry.hint+"；請先核對原始帳單，再決定是否手動配對。"));
      }
      const amount=makeText("strong","reconciliation-row-amount",money(row.amount,row.currency_code));
      top.append(identity,amount);
      const meta=document.createElement("div");
      meta.className="reconciliation-row-meta";
      meta.append(
        makeText("span",statusClass(row.reconciliation_status),rowStatusLabels[row.reconciliation_status]||row.reconciliation_status),
        makeText("span","tiny muted","已配對 "+money(row.matched_amount,row.currency_code)),
        makeText("span","tiny muted","剩餘 "+money(row.remaining_amount,row.currency_code))
      );
      card.append(top,meta);
      if(editable&&row.reconciliation_status!=="excluded"){
        card.append(makeButton("記錄銀行端差異","secondary small",()=>createBankRowIssue(row)));
      }
      if(row.exclusion){
        const reason=makeText("p","reconciliation-reason","排除原因："+row.exclusion.reason);
        card.append(reason);
        if(editable)card.append(makeButton("解除排除","secondary small",()=>voidReconciliationExclusion(row.exclusion.id)));
      }
      if(row.matches?.length){
        const matches=document.createElement("div");
        matches.className="reconciliation-match-list";
        for(const match of row.matches){
          const line=document.createElement("div");
          line.className="reconciliation-match-line";
          line.append(makeText("span","tiny","交易 #"+match.transaction_id+" · "+money(match.allocated_amount, row.currency_code)));
          if(editable)line.append(makeButton("解除配對","danger small",()=>voidReconciliationMatch(match.id)));
          matches.append(line);
        }
        card.append(matches);
      }
      if(editable&&row.reconciliation_status!=="excluded"){
        const suggestion=(reconciliationSuggestions.get(row.id)||[]);
        if(suggestion.length){
          const group=document.createElement("div");
          group.className="reconciliation-candidates";
          group.append(makeText("h4",null,"系統比對建議（仍需人工確認）"));
          for(const candidate of suggestion){
            const candidateCard=document.createElement("div");
            candidateCard.className="reconciliation-candidate-card";
            const detail=document.createElement("div");
            detail.className="reconciliation-candidate-info";
            detail.append(
              makeText("strong",null,candidate.description||("交易 #"+candidate.transaction_id)),
              makeText("p","tiny muted",dateLabel(candidate.transaction_date)+" · "+money(candidate.amount,candidate.currency_code)+" · "+(candidate.source_label?candidate.source_label+" · ":"")+candidate.score+" 分 · "+({high:"高信心",medium:"中信心",low:"低信心"}[candidate.confidence]||candidate.confidence))
            );
            detail.append(makeText("p","tiny muted",(candidate.reasons||[]).join("；")));
            appendInvoicePaymentContext(detail,candidate);
            if(candidate.ambiguous_across_rows)detail.append(makeText("p","tiny muted","注意：此交易也出現在其他銀行明細的候選清單中。"));
            candidateCard.append(detail,makeButton("確認配對","primary small",()=>createReconciliationMatch(row,candidate.transaction_id,candidate.allocated_amount)));
            group.append(candidateCard);
          }
          card.append(group);
        }else{
          card.append(makeText("p","tiny muted",row.credit_card_entry?.kind==="other_credit"||row.credit_card_entry?.kind==="unknown"
            ?"此筆折抵摘要無法可靠區分繳款或退款，因此不提供自動候選；請先核對原始帳單，再手動搜尋家庭帳務。"
            :"目前沒有自動比對建議；可搜尋家庭帳務，或先保留待核對。"));
        }
        if(Number(row.remaining_amount)>0){
          const manualHost=document.createElement("div");
          manualHost.className="reconciliation-manual-match";
          const searchButton=makeButton("搜尋其他帳務","secondary small",()=>searchTransactionsForRow(row,manualHost));
          manualHost.append(searchButton);
          card.append(manualHost);
        }
        if(row.reconciliation_status==="unmatched"){
          card.append(makeButton("排除此明細","danger small",()=>excludeReconciliationRow(row.id)));
        }
      }
      host.append(card);
    }
  }
  function renderLedgerOnlyPanel(result){
    const host=el("reconciliation-ledger-only-list");
    const count=el("reconciliation-ledger-only-count");
    host.replaceChildren();
    if(result.error){
      count.textContent="無法載入";
      host.append(makeText("p","tiny muted","帳務端清單無法載入："+result.error.message));
      return;
    }
    const resolvedIds=new Set((activeReconciliationIssues||[])
      .filter(item=>item.status==="resolved"&&["ledger_only","explained"].includes(item.category)&&item.transaction_id!==null)
      .map(item=>Number(item.transaction_id)));
    const items=(result.data.transactions||[]).filter(item=>!resolvedIds.has(Number(item.id)));
    count.textContent=(result.data.total||0)+" 筆未配對 · "+items.length+" 筆待說明";
    if(!items.length){
      host.append(makeText("p","tiny muted","目前沒有待說明的帳務獨有交易。"));
      return;
    }
    for(const item of items){
      const card=document.createElement("article");
      card.className="reconciliation-ledger-card";
      const detail=document.createElement("div");
      detail.append(
        makeText("strong",null,item.description||("正式交易 #"+item.id)),
        makeText("p","tiny muted",dateLabel(item.transaction_date)+" · "+(item.transaction_type==="expense"?"支出":"收入")+" · "+money(item.amount,item.currency_code)+" · 交易 #"+item.id)
      );
      appendInvoicePaymentContext(detail,item);
      card.append(detail);
      if(activeReconciliationSession?.status==="in_progress"){
        card.append(makeButton("記錄帳務端差異","secondary small",()=>createLedgerOnlyIssue(item)));
      }
      host.append(card);
    }
  }

  function balanceLine(label,ledgerValue,statementValue,difference,matches,currency){
    const row=document.createElement("div");
    row.className="reconciliation-balance-line";
    const status=matches===null?"對帳單未提供":(matches?"相符":"不相符");
    const statusClassName=matches===false?"reconciliation-status-unmatched":"reconciliation-status-matched";
    row.append(
      makeText("strong",null,label),
      makeText("span","tiny muted","帳務 "+money(ledgerValue,currency)),
      makeText("span","tiny muted","對帳單 "+(statementValue===null||statementValue===undefined?"未提供":money(statementValue,currency))),
      makeText("span","tiny muted","差異 "+(difference===null||difference===undefined?"—":money(difference,currency))),
      makeText("span",matches===null?"reconciliation-status":statusClassName,status)
    );
    return row;
  }

  function renderBalanceCheck(result){
    const host=el("reconciliation-balance-check");
    host.replaceChildren();
    if(result.error){
      host.append(makeText("p","tiny muted","餘額核對無法載入："+result.error.message+"。完整餘額核對需要家庭層級交易資料範圍。"));
      return;
    }
    const data=result.data.result||{};
    const currency=result.data.currency_code||activeReconciliationSession?.currency_code||"TWD";
    host.append(
      makeText("p","tiny muted",result.data.account_name+" · "+(result.data.balance_convention==="positive_is_debt"?"信用卡：正數代表欠款":"資產帳戶：正數代表資產")),
      balanceLine("期初餘額",data.opening_balance,data.statement_opening_balance,data.opening_difference,data.opening_matches,currency),
      balanceLine("期末餘額",data.closing_balance,data.statement_closing_balance,data.closing_difference,data.closing_matches,currency),
      makeText("p","tiny muted","期間收入 "+money(data.period_income,currency)+" · 期間支出 "+money(data.period_expense,currency)+" · 淨變動 "+money(data.period_net_change,currency))
    );
  }

  function issueCategoryLabel(category){
    return ({
      bank_only:"銀行獨有",
      ledger_only:"帳務獨有",
      amount_mismatch:"金額不一致",
      date_mismatch:"日期不一致",
      pending:"待確認",
      explained:"已說明"
    })[category]||category;
  }

  function renderReconciliationIssues(result){
    const host=el("reconciliation-issues-list");
    host.replaceChildren();
    if(result.error){
      activeReconciliationIssues=[];
      host.append(makeText("p","tiny muted","差異紀錄無法載入："+result.error.message));
      return;
    }
    activeReconciliationIssues=result.data.issues||[];
    const summary=el("reconciliation-issues-count");
    summary.textContent="共 "+(result.data.total||0)+" 筆";
    if(!activeReconciliationIssues.length){
      host.append(makeText("p","tiny muted","尚無人工分類的差異紀錄。"));
      return;
    }
    for(const item of activeReconciliationIssues){
      const card=document.createElement("article");
      card.className="reconciliation-issue-card";
      const source=[
        item.bank_import_row_id?"銀行明細 #"+item.bank_import_row_id:"",
        item.transaction_id?"正式交易 #"+item.transaction_id:""
      ].filter(Boolean).join(" · ")||"未連結來源";
      card.append(
        makeText("strong",null,issueCategoryLabel(item.category)+" · "+(item.status==="resolved"?"已結案":"待處理")),
        makeText("p","tiny muted",source+" · "+item.reason),
        item.status==="resolved"?makeText("p","reconciliation-resolution","處理說明："+(item.resolution_note||"—")):makeText("p","tiny muted","尚未結案")
      );
      if(item.status==="open"&&activeReconciliationSession?.status==="in_progress"){
        card.append(makeButton("填寫處理說明並結案","secondary small",()=>resolveReconciliationIssue(item)));
      }
      host.append(card);
    }
  }

  function reconciliationReportJump(label,targetId){
    return makeButton(label,"secondary small",()=>{
      const target=el(targetId);
      if(target)target.scrollIntoView({behavior:"smooth",block:"center"});
    });
  }

  function renderFinalReport(result){
    const host=el("reconciliation-final-report");
    host.replaceChildren();
    if(result.error){
      activeReconciliationReport=null;
      host.append(makeText("p","tiny muted","最終驗收報告無法載入："+result.error.message+"。此報告需要家庭層級交易資料範圍；無法載入時不會允許完成對帳。"));
      return;
    }
    const report=result.data;
    activeReconciliationReport=report;
    const bank=report.bank_side||{};
    const ledger=report.ledger_side||{};
    const issues=report.issues||{};
    const blockers=report.completion_blockers||{};
    const balance=report.balance_check||{};
    const currency=report.session?.currency_code||activeReconciliationSession?.currency_code||"TWD";
    const balanceLabel=value=>value===true?"相符":value===false?"不相符":"未提供";
    const balanceSummary=blockers.balance_mismatch
      ?"有差異"
      :(balance.opening_matches===true&&balance.closing_matches===true?"期初、期末皆相符":"有餘額未提供比對");
    const summary=document.createElement("div");
    summary.className="reconciliation-report-summary-grid";
    const metric=(label,value,detail,state)=>{
      const card=document.createElement("div");
      card.className="reconciliation-report-summary-card"+(state?" reconciliation-report-summary-"+state:"");
      card.append(
        makeText("span","tiny muted",label),
        makeText("strong",null,String(value)),
        makeText("small","reconciliation-report-summary-detail",detail)
      );
      summary.append(card);
    };
    host.append(
      makeText("h4","reconciliation-report-heading","結案檢查"),
      makeText("p",report.ready_to_complete?"reconciliation-report-ready":"reconciliation-report-blocked",
        report.ready_to_complete?"所有必要檢查均已通過，可以完成對帳。":"尚有項目未完成，請依照下方步驟處理。")
    );
    metric(
      "銀行端未核對",
      bank.unresolved_rows||0,
      "總計 "+(bank.statement_rows||0)+" 筆 · 已配對 "+(bank.matched_rows||0)+" · 已排除 "+(bank.excluded_rows||0),
      (bank.unresolved_rows||0)>0?"blocked":"ready"
    );
    metric(
      "帳務端未說明",
      ledger.unmatched_transactions||0,
      "筆正式交易尚未連結或說明",
      (ledger.unmatched_transactions||0)>0?"blocked":"ready"
    );
    metric(
      "差異待結案",
      issues.open_count||0,
      "待處理 "+(issues.open_count||0)+" 筆 · 已結案 "+(issues.resolved_count||0)+" 筆",
      (issues.open_count||0)>0?"blocked":"ready"
    );
    metric(
      "餘額核對",
      balanceSummary,
      "期初 "+balanceLabel(balance.opening_matches)+" · 期末 "+balanceLabel(balance.closing_matches),
      blockers.balance_mismatch?"blocked":"ready"
    );
    host.append(summary);

    const nextSteps=[];
    if(Number(blockers.unresolved_bank_rows||0)>0){
      const detail="銀行端還有 "+blockers.unresolved_bank_rows+" 筆明細未完成。請逐筆檢查已配對金額與剩餘金額，補足配對；若確認不應納入，請先核實資料再依實際原因處理。";
      nextSteps.push({
        title:"回到銀行明細逐筆檢查剩餘金額",
        detail,
        action:reconciliationReportJump("前往銀行明細","reconciliation-rows"),
        target:"bank"
      });
    }
    if(Number(blockers.unmatched_ledger_transactions||0)>0){
      nextSteps.push({
        title:"帳務端尚有 "+blockers.unmatched_ledger_transactions+" 筆正式交易未說明",
        detail:"請到「帳務端：尚未配對交易」逐筆確認是否為跨日入帳、尚未匯入或其他合理原因，記錄差異並填寫處理說明；不會自動新增或修改交易。",
        action:reconciliationReportJump("前往帳務端清單","reconciliation-ledger-only-list"),
        target:"ledger"
      });
    }
    if(Number(blockers.open_issues||0)>0){
      nextSteps.push({
        title:"差異紀錄尚有 "+blockers.open_issues+" 筆未結案",
        detail:"請到「差異分類與處理歷史」逐筆查看原因，填寫實際處理說明後再結案，保留完整稽核紀錄。",
        action:reconciliationReportJump("前往差異紀錄","reconciliation-issues-list"),
        target:"issues"
      });
    }
    if(blockers.balance_mismatch){
      const differences=[];
      if(balance.opening_matches===false)differences.push("期初差額 "+money(balance.opening_difference,currency));
      if(balance.closing_matches===false)differences.push("期末差額 "+money(balance.closing_difference,currency));
      nextSteps.push({
        title:"期初／期末餘額尚有差異",
        detail:(differences.length?differences.join(" · ")+"。":"餘額核對未相符。")+"請比對原始對帳單與帳務端餘額，確認期間、方向及金額；對帳單未提供的餘額不會被自行推測。",
        action:reconciliationReportJump("前往餘額核對","reconciliation-balance-check"),
        target:"balance"
      });
    }

    if(nextSteps.length){
      const list=document.createElement("div");
      list.className="reconciliation-report-next-steps";
      list.append(makeText("h4",null,"下一步處理"));
      for(const item of nextSteps){
        const card=document.createElement("article");
        card.className="reconciliation-report-step";
        const copy=document.createElement("div");
        copy.className="reconciliation-report-step-copy";
        copy.append(
          makeText("strong",null,item.title),
          makeText("p","tiny muted",item.detail)
        );
        card.append(copy,item.action);
        list.append(card);
      }
      host.append(list);
    }else if(report.ready_to_complete){
      const ready=document.createElement("div");
      ready.className="reconciliation-report-ready-note";
      ready.append(
        makeText("p","tiny muted","銀行明細、帳務端差異、差異紀錄及已提供的餘額條件均已通過。已排除明細仍獨立列示，不會當成已配對。"),
        reconciliationReportJump("回到完成對帳","reconciliation-session-actions")
      );
      host.append(ready);
    }else{
      host.append(makeText("p","tiny muted","目前沒有可列出的阻擋項目；請重新整理驗收報告確認最新狀態。"));
    }

    host.append(makeText("p","tiny muted reconciliation-report-readonly","本報告為唯讀；完成操作時，伺服器仍會在資料庫交易中重新檢查所有條件。"));
  }

  let activeReconciliationIssues=[];
  let activeReconciliationReport=null;

  async function loadReconciliationAdvanced(sessionId){
    const base="/reconciliations/sessions/"+sessionId;
    const get=path=>api(path+(path.includes("?")?"&":"?")+"family_id="+selectedFamilyId).then(data=>({data})).catch(error=>({error}));
    const [ledger,balance,issues,report]=await Promise.all([
      get(base+"/ledger-only?limit=500"),
      get(base+"/balance-check"),
      get(base+"/issues?limit=200"),
      get(base+"/final-report")
    ]);
    renderReconciliationIssues(issues);
    renderLedgerOnlyPanel(ledger);
    renderBalanceCheck(balance);
    renderFinalReport(report);
    renderSessionActions(activeReconciliationSession,report.data);
  }

  async function createLedgerOnlyIssue(transaction){
    if(!activeReconciliationSession)return;
    const choice=window.prompt("請選擇差異分類：1＝帳務獨有（建議）；2＝已說明","1");
    const category=choice==="1"?"ledger_only":choice==="2"?"explained":null;
    if(!category)return;
    const reason=window.prompt("請說明這筆帳務交易為何尚未出現在銀行明細：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/issues?family_id="+selectedFamilyId,{
        method:"POST",
        body:JSON.stringify({transaction_id:transaction.id,category,reason:reason.trim()})
      });
      reconciliationNotice("帳務端差異已記錄；原正式交易沒有被修改。");
      await loadReconciliationAdvanced(activeReconciliationSession.id);
    }catch(error){reconciliationNotice("建立帳務端差異失敗："+error.message,"error");}
  }

  async function createBankRowIssue(row){
    if(!activeReconciliationSession)return;
    const choice=window.prompt("請選擇銀行端差異分類：1＝銀行獨有；2＝待確認；3＝已說明；4＝金額不一致；5＝日期不一致","1");
    const categories={"1":"bank_only","2":"pending","3":"explained","4":"amount_mismatch","5":"date_mismatch"};
    const category=categories[choice];
    if(!category)return;
    let transactionId=null;
    if(category==="amount_mismatch"||category==="date_mismatch"){
      const candidates=[];
      for(const item of [...(row.matches||[]),...(reconciliationSuggestions.get(row.id)||[])]){
        const id=Number(item.transaction_id);
        if(id&&!candidates.some(candidate=>candidate.id===id))candidates.push({id,description:item.description||("正式交易 #"+id)});
      }
      if(!candidates.length){reconciliationNotice("金額／日期差異需要同時連結銀行明細與正式交易，請先配對或取得候選交易。","error");return;}
      const list=candidates.map((item,index)=>(index+1)+"＝"+item.description+" (#"+item.id+")").join("\n");
      const selected=Number(window.prompt("選擇關聯的正式交易：\n"+list,"1"));
      if(!Number.isInteger(selected)||selected<1||selected>candidates.length)return;
      transactionId=candidates[selected-1].id;
    }
    const reason=window.prompt("請輸入差異原因：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/issues?family_id="+selectedFamilyId,{
        method:"POST",
        body:JSON.stringify({bank_import_row_id:row.id,transaction_id:transactionId,category,reason:reason.trim()})
      });
      reconciliationNotice("銀行端差異已記錄；原始銀行資料沒有被修改。");
      await loadReconciliationAdvanced(activeReconciliationSession.id);
    }catch(error){reconciliationNotice("建立銀行端差異失敗："+error.message,"error");}
  }

  async function resolveReconciliationIssue(item){
    const note=window.prompt("請輸入處理說明（必填）：",item.resolution_note||"");
    if(!note||!note.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/issues/"+item.id+"/resolve?family_id="+selectedFamilyId,{
        method:"POST",
        body:JSON.stringify({resolution_note:note.trim()})
      });
      reconciliationNotice("差異已結案，處理說明與稽核紀錄已保留。");
      await loadReconciliationAdvanced(activeReconciliationSession.id);
    }catch(error){reconciliationNotice("結案差異失敗："+error.message,"error");}
  }

  async function loadReconciliationDetail(sessionId){
    clearReconciliationNotice();
    try{
      const result=await api("/reconciliations/sessions/"+sessionId+"?family_id="+selectedFamilyId+"&limit=500");
      activeReconciliationSession=result.session;
      activeReconciliationRows=result.rows||[];
      reconciliationSuggestions=new Map();
      if(activeReconciliationSession.status==="in_progress"){
        try{
          const suggestions=await api("/reconciliations/sessions/"+sessionId+"/suggestions?family_id="+selectedFamilyId,{method:"POST"});
          for(const item of suggestions.suggestions||[])reconciliationSuggestions.set(item.bank_import_row.id,item.candidates||[]);
        }catch(error){
          reconciliationNotice("明細已載入，但目前帳號沒有產生配對建議的權限："+error.message,"error");
        }
      }
      el("reconciliation-detail-panel").classList.remove("hidden");
      el("reconciliation-detail-title").textContent="對帳工作階段 #"+activeReconciliationSession.id;
      el("reconciliation-detail-subtitle").textContent="帳戶 #"+activeReconciliationSession.account_id+" · "+dateLabel(activeReconciliationSession.period_start)+" 至 "+dateLabel(activeReconciliationSession.period_end)+" · "+activeReconciliationSession.currency_code;
      renderKpis(activeReconciliationSession,activeReconciliationRows);
      renderCreditCardSummary(result.credit_card_summary);
      renderReconciliationRows(activeReconciliationRows);
      await loadReconciliationAdvanced(sessionId);
      el("reconciliation-detail-panel").scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){
      reconciliationNotice("無法載入對帳明細："+error.message,"error");
    }
  }
  async function createReconciliationMatch(row,transactionId,amount){
    if(!activeReconciliationSession)return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/matches?family_id="+selectedFamilyId,{
        method:"POST",
        body:JSON.stringify({bank_import_row_id:row.id,transaction_id:transactionId,allocated_amount:String(amount)})
      });
      reconciliationNotice("配對已建立；正式交易與銀行原始明細均未被修改。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("配對失敗："+error.message,"error");}
  }
  async function searchTransactionsForRow(row,host){
    const session=activeReconciliationSession;
    if(!session)return;
    host.querySelectorAll("select,button.reconciliation-search-submit").forEach(node=>node.remove());
    const start=encodeURIComponent(dateShift(session.period_start,-7)+"T00:00:00+08:00");
    const end=encodeURIComponent(dateShift(session.period_end,7)+"T23:59:59+08:00");
    try{
      const result=await api("/transactions?family_id="+selectedFamilyId+"&account_id="+session.account_id+"&transaction_type="+row.transaction_type+"&start_date="+start+"&end_date="+end+"&limit=200");
      const matchedIds=new Set((row.matches||[]).map(item=>item.transaction_id));
      const candidates=(result.transactions||[]).filter(item=>
        item.currency_code===row.currency_code&&Number(item.amount)>0&&
        Number(item.amount)<=Number(row.remaining_amount)&&!matchedIds.has(item.id)
      );
      const select=document.createElement("select");
      select.className="reconciliation-manual-select";
      select.add(new Option(candidates.length?"選擇要配對的正式交易":"沒有符合條件的正式交易",""));
      for(const item of candidates){
        select.add(new Option("#"+item.id+" · "+dateLabel(item.transaction_date)+" · "+money(item.amount,item.currency_code)+" · "+item.description,String(item.id)));
      }
      const submit=makeButton("確認手動配對","primary small",()=>{
        const chosen=candidates.find(item=>String(item.id)===select.value);
        if(chosen)createReconciliationMatch(row,chosen.id,chosen.amount);
      });
      submit.classList.add("reconciliation-search-submit");
      submit.disabled=!candidates.length;
      host.append(select,submit);
      if(!candidates.length)host.append(makeText("p","tiny muted","查詢期間內沒有符合帳戶、幣別、方向及剩餘金額的交易。"));
    }catch(error){reconciliationNotice("搜尋帳務失敗："+error.message,"error");}
  }
  async function voidReconciliationMatch(matchId){
    const reason=window.prompt("請輸入解除配對原因：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/matches/"+matchId+"/void?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
      reconciliationNotice("配對已解除，原配對紀錄及原因已保留。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("解除配對失敗："+error.message,"error");}
  }
  async function excludeReconciliationRow(rowId){
    const reason=window.prompt("請輸入排除此銀行明細的原因：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/exclude?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({bank_import_row_id:rowId,reason:reason.trim()})});
      reconciliationNotice("明細已排除，原始銀行資料仍完整保留。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("排除明細失敗："+error.message,"error");}
  }
  async function voidReconciliationExclusion(exclusionId){
    const reason=window.prompt("請輸入解除排除原因：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/exclusions/"+exclusionId+"/void?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
      reconciliationNotice("已解除排除，該筆明細可以重新配對。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("解除排除失敗："+error.message,"error");}
  }
  async function completeReconciliationSession(){
    if(!activeReconciliationSession)return;
    if(!window.confirm("確認完成此對帳工作階段？所有銀行明細都必須已核對或有理由排除。"))return;
    const reason=window.prompt("請輸入完成對帳的確認說明：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/complete?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
      reconciliationNotice("對帳已完成，完成紀錄已寫入稽核歷程。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("無法完成對帳："+error.message,"error");}
  }
  async function reopenReconciliationSession(){
    if(!activeReconciliationSession)return;
    if(!window.confirm("重新開啟後，必須再次核對並完成此工作階段。"))return;
    const reason=window.prompt("請輸入重新開啟原因：");
    if(!reason||!reason.trim())return;
    try{
      await api("/reconciliations/sessions/"+activeReconciliationSession.id+"/reopen?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
      reconciliationNotice("對帳已重新開啟，歷史完成紀錄仍會保留。");
      await loadReconciliationDetail(activeReconciliationSession.id);
      await loadReconciliationSessions();
    }catch(error){reconciliationNotice("重新開啟失敗："+error.message,"error");}
  }
  async function createReconciliationSession(event){
    event.preventDefault();
    const button=el("reconciliation-session-submit");
    button.disabled=true;
    clearReconciliationNotice();
    try{
      const payload={
        account_id:Number(el("reconciliation-account").value),
        source_batch_id:Number(el("reconciliation-batch").value),
        period_start:el("reconciliation-period-start").value,
        period_end:el("reconciliation-period-end").value
      };
      const openingBalance=el("reconciliation-opening-balance").value.trim();
      const closingBalance=el("reconciliation-closing-balance").value.trim();
      if(openingBalance)payload.opening_balance=openingBalance;
      if(closingBalance)payload.closing_balance=closingBalance;
      if(!payload.account_id||!payload.source_batch_id)throw new Error("請選擇帳戶及已確認的匯入批次。");
      if(payload.period_end<payload.period_start)throw new Error("對帳結束日期不可早於開始日期。");
      const result=await api("/reconciliations/sessions?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
      reconciliationNotice("對帳工作階段已建立；尚未改動任何正式交易。");
      await loadReconciliationSessions();
      await loadReconciliationDetail(result.session.id);
    }catch(error){reconciliationNotice("建立對帳失敗："+error.message,"error");}
    finally{button.disabled=false;}
  }
  async function loadBankReconciliationWorkspace(){
    if(!selectedFamilyId)return;
    clearReconciliationNotice();
    try{
      await loadReconciliationSetup();
      await loadReconciliationSessions();
      if(activeReconciliationSession&&activeReconciliationSession.family_id!==selectedFamilyId){
        activeReconciliationSession=null;
        el("reconciliation-detail-panel").classList.add("hidden");
      }
    }catch(error){reconciliationNotice("載入銀行對帳工作區失敗："+error.message,"error");}
  }
  function openBankReconciliation(){
    if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再使用銀行對帳工作區。","error");return;}
    el("bank-reconciliation-view").classList.remove("hidden");
    el("bank-reconciliation-view").scrollIntoView({behavior:"smooth",block:"start"});
    loadBankReconciliationWorkspace();
  }

  el("open-bank-reconciliation").addEventListener("click",openBankReconciliation);
  el("close-bank-reconciliation").addEventListener("click",()=>el("bank-reconciliation-view").classList.add("hidden"));
  el("refresh-bank-reconciliation").addEventListener("click",loadBankReconciliationWorkspace);
  el("reconciliation-account").addEventListener("change",fillBatchOptions);
  el("reconciliation-session-form").addEventListener("submit",createReconciliationSession);
  el("reconciliation-refresh-suggestions").addEventListener("click",()=>activeReconciliationSession&&loadReconciliationDetail(activeReconciliationSession.id));
  el("reconciliation-close-detail").addEventListener("click",()=>el("reconciliation-detail-panel").classList.add("hidden"));
  window.loadBankReconciliationWorkspace=loadBankReconciliationWorkspace;
})();
