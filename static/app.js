const API = "";
const TOKEN_KEY = "family_finance_access_token";
const INVITE_TOKEN_KEY = "family_finance_pending_invite";
const RECEIPT_CAPTURE_RETURN_KEY = "family_finance_receipt_capture_return";
let mode = "login";
let googleButtonResizeObserver = null;
let currentUser = null;
let selectedFamilyId = null;
let currentFamilyPermissionCodes = new Set();
let homeFinanceSummaryRequestId = 0;
let activeMoreCategory = null;
let accounts = [];
let accountBalances = new Map();
let editingAccountId = null;
let openingBalanceAccount = null;
let appLoadGeneration = 0;
const $ = (id) => document.getElementById(id);
let accessTokenMemory = null;
function token(){
  if(accessTokenMemory)return accessTokenMemory;
  try{return sessionStorage.getItem(TOKEN_KEY);}catch{return null;}
}
function storeToken(value){
  if(typeof value!=="string"||!value.trim())throw new Error("登入服務沒有提供有效的工作階段 Token。");
  accessTokenMemory=value;
  try{sessionStorage.setItem(TOKEN_KEY,value);}catch{}
}
function clearToken(){
  accessTokenMemory=null;
  try{sessionStorage.removeItem(TOKEN_KEY);}catch{}
}
function notice(target, message, type="success"){const el=$(target);el.textContent=message;el.className="notice show "+type;}
function clearNotice(target){const el=$(target);el.textContent="";el.className="notice";}
function requestFamiliesViaXhr(path, options, headers){
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    request.open(options.method||"GET",API+path,true);
    request.timeout=12000;
    Object.entries(headers).forEach(([name,value])=>request.setRequestHeader(name,String(value)));
    request.onload=()=>{
      let data={};
      try{
        data=request.responseText?JSON.parse(request.responseText):{};
      }catch(parseError){
        recordLoginTrace("families-json-read-error;type="+(parseError?.name||"unknown"));
        reject(parseError);
        return;
      }
      const response={ok:request.status>=200&&request.status<300,status:request.status};
      recordLoginTrace("families-xhr-complete;status="+response.status);
      const count=Array.isArray(data?.families)?data.families.length:-1;
      recordLoginTrace("families-json-read-ok;count="+count+";total="+Number(data?.total||0));
      resolve({response,data});
    };
    request.onerror=()=>{
      recordLoginTrace("families-xhr-network-error");
      reject(new Error("家庭清單連線失敗，請確認網路後重新整理。"));
    };
    request.ontimeout=()=>{
      recordLoginTrace("families-xhr-timeout");
      reject(new Error("家庭清單讀取逾時，請重新整理家庭資料再試。"));
    };
    request.send(options.body??null);
  });
}
async function api(path, options={}){
  const requestToken=token();
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  if(requestToken)headers.Authorization="Bearer "+requestToken;
  const traceFamiliesRequest=path==="/families/mine";
  let response;
  let data={};
  if(traceFamiliesRequest){
    recordLoginTrace("families-xhr-dispatch");
    const result=await requestFamiliesViaXhr(path,options,headers);
    response=result.response;
    data=result.data;
  }else{
    response=await fetch(API+path,{...options,headers});
    try{data=await response.json();}catch{}
  }
  if(!response.ok){
    if(response.status===401&&path==="/auth/me"&&requestToken&&token()===requestToken){clearToken();showAuth();}
    const error=new Error(data.detail||"目前無法完成操作，請稍後再試。");
    error.status=response.status;
    throw error;
  }
  if(traceFamiliesRequest)recordLoginTrace("families-api-returning");
  return data;
}
window.FamilyFinanceBridge={api,getSelectedFamilyId:()=>selectedFamilyId,hasPermission:code=>currentFamilyPermissionCodes.has(code),isMonthlyBudgetsEnabled:()=>monthlyBudgetsFeatureEnabled};
window.__familyFinanceLoginTrace=[];
window.__familyFinanceLoginState={familyCount:0,familyCards:0,selectedFamily:false,stage:"app.js-ready",sessionTokenPresent:false,loadGeneration:0,activeLoads:[]};
function recordLoginTrace(stage){
  const trace=window.__familyFinanceLoginTrace;
  if(!Array.isArray(trace))return;
  const label=String(stage);
  trace.push(label);
  if(trace.length>10)trace.splice(0,trace.length-10);
  const state=window.__familyFinanceLoginState||(window.__familyFinanceLoginState={familyCount:0,familyCards:0,selectedFamily:false});
  state.stage=label.slice(0,80);
  state.selectedFamily=Boolean(selectedFamilyId);
  const report=window.__familyFinanceReportLoginDiagnostic;
  if(typeof report==="function"){try{report(state.stage);}catch{}}
}
function setMode(next){mode=next;$("login-tab").classList.toggle("active",mode==="login");$("register-tab").classList.toggle("active",mode==="register");$("name-wrap").classList.toggle("hidden",mode!=="register");$("form-title").textContent=mode==="login"?"歡迎回來":"建立家庭帳號";$("form-desc").textContent=mode==="login"?"使用 Email 與密碼登入家庭記帳系統。":"建立帳號後即可建立家庭或加入家人邀請。";$("submit-auth").textContent=mode==="login"?"登入":"建立帳號";$("password").autocomplete=mode==="login"?"current-password":"new-password";clearNotice("notice");}
function showAuth(){currentUser=null;$("auth-view").classList.remove("hidden");$("app-view").classList.add("hidden");}
function showApp(){
  const authView=$("auth-view");
  const appView=$("app-view");
  const activeElement=document.activeElement;
  const focusInsideAuth=Boolean(authView&&activeElement&&authView.contains(activeElement));
  // Google Identity renders its sign-in control inside a cross-origin iframe.
  // After Google redirects control back to this page, some browsers keep
  // document focus on that iframe even after its parent view is hidden.
  // Release that stale focus and transfer keyboard focus to the workspace.
  if(focusInsideAuth&&typeof activeElement.blur==="function"){
    try{activeElement.blur();}catch{}
  }
  authView.classList.add("hidden");
  appView.classList.remove("hidden");
  if(focusInsideAuth){
    appView.setAttribute("tabindex","-1");
    try{appView.focus({preventScroll:true});}
    catch{try{appView.focus();}catch{}}
    recordLoginTrace("google-iframe-focus-released");
  }
}
function clearReceiptCaptureReturn(){try{sessionStorage.removeItem(RECEIPT_CAPTURE_RETURN_KEY);}catch{}}
function readReceiptCaptureReturn(){
  try{
    const raw=sessionStorage.getItem(RECEIPT_CAPTURE_RETURN_KEY);
    if(!raw)return null;
    const state=JSON.parse(raw);
    const age=Date.now()-Number(state.startedAt);
    if(state.version!==1||state.view!=="transactions"||state.familyId===null||state.familyId===undefined||!Number.isFinite(age)||age<0||age>10*60*1000){
      clearReceiptCaptureReturn();
      return null;
    }
    return state;
  }catch{
    clearReceiptCaptureReturn();
    return null;
  }
}
window.prepareReceiptCaptureReturn=()=>{
  if(!$("transactions-view")||$("transactions-view").classList.contains("hidden")||!selectedFamilyId)return false;
  try{
    sessionStorage.setItem(RECEIPT_CAPTURE_RETURN_KEY,JSON.stringify({
      version:1,
      view:"transactions",
      familyId:selectedFamilyId,
      startedAt:Date.now()
    }));
    return true;
  }catch{return false;}
};
window.clearReceiptCaptureReturn=clearReceiptCaptureReturn;
async function loadApp(authenticatedToken=null,preloadedFamilies=null){
  const loadGeneration=++appLoadGeneration;
  const isFreshGoogleLogin=Boolean(authenticatedToken);
  if(authenticatedToken){
    try{storeToken(authenticatedToken);}
    catch(error){
      recordLoginTrace("token-store-failed");
      showAuth();
      notice("notice","Google 已驗證，但無法保存登入工作階段："+error.message,"error");
      return;
    }
  }
  const requestToken=authenticatedToken||token();
  const loginState=window.__familyFinanceLoginState||(window.__familyFinanceLoginState={familyCount:0,familyCards:0,selectedFamily:false,activeLoads:[]});
  loginState.sessionTokenPresent=Boolean(requestToken);
  loginState.loadGeneration=loadGeneration;
  if(!Array.isArray(loginState.activeLoads))loginState.activeLoads=[];
  loginState.activeLoads.push({id:loadGeneration,source:isFreshGoogleLogin?"google":"stored-session",preloadedFamilies:Boolean(preloadedFamilies)});
  recordLoginTrace("loadApp-start; token="+Boolean(requestToken));
  const pendingReceiptReturn=readReceiptCaptureReturn();
  if(pendingReceiptReturn)selectedFamilyId=pendingReceiptReturn.familyId;
  try{
    if(!requestToken)throw new Error("瀏覽器沒有可用的登入工作階段。");
    notice("notice-app","Google 驗證已完成，正在確認登入工作階段…","success");
    if(isFreshGoogleLogin){
      // /auth/google has already validated this exact identity and returns
      // the active family list together with the session token. The client
      // can build the workspace without another post-login network request.
      currentUser=null;
      recordLoginTrace("auth-me-skipped; fresh-google-token");
    }else{
      currentUser=await api("/auth/me");
      recordLoginTrace("auth-me-success");
    }
    // A concurrent load for the same signed-in session must not cancel
    // this successful authentication before family data is requested.
    if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken){
      recordLoginTrace("loadApp-superseded");
      showApp();
      notice("notice-app","登入工作階段剛剛有更新，請再按一次重新整理家庭資料。","error");
      return;
    }
    // /auth/me accepted this exact token; restore it if another request cleared storage.
    if(!token()&&requestToken)storeToken(requestToken);
    if(token()!==requestToken)throw new Error("登入工作階段已被另一個登入程序更新，請重新選擇帳戶。");
    const greeting=$("user-greeting");
    if(greeting){
      const displayName=currentUser?.display_name||currentUser?.email||(isFreshGoogleLogin?"Google 使用者":"使用者");
      greeting.textContent=currentUser?.email&&currentUser.email!==displayName?displayName+"（"+currentUser.email+"）":displayName;
    }
    // Authentication is complete. Show the workspace before waiting for
    // family and permission requests so the login screen never feels frozen.
    showApp();
    clearNotice("notice");
    notice("notice-app","登入成功，正在準備家庭工作區…","success");
    recordLoginTrace(preloadedFamilies?"families-bootstrap-start":"families-request-start");
    notice("notice-app",preloadedFamilies?"帳戶驗證完成，正在準備家庭清單…":"帳戶驗證完成，正在讀取家庭清單…","success");
    await loadFamilies(preloadedFamilies);
    recordLoginTrace("families-loaded");
    if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken)return;
    clearNotice("notice-app");
    recordLoginTrace("pending-invite-check");
    await handlePendingFamilyInvitation();
    recordLoginTrace("pending-invite-done");
    recordLoginTrace("receipt-return-check;present="+Boolean(pendingReceiptReturn)+";family-match="+Boolean(pendingReceiptReturn&&selectedFamilyId===pendingReceiptReturn.familyId));
    if(pendingReceiptReturn){
      if(selectedFamilyId===pendingReceiptReturn.familyId){
        recordLoginTrace("receipt-return-transactions-start");
        activeTransactionDiagnosticSource="receipt-return";
        try{
          await showTransactions();
        }finally{
          activeTransactionDiagnosticSource="";
        }
        recordLoginTrace("receipt-return-transactions-done");
        if(!window.__familyReceiptPhotoReturned){
          const status=$("local-receipt-status");
          if(status)status.textContent="已返回發票拍照畫面。若照片沒有自動帶回，請重新拍照或選擇手機照片；辨識仍只在本機進行。";
        }
      }else{
        recordLoginTrace("receipt-return-family-mismatch");
      }
      clearReceiptCaptureReturn();
      recordLoginTrace("receipt-return-state-cleared");
    }
    recordLoginTrace("loadApp-complete");
  }catch(error){
    clearReceiptCaptureReturn();
    recordLoginTrace("loadApp-error: "+String(error?.message||error).slice(0,140));
    if(!isFreshGoogleLogin && loadGeneration!==appLoadGeneration && token()!==requestToken)return;
    if(token()===requestToken&&requestToken){
      showApp();
      notice("notice-app","已通過 Google 驗證，但載入家庭資料時發生問題："+error.message,"error");
    }else{
      showAuth();
      notice("notice","Google 已驗證，但登入工作階段未能完成接續。請重新選擇帳戶；錯誤："+error.message,"error");
    }
  }finally{
    const state=window.__familyFinanceLoginState;
    if(state&&Array.isArray(state.activeLoads)){
      state.activeLoads=state.activeLoads.filter(item=>item.id!==loadGeneration);
    }
    recordLoginTrace("loadApp-finally; generation="+loadGeneration);
  }
}
function updateWorkspaceFamilyLabel(families){
  const current=(families||[]).find(family=>family.family_id===selectedFamilyId);
  const label=$("workspace-family-name");
  if(label)label.textContent=current?"目前家庭："+current.family_name:"尚未選擇家庭";
}

async function loadFamilies(preloadedResult=null){
  const result=preloadedResult&&Array.isArray(preloadedResult.families)?preloadedResult:await api("/families/mine");
  const families=result.families||[];
  const diagnosticState=window.__familyFinanceLoginState||(window.__familyFinanceLoginState={familyCount:0,familyCards:0,selectedFamily:false});
  diagnosticState.familyCount=families.length;
  recordLoginTrace("families-response;total="+Number(result.total||0)+";count="+families.length);
  $("family-count").textContent=result.total+" 個家庭";
  $("create-family-details").open=families.length===0;
  const list=$("family-list");
  list.replaceChildren();
  $("empty-family").classList.toggle("hidden",result.total!==0);
  if(!families.some(family=>family.family_id===selectedFamilyId)){
    selectedFamilyId=families[0]?.family_id??null;
  }
  diagnosticState.selectedFamily=Boolean(selectedFamilyId);
  recordLoginTrace("families-selection;selected="+(selectedFamilyId?"yes":"no"));
  updateWorkspaceFamilyLabel(families);
  for(const family of families){
    const card=document.createElement("button");
    card.type="button";
    card.className="family-card"+(selectedFamilyId===family.family_id?" selected":"");
    card.setAttribute("aria-pressed",String(selectedFamilyId===family.family_id));
    const title=document.createElement("strong");
    title.textContent=family.family_name;
    const meta=document.createElement("span");
    meta.textContent=family.currency+" · 家庭成員";
    card.append(title,meta);
    card.addEventListener("click",async()=>{
      if (selectedFamilyId !== family.family_id && financialOperationInFlight()) {
        notice("notice-app", "帳務資料正在儲存，完成前不能切換家庭。", "error");
        return;
      }
      if (selectedFamilyId !== family.family_id) {
        const hasTransactionDraft=transactionFormHasUnsavedChanges();
        const hasFinancialDraft=financialFormDraftIsOpen();
        if ((hasTransactionDraft||hasFinancialDraft) &&
            !window.confirm("目前有尚未儲存的收支或帳務表單。切換家庭會清除這些內容，確定要切換嗎？")) {
          return;
        }
        // Never carry an open draft or edit target into another family's scope.
        if (!$("transaction-form-panel").classList.contains("hidden")) {
          resetTransactionForm();
        }
        if(hasFinancialDraft)resetFinancialDraftsForFamilySwitch();
      }
      selectedFamilyId=family.family_id;
      updateWorkspaceFamilyLabel(families);
      for(const node of list.children){
        node.classList.remove("selected");
        node.setAttribute("aria-pressed","false");
      }
      card.classList.add("selected");
      card.setAttribute("aria-pressed","true");
      notice("notice-app","已切換至「"+family.family_name+"」。","success");
      // A family switch is an explicit navigation action; recheck permissions
      // so role changes made during this session are reflected immediately.
      await refreshFamilyNavigationPermissions();
      if(!$("accounts-view").classList.contains("hidden")){await loadAccounts();}
      if(!$("transactions-view").classList.contains("hidden")){await showTransactions();}
      if(!$("transfers-view").classList.contains("hidden")){await showTransfers();}
      if(!$("credit-card-payments-view").classList.contains("hidden")){await showCreditCardPayments();}
      if(!$("bills-view").classList.contains("hidden")){await showBills();}
      if(!$("bill-payments-view").classList.contains("hidden")){$("bill-payments-view").classList.add("hidden");activeBillForPayments=null;}
      if(!$("recurring-bills-view").classList.contains("hidden")){await showRecurringBills();}
      if(!$("reports-view").classList.contains("hidden")){await loadFinancialReports();}
      if(!$("family-members-view").classList.contains("hidden")){await loadFamilyMembers();await loadFamilyInvitations();}
      if(!$("family-roles-view").classList.contains("hidden")){await loadFamilyRoles();}
      if(!$("audit-logs-view").classList.contains("hidden")){await loadAuditLogs();}
      if(!$("bank-reconciliation-view").classList.contains("hidden")&&window.loadBankReconciliationWorkspace){await window.loadBankReconciliationWorkspace();}
    });
    list.append(card);
  }
  diagnosticState.familyCards=list.children.length;
  recordLoginTrace("families-rendered;cards="+list.children.length);
  const selectedFamily=families.find(family=>family.family_id===selectedFamilyId);
  await refreshFamilyNavigationPermissions(
    Array.isArray(selectedFamily?.permission_codes)?selectedFamily.permission_codes:null
  );
}
function accountTypeLabel(type){return({bank:"銀行帳戶",time_deposit:"定期存款",cash:"現金",credit_card:"信用卡",e_wallet:"電子支付",other:"其他"})[type]||type;}
function money(value,currency){const amount=Number(value||0);try{return new Intl.NumberFormat("zh-TW",{style:"currency",currency:currency||"TWD",minimumFractionDigits:2,maximumFractionDigits:2}).format(amount);}catch{return amount.toFixed(2)+" "+(currency||"");}}
function toggleCreditFields(){const isCard=$("account-type").value==="credit_card";$("credit-fields").classList.toggle("hidden",!isCard);if(!isCard)$("credit-fields").open=false;}
function resetAccountForm({afterSave=false}={}) {
  if(financialFormSaveState.account&&!afterSave) {
    notice("account-notice","帳戶資料正在儲存，完成前無法清除表單。","error");
    return false;
  }
  editingAccountId=null;
  $("account-form").reset();
  $("account-form-title").textContent="新增帳戶";
  $("account-submit").textContent="新增帳戶";
  $("account-form-panel").classList.add("hidden");
  $("account-number-last4").value="";
  $("credit-fields").open=false;
  $("account-optional-fields").open=false;
  toggleCreditFields();
  return true;
}
function accountPayload(){const isCard=$("account-type").value==="credit_card";return{name:$("account-name").value.trim(),account_type:$("account-type").value,currency_code:$("account-currency").value.trim().toUpperCase(),institution_name:$("account-institution").value.trim()||null,account_number_last4:$("account-number-last4").value.trim()||null,credit_limit:isCard&&$("credit-limit").value?$("credit-limit").value:null,statement_day:isCard&&$("statement-day").value?Number($("statement-day").value):null,payment_due_day:isCard&&$("payment-due-day").value?Number($("payment-due-day").value):null,note:$("account-note").value.trim()||null};}
function startEditAccount(account) {
  if(financialOperationInFlight()) {
    notice("account-notice","另一筆帳務操作正在處理，請完成後再修改帳戶。","error");
    return;
  }
  editingAccountId=account.id;
  $("account-form-title").textContent="修改帳戶";
  $("account-submit").textContent="儲存修改";
  $("account-name").value=account.name;
  $("account-type").value=account.account_type;
  $("account-currency").value=account.currency_code;
  $("account-institution").value=account.institution_name||"";
  $("account-number-last4").value=account.account_number_last4||"";
  $("credit-limit").value=account.credit_limit??"";
  $("statement-day").value=account.statement_day??"";
  $("payment-due-day").value=account.payment_due_day??"";
  $("account-note").value=account.note||"";
  toggleCreditFields();
  $("account-optional-fields").open=Boolean(account.account_number_last4||String(account.note||"").trim());
  $("credit-fields").open=account.account_type==="credit_card"&&Boolean(account.credit_limit!==null&&account.credit_limit!==undefined||account.statement_day||account.payment_due_day);
  $("account-form-panel").classList.remove("hidden");
  $("account-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}
function renderAccounts(){const list=$("accounts-list");list.replaceChildren();$("accounts-count").textContent=accounts.length+" 個帳戶";if(!accounts.length){$("accounts-empty").classList.remove("hidden");return;}$("accounts-empty").classList.add("hidden");for(const account of accounts){const balance=accountBalances.get(account.id);const card=document.createElement("article");card.className="account-card";const top=document.createElement("div");top.className="account-card-top";const titleWrap=document.createElement("div");const title=document.createElement("h3");title.textContent=account.name;const meta=document.createElement("p");meta.className="muted";meta.textContent=accountTypeLabel(account.account_type)+" · "+account.currency_code+(account.institution_name?" · "+account.institution_name:"");titleWrap.append(title,meta);const amount=document.createElement("strong");amount.className="account-balance";amount.textContent=balance?money(balance.balance,account.currency_code):"餘額暫不可用";const amountLabel=document.createElement("span");amountLabel.className="tiny muted balance-label";amountLabel.textContent=account.account_type==="credit_card"?"目前欠款":"目前餘額";const amountWrap=document.createElement("div");amountWrap.className="balance-wrap";amountWrap.append(amountLabel,amount);top.append(titleWrap,amountWrap);card.append(top);if(account.account_number_last4){const last4=document.createElement("p");last4.className="account-detail";last4.textContent="帳號末四碼：•••• "+account.account_number_last4;card.append(last4);}if(account.account_type==="credit_card"&&(account.credit_limit!==null||account.statement_day||account.payment_due_day)){const extra=document.createElement("p");extra.className="account-detail";extra.textContent=["額度 "+(account.credit_limit?money(account.credit_limit,account.currency_code):"未設定"),account.statement_day?"結帳日 "+account.statement_day+" 日":"",account.payment_due_day?"繳款日 "+account.payment_due_day+" 日":""].filter(Boolean).join(" · ");card.append(extra);}const actions=document.createElement("div");actions.className="account-actions";const edit=document.createElement("button");edit.type="button";edit.className="secondary small";edit.textContent="修改";edit.addEventListener("click",()=>startEditAccount(account));const opening=document.createElement("button");opening.type="button";opening.className="secondary small";opening.textContent="設定期初餘額";opening.addEventListener("click",()=>openOpeningBalance(account));const voidButton=document.createElement("button");voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢";voidButton.addEventListener("click",()=>voidAccount(account,voidButton));actions.append(edit,opening,voidButton);card.append(actions);list.append(card);}}
async function loadAccounts() {
  if(!selectedFamilyId) {
    notice("notice-app","請先建立或選擇家庭，再管理帳戶。","error");
    return false;
  }
  clearNotice("account-notice");
  $("accounts-list").replaceChildren();
  $("accounts-loading").classList.remove("hidden");
  try {
    const [accountResult,balanceResult]=await Promise.all([
      api("/accounts?family_id="+selectedFamilyId),
      api("/accounts/balances?family_id="+selectedFamilyId).catch(error=>({__error:error}))
    ]);
    accounts=accountResult.accounts||[];
    accountBalances=new Map();
    if(balanceResult.__error) {
      notice("account-notice","帳戶清單已載入，但餘額讀取失敗："+balanceResult.__error.message,"error");
    } else {
      for(const item of balanceResult.balances||[])accountBalances.set(item.account_id,item);
    }
    renderAccounts();
    return !balanceResult.__error;
  } catch(error) {
    notice("account-notice","帳戶清單載入失敗："+error.message,"error");
    return false;
  } finally {
    $("accounts-loading").classList.add("hidden");
  }
}
function showAccounts(){if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理帳戶。","error");return;}$("accounts-view").classList.remove("hidden");$("accounts-view").scrollIntoView({behavior:"smooth",block:"start"});loadAccounts();}
$("open-accounts").addEventListener("click",showAccounts);
$("close-accounts").addEventListener("click",()=>{if(financialFormSaveState.account||financialFormSaveState.openingBalance){notice("account-notice","帳戶資料正在儲存，完成前無法收起此頁。","error");return;}$("accounts-view").classList.add("hidden");resetAccountForm();$("opening-form-panel").classList.add("hidden");});
$("account-type").addEventListener("change",toggleCreditFields);
$("add-account-button").addEventListener("click",()=>{if(financialOperationInFlight()){notice("account-notice","另一筆帳務操作正在處理，請完成後再新增帳戶。","error");return;}resetAccountForm();$("account-form-panel").classList.remove("hidden");$("account-form-panel").scrollIntoView({behavior:"smooth",block:"start"});});
$("account-cancel").addEventListener("click",resetAccountForm);
$("account-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(financialOperationInFlight()) {
    notice("account-notice","目前有一筆帳務操作正在儲存，請勿重複送出。","error");
    return;
  }
  financialFormSaveState.account=true;
  setFinancialFormSavingState("account-form","account-submit",true,editingAccountId?"修改儲存中…":"新增儲存中…",null,["close-accounts","add-account-button"]);
  clearNotice("account-notice");
  try {
    const payload=accountPayload();
    const isEditing=Boolean(editingAccountId);
    const successMessage=isEditing?"帳戶資料已更新。":"帳戶已新增。";
    if(isEditing) {
      await api("/accounts/"+editingAccountId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      await api("/accounts?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    resetAccountForm({afterSave:true});
    const refreshed=await loadAccounts();
    notice("account-notice",refreshed?successMessage:"資料已儲存，但帳戶清單或餘額更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("account-notice",error.message,"error");
  } finally {
    financialFormSaveState.account=false;
    setFinancialFormSavingState("account-form","account-submit",false,null,editingAccountId?"儲存修改":"新增帳戶",["close-accounts","add-account-button"]);
  }
});
async function voidAccount(account,button) {
  if(financialOperationInFlight()) {
    notice("account-notice","另一筆帳務操作正在處理，請完成後再作廢帳戶。","error");
    return;
  }
  if(!window.confirm("確定要作廢「"+account.name+"」？作廢後不會刪除歷史紀錄。"))return;
  financialFormSaveState.account=true;
  setFinancialActionButtonBusyState(button,true,"作廢中…");
  try {
    await api("/accounts/"+account.id+"?family_id="+selectedFamilyId,{method:"DELETE"});
    const refreshed=await loadAccounts();
    notice("account-notice",refreshed?"帳戶已作廢，歷史資料仍會保留。":"帳戶已作廢，但帳戶清單或餘額更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("account-notice",error.message,"error");
  } finally {
    financialFormSaveState.account=false;
    setFinancialActionButtonBusyState(button,false);
  }
}
function localDateString(){const now=new Date();return now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0");}
async function openOpeningBalance(account) {
  if(financialOperationInFlight()) {
    notice("account-notice","另一筆帳務操作正在處理，請完成後再設定期初餘額。","error");
    return;
  }
  openingBalanceAccount=account;
  $("opening-account-name").textContent=account.name;
  $("opening-amount-label").textContent=account.account_type==="credit_card"?"期初欠款金額":"期初餘額";
  $("opening-amount").value="";
  $("opening-date").value=localDateString();
  $("opening-form-panel").classList.remove("hidden");
  $("opening-status").textContent="正在確認是否已有有效期初餘額…";
  $("opening-form").classList.add("hidden");
  $("opening-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    const result=await api("/transactions?family_id="+selectedFamilyId+"&account_id="+account.id+"&transaction_type=opening_balance&include_voided=true&limit=200");
    const active=(result.transactions||[]).filter(item=>!item.is_voided);
    if(active.length) {
      $("opening-status").textContent="此帳戶已有有效期初餘額："+money(active[0].amount,account.currency_code)+"。依系統規則，每個帳戶只能有一筆有效期初餘額。";
    } else {
      $("opening-status").textContent=(result.transactions||[]).length?"先前期初餘額已作廢，可重新設定一筆有效期初餘額。":"尚未設定期初餘額。";
      $("opening-form").classList.remove("hidden");
    }
  } catch(error) {
    $("opening-status").textContent="無法確認期初餘額狀態："+error.message;
  }
}
$("opening-cancel").addEventListener("click",()=>{
  if(financialFormSaveState.openingBalance) {
    notice("account-notice","期初餘額正在儲存，完成前無法取消。","error");
    return;
  }
  $("opening-form-panel").classList.add("hidden");
  openingBalanceAccount=null;
});
$("opening-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(!openingBalanceAccount)return;
  if(financialOperationInFlight()) {
    $("opening-status").textContent="目前有一筆帳務操作正在儲存，請勿重複送出。";
    return;
  }
  financialFormSaveState.openingBalance=true;
  setFinancialFormSavingState("opening-form","opening-submit",true,"正在設定…",null,["close-accounts","add-account-button"]);
  try {
    const amount=$("opening-amount").value;
    if(!(Number(amount)>0))throw new Error("金額必須大於 0。");
    await api("/transactions?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify({
      account_id:openingBalanceAccount.id,
      transaction_type:"opening_balance",
      amount:amount,
      currency_code:openingBalanceAccount.currency_code,
      transaction_date:$("opening-date").value+"T00:00:00+08:00",
      description:"期初餘額"
    })});
    $("opening-form-panel").classList.add("hidden");
    openingBalanceAccount=null;
    const refreshed=await loadAccounts();
    notice("account-notice",refreshed?"期初餘額已設定。":"期初餘額已設定，但帳戶清單或餘額更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    $("opening-status").textContent=error.message;
  } finally {
    financialFormSaveState.openingBalance=false;
    setFinancialFormSavingState("opening-form","opening-submit",false,null,"確認設定",["close-accounts","add-account-button"]);
  }
});
$("login-tab").addEventListener("click",()=>setMode("login"));$("register-tab").addEventListener("click",()=>setMode("register"));
$("auth-form").addEventListener("submit",async(event)=>{event.preventDefault();clearNotice("notice");const button=$("submit-auth");button.disabled=true;try{const payload={email:$("email").value.trim(),password:$("password").value};let result;if(mode==="login"){result=await api("/auth/login",{method:"POST",body:JSON.stringify(payload)});}else{payload.display_name=$("display-name").value.trim();await api("/auth/register",{method:"POST",body:JSON.stringify(payload)});result=await api("/auth/login",{method:"POST",body:JSON.stringify({email:payload.email,password:payload.password})});}storeToken(result.access_token);$("auth-form").reset();await loadApp();}catch(error){notice("notice",error.message,"error");}finally{button.disabled=false;}});
$("create-family-form").addEventListener("submit",async(event)=>{event.preventDefault();clearNotice("notice-app");const button=event.submitter;button.disabled=true;try{const result=await api("/families",{method:"POST",body:JSON.stringify({name:$("family-name").value.trim(),currency:$("family-currency").value})});$("family-name").value="";selectedFamilyId=result.family_id;await loadFamilies();notice("notice-app","家庭「"+result.family_name+"」已建立，建立者已設定為家庭管理員。","success");}catch(error){notice("notice-app",error.message,"error");}finally{button.disabled=false;}});
$("logout-button").addEventListener("click",async()=>{appLoadGeneration+=1;let revoked=false;try{await api("/auth/logout",{method:"POST"});revoked=true;}catch{}clearToken();selectedFamilyId=null;accounts=[];accountBalances.clear();$("accounts-view").classList.add("hidden");setCompactWorkspaceMode(false);showAuth();setMode("login");if(revoked){notice("notice","已安全登出。","success");}else{notice("notice","已清除此瀏覽器的登入狀態，但伺服器端 Token 撤銷未確認；請確認網路連線後重新登入。","error");}});
async function init(){captureFamilyInvitationToken();const loginState=window.__familyFinanceLoginState||(window.__familyFinanceLoginState={});loginState.sessionTokenPresent=Boolean(token());recordLoginTrace("app-init; session-token="+loginState.sessionTokenPresent);if(token()){await loadApp();}else{showAuth();}try{const cfg=await fetch("/app-config").then(r=>r.json());setPurchaseItemsFeatureEnabled(cfg.purchase_line_items_enabled===true);setMonthlyBudgetsFeatureEnabled(cfg.monthly_budgets_enabled===true);if(cfg.google_client_id){const script=document.createElement("script");script.src="https://accounts.google.com/gsi/client";script.async=true;script.defer=true;script.onload=()=>{google.accounts.id.initialize({client_id:cfg.google_client_id,callback:async(response)=>{recordLoginTrace("google-credential-received");try{let result;try{result=await api("/auth/google",{method:"POST",body:JSON.stringify({id_token:response.credential})});}catch(error){if(error.status!==409)throw error;const accepted=window.confirm("這個 Google Email 已有家庭記帳系統帳號。是否使用 Google 已驗證的相同 Email，將 Google 安全綁定到既有帳號並登入？\n\n此操作不會建立新帳號，也不會更動原有家庭與帳務資料。");if(!accepted)return;result=await api("/auth/google/recover",{method:"POST",body:JSON.stringify({id_token:response.credential})});}recordLoginTrace("google-auth-success");storeToken(result.access_token);clearNotice("notice");clearNotice("notice-app");showApp();notice("notice-app","Google 已驗證，正在接續登入…","success");recordLoginTrace("workspace-shown-after-google-auth");const familyBootstrap=Array.isArray(result.families)?{success:true,total:Number(result.total||0),families:result.families}:null;recordLoginTrace(familyBootstrap?"families-preloaded-from-google":"families-bootstrap-missing");await loadApp(result.access_token,familyBootstrap);}catch(error){if(token()){showApp();notice("notice-app","Google 已驗證，但登入資料載入失敗："+error.message,"error");}else{showAuth();notice("notice",error.message,"error");}}}});const renderGoogleButton=()=>{const availableWidth=Math.floor($("google-area").getBoundingClientRect().width);if(!availableWidth)return;const width=Math.max(200,Math.min(300,availableWidth));const slot=$("google-button");if(slot.dataset.renderedWidth===String(width))return;slot.replaceChildren();google.accounts.id.renderButton(slot,{theme:"outline",size:"large",shape:"rectangular",width,text:"continue_with",locale:"zh_TW"});slot.dataset.renderedWidth=String(width);};
if("ResizeObserver" in window){googleButtonResizeObserver?.disconnect();googleButtonResizeObserver=new ResizeObserver(renderGoogleButton);googleButtonResizeObserver.observe($("google-area"));}else{window.addEventListener("resize",renderGoogleButton);}renderGoogleButton();$("google-hint").classList.add("hidden");};document.head.append(script);}}catch{}}
init();

// --------------------------------------------------
// G-02-03：收入與支出交易管理
// --------------------------------------------------
let editingTransactionId = null;
let editingTransactionOriginal = null;
let transactionRows = [];
let activeTransactionDiagnosticSource = "";

let transactionTotal = 0;
let transactionSummary = [];
let transactionAccounts = [];
let transactionCategories = [];
const TRANSACTION_PAGE_SIZE = 50;

const TRANSACTION_DEFAULTS_KEY_PREFIX = "family_finance_recent_transaction_defaults_v1:";
const TRANSACTION_DESCRIPTION_HISTORY_LIMIT = 5;
const TRANSACTION_CATEGORY_HISTORY_LIMIT = 5;

function readRecentTransactionDefaults() {
  if (!selectedFamilyId) return {};
  try {
    const saved = sessionStorage.getItem(TRANSACTION_DEFAULTS_KEY_PREFIX + selectedFamilyId);
    const parsed = saved ? JSON.parse(saved) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function rememberRecentTransactionDefaults(accountId, type, categoryId, description = "") {
  if (!selectedFamilyId) return;
  try {
    const saved = readRecentTransactionDefaults();
    saved.categories = saved.categories && typeof saved.categories === "object"
      ? saved.categories
      : {};
    saved.descriptions = saved.descriptions && typeof saved.descriptions === "object"
      ? saved.descriptions
      : {};
    saved.categoryHistory = saved.categoryHistory && typeof saved.categoryHistory === "object"
      ? saved.categoryHistory
      : {};
    if (accountId) saved.accountId = Number(accountId);
    if (categoryId && (type === "income" || type === "expense")) {
      const normalizedCategoryId = Number(categoryId);
      if (Number.isInteger(normalizedCategoryId) && normalizedCategoryId > 0) {
        saved.categories[type] = normalizedCategoryId;
        const previous = Array.isArray(saved.categoryHistory[type])
          ? saved.categoryHistory[type]
          : [];
        const recent = previous.filter((item) =>
          Number.isInteger(Number(item)) &&
          Number(item) > 0 &&
          Number(item) !== normalizedCategoryId
        );
        saved.categoryHistory[type] = [
          normalizedCategoryId,
          ...recent
        ].slice(0, TRANSACTION_CATEGORY_HISTORY_LIMIT);
      }
    }
    const descriptionText = String(description || "").trim().replace(/[\s]+/g, " ").slice(0, 80);
    if (descriptionText && (type === "income" || type === "expense")) {
      const previous = Array.isArray(saved.descriptions[type]) ? saved.descriptions[type] : [];
      const key = descriptionText.toLowerCase();
      const recent = previous.filter((item) =>
        typeof item === "string" && item.trim() && item.trim().toLowerCase() !== key
      );
      saved.descriptions[type] = [descriptionText, ...recent].slice(0, TRANSACTION_DESCRIPTION_HISTORY_LIMIT);
    }
    sessionStorage.setItem(
      TRANSACTION_DEFAULTS_KEY_PREFIX + selectedFamilyId,
      JSON.stringify(saved)
    );
  } catch (_error) {
    // Remembering defaults is optional; storage restrictions must not block accounting.
  }
}

function updateTransactionAmountCurrency() {
  const badge = $("transaction-amount-currency");
  if (!badge) return;
  const account = transactionAccounts.find(
    (item) => item.id === Number($("transaction-account").value)
  );
  const currency = account?.currency_code || "";
  badge.textContent = currency || "請選帳戶";
  badge.dataset.currency = currency;
  badge.classList.toggle("is-unset", !currency);
}

function renderRecentTransactionCategoryShortcuts() {
  const panel = $("transaction-category-suggestions");
  if (!panel) return;
  panel.replaceChildren();

  const type = $("transaction-type").value;
  const saved = readRecentTransactionDefaults();
  const history = saved.categoryHistory && Array.isArray(saved.categoryHistory[type])
    ? saved.categoryHistory[type]
    : [];
  // Migrate the previous single-category default into visible shortcuts
  // without rewriting existing session preferences.
  const previousDefault = saved.categories && saved.categories[type];
  const candidateIds = [...history, previousDefault]
    .map(Number)
    .filter((id, index, values) =>
      Number.isInteger(id) && id > 0 && values.indexOf(id) === index
    );
  const recentCategories = candidateIds
    .map((id) => transactionCategories.find((item) =>
      item.id === id &&
      item.category_type === type &&
      item.is_active !== false
    ))
    .filter(Boolean)
    .slice(0, TRANSACTION_CATEGORY_HISTORY_LIMIT);

  if (editingTransactionId || !recentCategories.length) {
    panel.classList.add("hidden");
    return;
  }

  const label = document.createElement("span");
  label.className = "transaction-category-suggestions-label";
  label.textContent = "常用分類";
  panel.appendChild(label);

  for (const category of recentCategories) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "transaction-category-chip";
    button.textContent = category.name;
    button.dataset.categoryId = String(category.id);
    const selected = $("transaction-category").value === String(category.id);
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.setAttribute("aria-label", "選擇分類：" + category.name);
    button.addEventListener("click", () => {
      const select = $("transaction-category");
      select.value = String(category.id);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    panel.appendChild(button);
  }

  panel.classList.remove("hidden");
}

function renderRecentTransactionDescriptionShortcuts() {
  const panel = $("transaction-description-suggestions");
  if (!panel) return;
  panel.replaceChildren();
  const type = $("transaction-type").value;
  const saved = readRecentTransactionDefaults();
  const descriptions = saved.descriptions && Array.isArray(saved.descriptions[type])
    ? saved.descriptions[type].filter((item) => typeof item === "string" && item.trim())
    : [];
  if (editingTransactionId || !descriptions.length) {
    panel.classList.add("hidden");
    return;
  }

  const label = document.createElement("span");
  label.className = "transaction-description-suggestions-label";
  label.textContent = "最近使用";
  panel.appendChild(label);
  for (const description of descriptions.slice(0, TRANSACTION_DESCRIPTION_HISTORY_LIMIT)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "transaction-description-chip";
    button.textContent = description;
    button.setAttribute("aria-label", "套用最近說明：" + description);
    button.title = "填入交易說明（會取代目前文字）";
    button.addEventListener("click", () => {
      const input = $("transaction-description");
      input.value = description;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
    panel.appendChild(button);
  }
  panel.classList.remove("hidden");
}

function applyRecentTransactionDefaults() {
  const saved = readRecentTransactionDefaults();
  const accountSelect = $("transaction-account");
  if (saved.accountId && transactionAccounts.some((item) =>
    item.id === Number(saved.accountId) && item.is_active !== false
  )) {
    accountSelect.value = String(saved.accountId);
  }

  const type = $("transaction-type").value;
  const categoryId = saved.categories && saved.categories[type];
  if (categoryId && transactionCategories.some((item) =>
    item.id === Number(categoryId) && item.category_type === type
  )) {
    $("transaction-category").value = String(categoryId);
  }
  updateTransactionAmountCurrency();
  renderRecentTransactionCategoryShortcuts();
}

function transactionTypeLabel(type) {
  return ({income:"收入",expense:"支出",opening_balance:"期初餘額"})[type] || type;
}

function transactionDateInput(value) {
  if (!value) return localDateString();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return localDateString();
  return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}

function transactionDateTime(value, endOfDay=false) {
  return value ? value+(endOfDay ? "T23:59:59+08:00" : "T00:00:00+08:00") : "";
}

function validateDateRange(startFieldId, endFieldId, noticeTarget, sectionLabel) {
  const start = $(startFieldId)?.value || "";
  const end = $(endFieldId)?.value || "";
  if (!start || !end || start <= end) return true;
  notice(
    noticeTarget,
    sectionLabel + "的結束日期不可早於開始日期，請調整日期範圍後再查詢。",
    "error"
  );
  $(endFieldId)?.focus();
  return false;
}

function populateTransactionAccountSelects() {
  const formSelect=$("transaction-account");
  const filterSelect=$("transaction-filter-account");
  formSelect.replaceChildren();
  filterSelect.replaceChildren(new Option("全部帳戶",""));
  for (const account of transactionAccounts) {
    const label=account.name+" · "+account.currency_code;
    formSelect.add(new Option(label,String(account.id)));
    filterSelect.add(new Option(label,String(account.id)));
  }
}

function populateTransactionCategories(type, selectedId=null) {
  const select=$("transaction-category");
  select.replaceChildren(new Option("未指定分類",""));
  for (const category of transactionCategories.filter(item=>item.category_type===type)) {
    select.add(new Option(category.name,String(category.id)));
  }
  if (selectedId!==null && selectedId!==undefined) {
    if (!transactionCategories.some(item=>item.id===Number(selectedId))) select.add(new Option("既有分類 #"+selectedId,String(selectedId)));
    select.value=String(selectedId);
  }
  renderRecentTransactionCategoryShortcuts();
}

async function loadTransactionSupportData() {
  const diagnosticSource=activeTransactionDiagnosticSource;
  if(diagnosticSource)recordLoginTrace("receipt-return-support-start");
  const [accountResult,categoryResult]=await Promise.all([
    api("/accounts?family_id="+selectedFamilyId),
    api("/categories?family_id="+selectedFamilyId).catch(()=>({categories:[]}))
  ]);
  transactionAccounts=accountResult.accounts||[];
  transactionCategories=categoryResult.categories||[];
  if(diagnosticSource)recordLoginTrace("receipt-return-support-response;accounts="+transactionAccounts.length+";categories="+transactionCategories.length);
  populateTransactionAccountSelects();
  populateTransactionCategories($("transaction-type").value);
  if ($("transaction-form-panel").classList.contains("hidden")) {
    applyRecentTransactionDefaults();
  }
  if(diagnosticSource)recordLoginTrace("receipt-return-support-done");
}

function transactionFiltersActive() {
  return Boolean(
    $("transaction-search").value.trim() ||
    $("transaction-filter-type").value ||
    $("transaction-filter-account").value ||
    $("transaction-filter-start").value ||
    $("transaction-filter-end").value ||
    $("transaction-include-voided").checked
  );
}

function setTransactionQuickRangeSelection(range) {
  document.querySelectorAll("[data-transaction-range]").forEach((button) => {
    const active = button.dataset.transactionRange === range;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setTransactionQuickTypeSelection(type) {
  document.querySelectorAll("[data-transaction-type-filter]").forEach((button) => {
    const active = button.dataset.transactionTypeFilter === type;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function applyTransactionQuickType(type) {
  $("transaction-filter-type").value = type;
  setTransactionQuickTypeSelection(type);
  loadTransactions();
}

function clearTransactionFilters() {
  $("transaction-search").value = "";
  $("transaction-filter-type").value = "";
  $("transaction-filter-account").value = "";
  $("transaction-filter-start").value = "";
  $("transaction-filter-end").value = "";
  $("transaction-include-voided").checked = false;
  setTransactionQuickRangeSelection("");
  loadTransactions();
}

function transactionFilterDate(date) {
  return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}

function applyTransactionQuickRange(range) {
  const today = new Date();
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let start = new Date(end);
  let rangeEnd = end;

  if (range === "current-month") {
    start = new Date(end.getFullYear(), end.getMonth(), 1);
  } else if (range === "previous-month") {
    start = new Date(end.getFullYear(), end.getMonth()-1, 1);
    rangeEnd = new Date(end.getFullYear(), end.getMonth(), 0);
  } else if (range === "last-7-days") {
    start.setDate(start.getDate()-6);
  } else if (range === "last-30-days") {
    start.setDate(start.getDate()-29);
  } else {
    return;
  }

  $("transaction-filter-start").value = transactionFilterDate(start);
  $("transaction-filter-end").value = transactionFilterDate(rangeEnd);
  setTransactionQuickRangeSelection(range);
  loadTransactions();
}

function transactionQuery(skip=0) {
  const params=new URLSearchParams({
    family_id:String(selectedFamilyId),
    limit:String(TRANSACTION_PAGE_SIZE),
    skip:String(skip)
  });
  const search=$("transaction-search").value.trim();
  const sort=$("transaction-sort").value;
  const type=$("transaction-filter-type").value;
  const accountId=$("transaction-filter-account").value;
  const start=$("transaction-filter-start").value;
  const end=$("transaction-filter-end").value;
  if(search)params.set("search",search);
  if(sort)params.set("sort",sort);
  if(type)params.set("transaction_type",type);
  if(accountId)params.set("account_id",accountId);
  if(start)params.set("start_date",transactionDateTime(start));
  if(end)params.set("end_date",transactionDateTime(end,true));
  if($("transaction-include-voided").checked)params.set("include_voided","true");
  return params.toString();
}

function renderTransactionSummary() {
  const container = $("transaction-summary");
  container.replaceChildren();
  const summaries = Array.isArray(transactionSummary) ? transactionSummary : [];
  container.classList.toggle("hidden", summaries.length === 0);
  for (const item of summaries) {
    const card = document.createElement("article");
    card.className = "transaction-summary-card";
    const heading = document.createElement("strong");
    heading.className = "transaction-summary-currency";
    heading.textContent = item.currency_code || "未指定幣別";
    card.appendChild(heading);

    const addAmount = (label, value, className = "") => {
      const line = document.createElement("div");
      line.className = "transaction-summary-line";
      const name = document.createElement("span");
      name.textContent = label;
      const amount = document.createElement("strong");
      amount.className = className;
      amount.textContent = money(value, item.currency_code);
      line.append(name, amount);
      card.appendChild(line);
    };
    addAmount("收入", item.income_total, "income");
    addAmount("支出", item.expense_total, "expense");
    addAmount("收支差額", item.net_total, "transaction-summary-net");
    if (Number(item.opening_balance_total || 0) > 0) {
      addAmount("期初餘額（另列）", item.opening_balance_total);
    }
    const count = document.createElement("p");
    count.className = "transaction-summary-count";
    count.textContent = Number(item.record_count || 0) + " 筆有效紀錄";
    card.appendChild(count);
    container.appendChild(card);
  }
}


function renderTransactionActiveFilters() {
  const container = $("transaction-active-filters");
  if (!container) return;
  setTransactionQuickTypeSelection($("transaction-filter-type").value);
  container.replaceChildren();

  const filters = [];
  const addFilter = (label, clear) => filters.push({ label, clear });
  const search = $("transaction-search").value.trim();
  const type = $("transaction-filter-type").value;
  const accountId = $("transaction-filter-account").value;
  const start = $("transaction-filter-start").value;
  const end = $("transaction-filter-end").value;

  if (search) addFilter("搜尋：" + search, () => { $("transaction-search").value = ""; });
  if (type) addFilter("類型：" + transactionTypeLabel(type), () => { $("transaction-filter-type").value = ""; });
  if (accountId) {
    const account = transactionAccounts.find(item => item.id === Number(accountId));
    addFilter("帳戶：" + (account ? account.name : "帳戶 #" + accountId), () => {
      $("transaction-filter-account").value = "";
    });
  }
  if (start) addFilter("開始：" + start.replace(/-/g, "/"), () => {
    $("transaction-filter-start").value = "";
    setTransactionQuickRangeSelection("");
  });
  if (end) addFilter("結束：" + end.replace(/-/g, "/"), () => {
    $("transaction-filter-end").value = "";
    setTransactionQuickRangeSelection("");
  });
  if ($("transaction-include-voided").checked) {
    addFilter("包含已作廢（摘要不計）", () => {
      $("transaction-include-voided").checked = false;
    });
  }

  if (!filters.length) {
    container.classList.add("hidden");
    return;
  }

  const heading = document.createElement("span");
  heading.className = "transaction-active-filters-heading";
  heading.textContent = "篩選中 " + filters.length + " 項";
  container.appendChild(heading);

  const chips = document.createElement("div");
  chips.className = "transaction-active-filter-chips";
  for (const filter of filters) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "transaction-active-filter-chip";
    chip.textContent = filter.label + " ×";
    chip.setAttribute("aria-label", "移除條件：" + filter.label);
    chip.addEventListener("click", () => {
      filter.clear();
      loadTransactions();
    });
    chips.appendChild(chip);
  }
  container.appendChild(chips);

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "secondary small transaction-active-filters-clear";
  clear.textContent = "清除全部";
  clear.addEventListener("click", clearTransactionFilters);
  container.appendChild(clear);
}

function appendTransactionDetailField(container, label, value, wide = false) {
  const field = document.createElement("div");
  field.className = "transaction-detail-field" + (wide ? " is-wide" : "");

  const heading = document.createElement("span");
  heading.className = "transaction-detail-label";
  heading.textContent = label;

  const content = document.createElement("div");
  content.className = "transaction-detail-value";
  const normalized = value === null || value === undefined || String(value).trim() === ""
    ? "—"
    : String(value);
  content.textContent = normalized;

  field.append(heading, content);
  container.appendChild(field);
}

function renderTransactionCardDetails(item, account, category, managed) {
  const details = document.createElement("details");
  details.className = "transaction-card-detail";
  details.setAttribute("aria-label", "收支紀錄 #" + item.id + " 的唯讀明細");

  const summary = document.createElement("summary");
  summary.textContent = "查看完整明細（唯讀）";
  details.appendChild(summary);

  const content = document.createElement("div");
  content.className = "transaction-card-detail-content";
  const fields = document.createElement("div");
  fields.className = "transaction-detail-grid";

  appendTransactionDetailField(fields, "紀錄編號", "#" + item.id);
  appendTransactionDetailField(fields, "收支類型", transactionTypeLabel(item.transaction_type));
  appendTransactionDetailField(fields, "交易日期", transactionDateInput(item.transaction_date));
  appendTransactionDetailField(fields, "帳戶", account ? account.name : "帳戶 #" + item.account_id);
  appendTransactionDetailField(fields, "分類", category ? category.name : "未分類");
  appendTransactionDetailField(
    fields,
    "交易金額",
    String(item.amount) + " " + (item.currency_code || "")
  );
  appendTransactionDetailField(fields, "交易說明", item.description || "未填寫", true);
  appendTransactionDetailField(fields, "外部單號", item.external_reference || "未提供", true);
  appendTransactionDetailField(fields, "備註", item.note || "未填寫", true);
  appendTransactionDetailField(fields, "紀錄狀態", item.is_voided ? "已作廢" : "有效");

  if (managed) {
    const source = item.is_einvoice_managed === true
      ? "電子發票付款管理"
      : item.transfer_id !== null
        ? "帳戶轉帳管理"
        : item.credit_card_payment_id !== null
          ? "信用卡繳款管理"
          : item.bill_payment_id !== null
            ? "帳單付款管理"
            : "其他專用功能管理";
    appendTransactionDetailField(fields, "管理來源", source, true);
  } else if (item.import_row_id !== null && item.import_row_id !== undefined) {
    appendTransactionDetailField(fields, "資料來源", "銀行匯入紀錄", true);
  }

  content.appendChild(fields);

  const purchaseItems = Array.isArray(item.purchase_items) ? item.purchase_items : [];
  if (purchaseItems.length) {
    const section = document.createElement("section");
    section.className = "transaction-detail-purchase-items";
    const heading = document.createElement("strong");
    heading.className = "transaction-detail-section-heading";
    heading.textContent = "採買商品明細（" + purchaseItems.length + " 項）";
    section.appendChild(heading);

    const list = document.createElement("div");
    list.className = "transaction-detail-purchase-list";
    for (const purchaseItem of purchaseItems) {
      const row = document.createElement("article");
      row.className = "transaction-detail-purchase-item";

      const name = document.createElement("strong");
      name.className = "transaction-detail-purchase-name";
      name.textContent = purchaseItem.item_name || "未命名商品";

      const quantity = [purchaseItem.quantity, purchaseItem.unit]
        .filter(value => value !== null && value !== undefined && String(value).trim() !== "")
        .join(" ");
      const amounts = document.createElement("span");
      amounts.className = "transaction-detail-purchase-values";
      amounts.textContent = [
        "數量 " + (quantity || "—"),
        "單價 " + money(purchaseItem.unit_price, item.currency_code),
        "小計 " + money(purchaseItem.line_total, item.currency_code)
      ].join(" · ");

      row.append(name, amounts);
      list.appendChild(row);
    }
    section.appendChild(list);
    content.appendChild(section);
  }

  details.appendChild(content);
  return details;
}

function renderTransactions() {
  renderTransactionActiveFilters();
  renderTransactionSummary();
  const list=$("transactions-list");
  list.replaceChildren();
  const hasFilters = transactionFiltersActive();
  const total = Math.max(transactionRows.length, Number(transactionTotal) || 0);
  $("transactions-count").textContent = total > transactionRows.length
    ? "顯示 "+transactionRows.length+" / 共 "+total+" 筆紀錄"
    : total+" 筆紀錄";
  $("transactions-empty").classList.toggle("hidden",transactionRows.length!==0);
  $("transaction-empty-title").textContent = hasFilters
    ? "找不到符合條件的紀錄"
    : "尚無收支紀錄";
  $("transaction-empty-description").textContent = hasFilters
    ? "目前日期、類型或帳戶條件沒有相符資料；也請確認關鍵字是否正確。請調整條件，或按「清除篩選」查看全部紀錄。"
    : "新增第一筆收入或支出，開始記錄家庭財務。";
  $("clear-transaction-filters").disabled = !hasFilters;
  const remaining = Math.max(0,total-transactionRows.length);
  const loadMore = $("load-more-transactions");
  loadMore.classList.toggle("hidden",remaining===0);
  loadMore.textContent = remaining>0
    ? "載入更多紀錄（剩餘 "+remaining+" 筆）"
    : "已載入全部紀錄";
  for(const item of transactionRows) {
    const account=transactionAccounts.find(row=>row.id===item.account_id);
    const category=transactionCategories.find(row=>row.id===item.category_id);
    const card=document.createElement("article");
    card.className="transaction-card"+(item.is_voided?" transaction-voided":"");
    card.dataset.transactionId=String(item.id);
    const top=document.createElement("div");
    top.className="transaction-card-top";

    const main=document.createElement("div");
    main.className="transaction-card-main";
    const heading=document.createElement("div");
    heading.className="transaction-card-heading";
    const typeBadge=document.createElement("span");
    typeBadge.className="transaction-type-badge "+(
      item.transaction_type==="income"?"is-income":
      item.transaction_type==="expense"?"is-expense":"is-opening"
    );
    typeBadge.textContent=transactionTypeLabel(item.transaction_type);
    const title=document.createElement("strong");
    title.className="transaction-card-title";
    title.textContent=item.description||transactionTypeLabel(item.transaction_type);
    heading.append(typeBadge,title);

    const meta=document.createElement("div");
    meta.className="transaction-card-meta";
    const date=document.createElement("span");
    date.className="transaction-card-meta-item";
    date.textContent=transactionDateInput(item.transaction_date);
    const accountName=document.createElement("span");
    accountName.className="transaction-card-meta-item";
    accountName.textContent=account?account.name:"帳戶 #"+item.account_id;
    meta.append(date,accountName);
    main.append(heading,meta);

    const amount=document.createElement("strong");
    const amountTone=item.transaction_type==="income"?"income":
      item.transaction_type==="expense"?"expense":"opening_balance";
    amount.className="transaction-amount "+amountTone;
    amount.textContent=(item.transaction_type==="expense"?"−":item.transaction_type==="income"?"+":"")+money(item.amount,item.currency_code);
    top.append(main,amount);
    card.append(top);

    const bottom=document.createElement("div");
    bottom.className="transaction-card-bottom";
    const badges=document.createElement("div");
    badges.className="transaction-card-badges";
    const categoryBadge=document.createElement("span");
    categoryBadge.className="transaction-category-badge";
    categoryBadge.textContent="分類 · "+(category?category.name:"未分類");
    badges.append(categoryBadge);
    if(item.is_voided) {
      const status=document.createElement("span");
      status.className="transaction-status";
      status.textContent="已作廢";
      badges.append(status);
    }
    meta.append(badges);

    const managed=item.transfer_id!==null||item.credit_card_payment_id!==null||item.bill_payment_id!==null||item.is_einvoice_managed===true;
    card.append(renderTransactionCardDetails(item, account, category, managed));
    if(!item.is_voided&&!managed) {
      const actions=document.createElement("div");
      actions.className="transaction-card-actions";
      const edit=document.createElement("button");
      edit.type="button";edit.className="secondary small";edit.textContent="修改";
      edit.addEventListener("click",()=>startEditTransaction(item));
      actions.append(edit);
      if(item.transaction_type==="income"||item.transaction_type==="expense") {
        const copy=document.createElement("button");
        copy.type="button";copy.className="secondary small transaction-copy-button";copy.textContent="複製";
        copy.setAttribute("aria-label","複製此筆"+transactionTypeLabel(item.transaction_type)+"為新紀錄");
        copy.addEventListener("click",()=>startDuplicateTransaction(item));
        actions.append(copy);
      }
      const voidButton=document.createElement("button");
      voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢…";
      voidButton.setAttribute("aria-label","作廢此筆"+transactionTypeLabel(item.transaction_type)+"紀錄，需再次確認");
      voidButton.addEventListener("click",()=>voidTransaction(item,voidButton));
      actions.append(voidButton);
      bottom.append(actions);
    } else if(managed&&!item.is_voided) {
      const hint=document.createElement("p");
      hint.className="transaction-managed-hint";
      hint.textContent=item.is_einvoice_managed===true
        ? "此筆紀錄由電子發票付款管理，請至「電子發票」功能的入帳／付款紀錄操作。"
        : "此筆紀錄由轉帳／繳款功能管理，請至對應功能修改或作廢。";
      bottom.append(hint);
    }
    if(bottom.childElementCount)card.append(bottom);
    list.append(card);
  }
}

async function loadTransactions() {
  const diagnosticSource=activeTransactionDiagnosticSource;
  if(!selectedFamilyId)return false;
  if(diagnosticSource)recordLoginTrace("receipt-return-list-request-start");
  $("clear-transaction-filters").disabled = !transactionFiltersActive();
  if (!validateDateRange(
    "transaction-filter-start",
    "transaction-filter-end",
    "transaction-notice",
    "收支紀錄"
  )) return false;
  clearNotice("transaction-notice");
  $("transactions-loading").classList.remove("hidden");
  try {
    const result=await api("/transactions?"+transactionQuery());
    transactionRows=result.transactions||[];
    if(diagnosticSource)recordLoginTrace("receipt-return-list-response;rows="+transactionRows.length);
    transactionSummary=Array.isArray(result.summary) ? result.summary : [];
    transactionTotal=Number.isFinite(Number(result.total))
      ? Math.max(0,Number(result.total))
      : transactionRows.length;
    if(diagnosticSource)recordLoginTrace("receipt-return-render-start;rows="+transactionRows.length);
    renderTransactions();
    if(diagnosticSource)recordLoginTrace("receipt-return-render-done");
    return true;
  } catch(error) {
    if(diagnosticSource)recordLoginTrace("receipt-return-list-error:"+String(error?.message||error).slice(0,60));
    notice("transaction-notice","收支紀錄載入失敗："+error.message,"error");
    return false;
  } finally {
    $("transactions-loading").classList.add("hidden");
  }
}

function focusUpdatedTransaction(transactionId) {
  const normalizedId = Number(transactionId);
  if (!Number.isSafeInteger(normalizedId) || normalizedId <= 0) return false;
  const card = Array.from($("transactions-list").children)
    .find(item => item.dataset.transactionId === String(normalizedId));
  if (!card) return false;

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  card.scrollIntoView({behavior:reduceMotion?"auto":"smooth",block:"center"});
  card.classList.add("transaction-card-recently-updated");
  const badges = card.querySelector(".transaction-card-badges");
  const marker = document.createElement("span");
  marker.className = "transaction-updated-badge";
  marker.textContent = "剛剛更新";
  badges?.append(marker);

  window.setTimeout(() => {
    card.classList.remove("transaction-card-recently-updated");
    marker.remove();
  }, 4200);
  return true;
}

async function loadMoreTransactions() {
  if(!selectedFamilyId)return false;
  if (!validateDateRange(
    "transaction-filter-start",
    "transaction-filter-end",
    "transaction-notice",
    "收支紀錄"
  )) return false;
  clearNotice("transaction-notice");
  $("transactions-loading").classList.remove("hidden");
  $("load-more-transactions").disabled = true;
  try {
    const result=await api("/transactions?"+transactionQuery(transactionRows.length));
    const incomingRows=result.transactions||[];
    transactionRows=[...transactionRows,...incomingRows];
    transactionSummary=Array.isArray(result.summary) ? result.summary : transactionSummary;
    transactionTotal=Number.isFinite(Number(result.total))
      ? Math.max(0,Number(result.total))
      : transactionRows.length;
    renderTransactions();
    return true;
  } catch(error) {
    notice("transaction-notice","收支紀錄載入失敗："+error.message,"error");
    return false;
  } finally {
    $("transactions-loading").classList.add("hidden");
    $("load-more-transactions").disabled = false;
  }
}

let pendingHomeQuickTransactionType = null;

async function showTransactions() {
  const diagnosticSource=activeTransactionDiagnosticSource;
  if(diagnosticSource)recordLoginTrace("receipt-return-transactions-enter");
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理收支紀錄。","error");return;}
  $("transactions-view").classList.remove("hidden");
  $("transactions-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadTransactionSupportData();
    if(diagnosticSource)recordLoginTrace("receipt-return-support-finished");
    await loadTransactions();
    if(diagnosticSource)recordLoginTrace("receipt-return-transactions-finished");
    const requestedQuickEntryType=pendingHomeQuickTransactionType;
    pendingHomeQuickTransactionType=null;
    if(requestedQuickEntryType==="expense"||requestedQuickEntryType==="income"){
      openNewTransactionForm(requestedQuickEntryType);
    }
  } catch(error) {
    pendingHomeQuickTransactionType=null;
    if(diagnosticSource)recordLoginTrace("receipt-return-transactions-error:"+String(error?.message||error).slice(0,60));
    notice("transaction-notice","收支管理初始化失敗："+error.message,"error");
  }
}


let purchaseAmountAuto = true;
let purchaseItemsFeatureEnabled = false;
let monthlyBudgetsFeatureEnabled = false;

function setMonthlyBudgetsFeatureEnabled(enabled) {
  monthlyBudgetsFeatureEnabled = enabled === true;
  const panel = $("monthly-budget-block");
  if (panel) panel.classList.toggle("hidden", !monthlyBudgetsFeatureEnabled);
  window.dispatchEvent(new Event("family-finance:monthly-budgets-feature-updated"));
}

function setPurchaseItemsFeatureEnabled(enabled) {
  purchaseItemsFeatureEnabled = enabled === true;
  const panel = $("purchase-items-panel");
  if (panel) {
    panel.classList.toggle(
      "hidden",
      !purchaseItemsFeatureEnabled || $("transaction-type").value !== "expense"
    );
  }
}

function purchaseMoney(amount) {
  const account = transactionAccounts.find(
    row => row.id === Number($("transaction-account").value)
  );
  return money(amount, account?.currency_code || "TWD");
}

function addPurchaseItemRow(item = {}) {
  const container = $("purchase-items-list");
  const row = document.createElement("div");
  row.className = "purchase-item-row";

  const fields = [
    { key: "item_name", label: "商品名稱", type: "text", value: item.item_name || item.name || "", placeholder: "例如：高麗菜", required: true, maxLength: 120 },
    { key: "quantity", label: "數量", type: "number", value: item.quantity ?? 1, min: "0.0001", step: "0.0001", required: true },
    { key: "unit", label: "單位", type: "text", value: item.unit || "", placeholder: "個／斤", list: "purchase-unit-options", maxLength: 24 },
    { key: "unit_price", label: "單價", type: "number", value: item.unit_price ?? item.unitPrice ?? "", min: "0", step: "0.0001", required: true },
  ];

  for (const field of fields) {
    const label = document.createElement("label");
    label.className = "purchase-item-field purchase-item-field-" + field.key;
    const caption = document.createElement("span");
    caption.textContent = field.label;
    const input = document.createElement("input");
    input.dataset.field = field.key;
    input.type = field.type;
    input.value = String(field.value);
    input.required = Boolean(field.required);
    if (field.placeholder) input.placeholder = field.placeholder;
    if (field.min !== undefined) input.min = field.min;
    if (field.step !== undefined) input.step = field.step;
    if (field.maxLength !== undefined) input.maxLength = field.maxLength;
    if (field.list) input.setAttribute("list", field.list);
    input.addEventListener("input", updatePurchaseItemsSummary);
    label.append(caption, input);
    row.appendChild(label);
  }

  const total = document.createElement("div");
  total.className = "purchase-item-line-total";
  const totalLabel = document.createElement("span");
  totalLabel.textContent = "小計";
  const totalValue = document.createElement("strong");
  totalValue.dataset.field = "line_total";
  totalValue.textContent = purchaseMoney(0);
  total.append(totalLabel, totalValue);
  row.appendChild(total);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "danger purchase-item-remove";
  remove.textContent = "移除";
  remove.setAttribute("aria-label", "移除這項商品");
  remove.addEventListener("click", () => {
    row.remove();
    updatePurchaseItemsSummary();
  });
  row.appendChild(remove);

  container.appendChild(row);
  updatePurchaseItemsSummary();
  return row;
}

function readPurchaseItems() {
  return Array.from($("purchase-items-list").children).map(row => {
    const read = key => row.querySelector('[data-field="' + key + '"]').value.trim();
    const itemName = read("item_name");
    const quantity = read("quantity");
    const unitPrice = read("unit_price");
    if (!itemName) throw new Error("請填寫每一列商品名稱，或移除空白商品列。");
    if (!quantity || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
      throw new Error("「" + itemName + "」的數量必須大於 0。");
    }
    if (unitPrice === "" || !Number.isFinite(Number(unitPrice)) || Number(unitPrice) < 0) {
      throw new Error("「" + itemName + "」的單價不可空白或小於 0。");
    }
    return {
      item_name: itemName,
      quantity,
      unit: read("unit") || null,
      unit_price: unitPrice
    };
  });
}

function updatePurchaseItemsSummary() {
  const rows = Array.from($("purchase-items-list").children);
  let sum = 0;
  let hasNamedItem = false;
  for (const row of rows) {
    const name = row.querySelector('[data-field="item_name"]').value.trim();
    const quantity = Number(row.querySelector('[data-field="quantity"]').value);
    const price = Number(row.querySelector('[data-field="unit_price"]').value);
    const valid = Boolean(name) && Number.isFinite(quantity) && quantity > 0
      && Number.isFinite(price) && price >= 0;
    const lineTotal = valid ? quantity * price : 0;
    if (valid) {
      hasNamedItem = true;
      sum += lineTotal;
    }
    row.querySelector('[data-field="line_total"]').textContent = purchaseMoney(lineTotal);
  }
  $("purchase-items-total").textContent = purchaseMoney(sum);
  if (purchaseAmountAuto && rows.length) {
    $("transaction-amount").value = hasNamedItem ? sum.toFixed(4) : "";
  }
}

function setPurchaseItems(items = [], options = {}) {
  $("purchase-items-list").replaceChildren();
  purchaseAmountAuto = options.autoAmount !== false;
  for (const item of items) addPurchaseItemRow(item);
  updatePurchaseItemsSummary();
}

function setPurchaseItemsVisibility() {
  const isExpense = $("transaction-type").value === "expense";
  $("purchase-items-panel").classList.toggle(
    "hidden",
    !purchaseItemsFeatureEnabled || !isExpense
  );
  if (!isExpense && $("purchase-items-list").children.length) {
    setPurchaseItems([], { autoAmount: false });
  }
}

window.setTransactionPurchaseItems = (items, options = {}) => {
  if (!purchaseItemsFeatureEnabled) return;
  setPurchaseItems(items, { autoAmount: options.autoAmount === true });
};

function syncTransactionTypeSwitch() {
  const typeSelect = $("transaction-type");
  const switcher = $("transaction-type-switch");
  if (!typeSelect || !switcher) return;
  const isStandardType = typeSelect.value === "expense" || typeSelect.value === "income";
  switcher.classList.toggle("hidden", !isStandardType);
  switcher.querySelectorAll("[data-transaction-type-choice]").forEach((button) => {
    const selected = button.dataset.transactionTypeChoice === typeSelect.value;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = typeSelect.disabled;
  });
}

function chooseTransactionType(type) {
  const typeSelect = $("transaction-type");
  if (!typeSelect || typeSelect.disabled) return;
  if (type !== "expense" && type !== "income") return;
  if (typeSelect.value === type) return;
  typeSelect.value = type;
  typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
}

let transactionFormTouched = false;
let transactionSaveInFlight = false;

const financialFormSaveState = {
  account: false,
  openingBalance: false,
  transfer: false,
  creditCardPayment: false,
  billPayment: false
};

function financialOperationInFlight() {
  return transactionSaveInFlight || Object.values(financialFormSaveState).some(Boolean);
}

function financialFormDraftIsOpen() {
  return [
    "account-form-panel",
    "opening-form-panel",
    "transfer-form-panel",
    "credit-payment-form-panel",
    "bill-payment-form-panel"
  ].some(id=>$(id)&&!$(id).classList.contains("hidden"));
}

function resetFinancialDraftsForFamilySwitch() {
  if(!$("account-form-panel").classList.contains("hidden"))resetAccountForm();
  if(!$("opening-form-panel").classList.contains("hidden")) {
    $("opening-form-panel").classList.add("hidden");
    $("opening-form").classList.add("hidden");
    openingBalanceAccount=null;
  }
  if(!$("transfer-form-panel").classList.contains("hidden"))resetTransferForm();
  if(!$("credit-payment-form-panel").classList.contains("hidden"))resetCreditCardPaymentForm();
  if(!$("bill-payment-form-panel").classList.contains("hidden"))resetBillPaymentForm();
  if(!$("bill-payments-view").classList.contains("hidden")) {
    $("bill-payments-view").classList.add("hidden");
    activeBillForPayments=null;
  }
}

function setFinancialFormSavingState(formId, buttonId, saving, savingText, idleText, externalControlIds=[]) {
  const form=$(formId);
  if(!form)return;
  form.setAttribute("aria-busy",String(saving));
  const controls=new Set([
    ...form.querySelectorAll("input, select, textarea, button"),
    ...externalControlIds.map(id=>$(id)).filter(Boolean)
  ]);
  controls.forEach(control=>{
    if(saving) {
      if(control.dataset.financialSaveDisabled===undefined) control.dataset.financialSaveDisabled=String(control.disabled);
      control.disabled=true;
      return;
    }
    const previous=control.dataset.financialSaveDisabled;
    if(previous!==undefined) {
      control.disabled=previous==="true";
      delete control.dataset.financialSaveDisabled;
    }
  });
  const button=$(buttonId);
  if(button) {
    if(saving) {
      if(button.dataset.financialSaveLabel===undefined) button.dataset.financialSaveLabel=button.textContent;
      button.textContent=savingText;
    } else {
      const previous=button.dataset.financialSaveLabel;
      button.textContent=idleText||previous||button.textContent;
      delete button.dataset.financialSaveLabel;
    }
  }
}

function setFinancialActionButtonBusyState(button, saving, savingText="處理中…") {
  if(!button)return;
  if(saving) {
    if(button.dataset.financialActionDisabled===undefined) button.dataset.financialActionDisabled=String(button.disabled);
    if(button.dataset.financialActionLabel===undefined) button.dataset.financialActionLabel=button.textContent;
    button.disabled=true;
    button.textContent=savingText;
    return;
  }
  const previousDisabled=button.dataset.financialActionDisabled;
  if(previousDisabled!==undefined) {
    button.disabled=previousDisabled==="true";
    delete button.dataset.financialActionDisabled;
  }
  const previousLabel=button.dataset.financialActionLabel;
  if(previousLabel!==undefined) {
    button.textContent=previousLabel;
    delete button.dataset.financialActionLabel;
  }
}

function setTransactionFormSavingState(saving) {
  const form = $("transaction-form");
  if (!form) return;
  form.setAttribute("aria-busy", String(saving));
  form.querySelectorAll("input, select, textarea, button").forEach((control) => {
    if (saving) {
      if (control.dataset.transactionSaveDisabled === undefined) {
        control.dataset.transactionSaveDisabled = String(control.disabled);
      }
      control.disabled = true;
      return;
    }
    const previous = control.dataset.transactionSaveDisabled;
    if (previous !== undefined) {
      control.disabled = previous === "true";
      delete control.dataset.transactionSaveDisabled;
    }
  });
  const submit = $("transaction-submit");
  if (submit) {
    submit.textContent = saving
      ? (editingTransactionId ? "修改儲存中…" : "新增儲存中…")
      : (editingTransactionId ? "儲存修改" : "新增紀錄");
  }
}

function transactionFormHasUnsavedChanges() {
  const panel = $("transaction-form-panel");
  if (!panel || panel.classList.contains("hidden")) return false;
  if (transactionFormTouched) return true;
  if (editingTransactionId) return false;

  const hasValue = (id) => Boolean($(id)?.value?.trim());
  return hasValue("transaction-amount") ||
    hasValue("transaction-description") ||
    hasValue("transaction-reference") ||
    hasValue("transaction-note") ||
    hasValue("transaction-category") ||
    ($("purchase-items-list")?.children.length || 0) > 0;
}

function confirmDiscardTransactionForm(action) {
  if (transactionSaveInFlight) {
    notice("transaction-form-notice", "收支紀錄正在儲存，完成前無法取消或切換表單。", "error");
    return false;
  }
  if (!transactionFormHasUnsavedChanges()) return true;
  return window.confirm("收支表單還有尚未儲存的內容。確定要" + action + "並清除嗎？");
}

const transactionFormElement = $("transaction-form");
transactionFormElement?.addEventListener("input", () => {
  transactionFormTouched = true;
});
transactionFormElement?.addEventListener("change", () => {
  transactionFormTouched = true;
  renderTransactionEditReview();
});
transactionFormElement?.addEventListener("input", renderTransactionEditReview);
transactionFormElement?.addEventListener("reset", () => {
  transactionFormTouched = false;
});

function resetTransactionForm({ afterSave = false } = {}) {
  if (transactionSaveInFlight && !afterSave) {
    notice("transaction-form-notice", "收支紀錄正在儲存，完成前無法清除表單。", "error");
    return false;
  }
  editingTransactionId=null;
  editingTransactionOriginal=null;
  $("transaction-form").reset();
  syncTransactionTypeSwitch();
  $("transaction-edit-review")?.classList.add("hidden");
  $("transaction-edit-review-rows")?.replaceChildren();
  clearNotice("transaction-form-notice");
  $("transaction-form-title").textContent="新增收支";
  $("transaction-submit").textContent="新增紀錄";
  $("transaction-type").disabled=false;
  $("transaction-account").disabled=false;
  $("transaction-date").value=localDateString();
  purchaseAmountAuto=true;
  setPurchaseItems([], { autoAmount: true });
  setPurchaseItemsVisibility();
  $("transaction-form-panel").classList.add("hidden");
  populateTransactionCategories($("transaction-type").value);
  applyRecentTransactionDefaults();
  renderRecentTransactionDescriptionShortcuts();
  return true;
}

function startDuplicateTransaction(item) {
  if(transactionSaveInFlight) return false;
  if(!item||item.is_voided||
    (item.transaction_type!=="income"&&item.transaction_type!=="expense")) return;
  const managed=item.transfer_id!=null||item.credit_card_payment_id!=null||item.bill_payment_id!=null||item.is_einvoice_managed===true;
  if(managed) return;
  if(!confirmDiscardTransactionForm("放棄目前內容並複製這筆紀錄")) return;

  const account=transactionAccounts.find(row=>row.id===item.account_id&&row.is_active!==false);
  if(!account) {
    notice("transaction-notice","原交易使用的帳戶已停用或不可用，請先新增收支並選擇啟用中的帳戶。","error");
    return;
  }

  resetTransactionForm();
  $("transaction-type").value=item.transaction_type;
  $("transaction-type").disabled=false;
  syncTransactionTypeSwitch();
  $("transaction-account").value=String(account.id);
  $("transaction-account").disabled=false;
  updateTransactionAmountCurrency();
  $("transaction-amount").value=String(item.amount);
  $("transaction-date").value=localDateString();
  $("transaction-description").value=item.description||"";
  // 外部編號、備註與商品明細不沿用，避免複製舊發票或舊購物內容。
  $("transaction-reference").value="";
  $("transaction-note").value="";
  populateTransactionCategories(item.transaction_type,item.category_id);
  setPurchaseItemsVisibility();

  $("transaction-form-title").textContent="複製收支（新增）";
  $("transaction-submit").textContent="新增紀錄";
  $("transaction-form-panel").classList.remove("hidden");
  $("transaction-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
  notice("transaction-notice","已帶入類型、帳戶、金額、分類與說明；日期已改為今天，請確認後再新增。","success");
}

function transactionEditCategoryLabel(categoryId) {
  if (categoryId === null || categoryId === undefined || categoryId === "") return "未指定分類";
  const option = Array.from($("transaction-category").options).find(item => item.value === String(categoryId));
  return option?.textContent || ("既有分類 #" + categoryId);
}

function transactionEditAmountLabel(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value ?? "");
  try {
    return new Intl.NumberFormat("zh-TW", {
      style: "currency",
      currency: currency || "TWD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 4
    }).format(amount);
  } catch {
    return amount.toFixed(4) + " " + (currency || "");
  }
}

function getTransactionEditReviewRows() {
  if (!editingTransactionOriginal) return [];
  const original = editingTransactionOriginal;
  const currentAmount = $("transaction-amount").value;
  const amountChanged = Number.isFinite(Number(currentAmount)) &&
    Number(currentAmount).toFixed(4) !== Number(original.amount).toFixed(4);
  const currentType = $("transaction-type").value;
  const currentDate = $("transaction-date").value;
  const currentCategoryId = $("transaction-category").value || "";
  return [
    {
      label: "金額",
      before: transactionEditAmountLabel(original.amount, original.currency_code),
      after: transactionEditAmountLabel(currentAmount, original.currency_code),
      changed: amountChanged
    },
    {
      label: "收支類型",
      before: transactionTypeLabel(original.transaction_type),
      after: transactionTypeLabel(currentType),
      changed: currentType !== original.transaction_type
    },
    {
      label: "日期",
      before: original.transaction_date,
      after: currentDate,
      changed: currentDate !== original.transaction_date
    },
    {
      label: "分類",
      before: original.category_label,
      after: transactionEditCategoryLabel(currentCategoryId),
      changed: currentCategoryId !== original.category_id
    }
  ];
}

function renderTransactionEditReview() {
  const panel = $("transaction-edit-review");
  const rowsContainer = $("transaction-edit-review-rows");
  if (!panel || !rowsContainer) return;
  if (!editingTransactionOriginal) {
    panel.classList.add("hidden");
    rowsContainer.replaceChildren();
    return;
  }

  panel.classList.remove("hidden");
  rowsContainer.replaceChildren();
  for (const row of getTransactionEditReviewRows()) {
    const item = document.createElement("div");
    item.className = "transaction-edit-review-item" + (row.changed ? " is-changed" : "");

    const label = document.createElement("span");
    label.className = "transaction-edit-review-label";
    label.textContent = row.label;

    const values = document.createElement("div");
    values.className = "transaction-edit-review-values";
    const before = document.createElement("span");
    before.className = "transaction-edit-review-before";
    before.textContent = row.before;
    const arrow = document.createElement("span");
    arrow.className = "transaction-edit-review-arrow";
    arrow.textContent = "→";
    const after = document.createElement("strong");
    after.className = "transaction-edit-review-after";
    after.textContent = row.after;

    values.append(before, arrow, after);
    item.append(label, values);
    rowsContainer.append(item);
  }
}

function startEditTransaction(item) {
  if (transactionSaveInFlight) return false;
  if (!confirmDiscardTransactionForm("放棄目前內容並改為修改其他紀錄")) return false;
  transactionFormTouched = false;
  editingTransactionId=item.id;
  clearNotice("transaction-form-notice");
  $("transaction-form-title").textContent="修改收支";
  $("transaction-submit").textContent="儲存修改";
  $("transaction-type").value=item.transaction_type;
  $("transaction-type").disabled=item.transaction_type==="opening_balance";
  syncTransactionTypeSwitch();
  $("transaction-account").value=String(item.account_id);
  $("transaction-account").disabled=true;
  updateTransactionAmountCurrency();
  $("transaction-amount").value=item.amount;
  $("transaction-date").value=transactionDateInput(item.transaction_date);
  $("transaction-description").value=item.description||"";
  $("transaction-reference").value=item.external_reference||"";
  $("transaction-note").value=item.note||"";
  setPurchaseItems(item.purchase_items||[], { autoAmount: false });
  setPurchaseItemsVisibility();
  populateTransactionCategories(item.transaction_type,item.category_id);
  editingTransactionOriginal={
    transaction_type:item.transaction_type,
    amount:String(item.amount),
    transaction_date:transactionDateInput(item.transaction_date),
    category_id:item.category_id==null?"":String(item.category_id),
    category_label:transactionEditCategoryLabel(item.category_id),
    currency_code:item.currency_code
  };
  renderRecentTransactionDescriptionShortcuts();
  renderTransactionEditReview();
  $("transaction-form-panel").classList.remove("hidden");
  $("transaction-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
  return true;
}

$("open-transactions").addEventListener("click",showTransactions);
$("close-transactions").addEventListener("click",()=>{
  if (!confirmDiscardTransactionForm("收起")) return;
  $("transactions-view").classList.add("hidden");
  resetTransactionForm();
});
function openNewTransactionForm(type=null) {
  if (!confirmDiscardTransactionForm("放棄目前內容並開始新增")) return false;
  resetTransactionForm();
  if(!transactionAccounts.length){notice("transaction-notice","請先建立至少一個啟用中的帳戶。","error");return false;}
  if(type==="expense"||type==="income")chooseTransactionType(type);
  $("transaction-form-panel").classList.remove("hidden");
  $("transaction-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
  return true;
}

$("add-transaction-button").addEventListener("click",()=>openNewTransactionForm());

const mobileTransactionQuickAdd=$("mobile-transaction-quick-add");
const transactionFormPanel=$("transaction-form-panel");
if(mobileTransactionQuickAdd&&transactionFormPanel){
  mobileTransactionQuickAdd.addEventListener("click",()=>$("add-transaction-button").click());
  const syncMobileQuickAdd=()=>mobileTransactionQuickAdd.classList.toggle("hidden",!transactionFormPanel.classList.contains("hidden"));
  if("MutationObserver" in window){
    const quickAddObserver=new MutationObserver(syncMobileQuickAdd);
    quickAddObserver.observe(transactionFormPanel,{attributes:true,attributeFilter:["class"]});
  }
  syncMobileQuickAdd();
}
const localReceiptDetails=$("local-receipt-details");
if(localReceiptDetails&&typeof window.matchMedia==="function"&&window.matchMedia("(max-width: 760px)").matches){
  localReceiptDetails.open=false;
}

$("transaction-cancel").addEventListener("click",()=>{
  if (!confirmDiscardTransactionForm("取消")) return;
  resetTransactionForm();
});
$("transaction-type").addEventListener("change",()=>{
  syncTransactionTypeSwitch();
  populateTransactionCategories($("transaction-type").value);
  applyRecentTransactionDefaults();
  renderRecentTransactionDescriptionShortcuts();
  setPurchaseItemsVisibility();
});
$("transaction-category").addEventListener("change",renderRecentTransactionCategoryShortcuts);
$("transaction-type-switch")?.querySelectorAll("[data-transaction-type-choice]").forEach((button)=>{
  button.addEventListener("click",()=>chooseTransactionType(button.dataset.transactionTypeChoice));
});
$("transaction-account").addEventListener("change",updateTransactionAmountCurrency);
$("purchase-item-add").addEventListener("click",()=>{
  if($("transaction-type").value!=="expense")return;
  addPurchaseItemRow();
  $("purchase-items-list").lastElementChild?.scrollIntoView({behavior:"smooth",block:"nearest"});
});
$("purchase-items-apply-total").addEventListener("click",()=>{
  const total = Array.from($("purchase-items-list").children).reduce((sum,row)=>{
    const quantity=Number(row.querySelector('[data-field="quantity"]').value);
    const price=Number(row.querySelector('[data-field="unit_price"]').value);
    const name=row.querySelector('[data-field="item_name"]').value.trim();
    return name&&Number.isFinite(quantity)&&quantity>0&&Number.isFinite(price)&&price>=0
      ? sum+quantity*price : sum;
  },0);
  if(!$("purchase-items-list").children.length){
    notice("transaction-notice","請先新增商品明細。","error");
    return;
  }
  $("transaction-amount").value=total.toFixed(4);
  purchaseAmountAuto=false;
}); 
$("transaction-amount").addEventListener("input",()=>{purchaseAmountAuto=false;});
$("apply-transaction-filters").addEventListener("click",()=>loadTransactions());
$("clear-transaction-filters").addEventListener("click",clearTransactionFilters);
$("transaction-search-submit").addEventListener("click",()=>loadTransactions());
$("transaction-search").addEventListener("keydown",(event)=>{
  if(event.key==="Enter") {
    event.preventDefault();
    loadTransactions();
  }
});
$("transaction-search-clear").addEventListener("click",()=>{
  $("transaction-search").value="";
  loadTransactions();
  $("transaction-search").focus();
});
$("transaction-sort").addEventListener("change",()=>loadTransactions());
$("load-more-transactions").addEventListener("click",loadMoreTransactions);
document.querySelectorAll("[data-transaction-range]").forEach((button)=>{
  button.addEventListener("click",()=>applyTransactionQuickRange(button.dataset.transactionRange));
});
document.querySelectorAll("[data-transaction-type-filter]").forEach((button)=>{
  button.addEventListener("click",()=>applyTransactionQuickType(button.dataset.transactionTypeFilter));
});
$("transaction-filter-type").addEventListener("change",()=>loadTransactions());
$("transaction-filter-account").addEventListener("change",()=>loadTransactions());
$("transaction-include-voided").addEventListener("change",()=>loadTransactions());
$("transaction-filter-start").addEventListener("change",()=>{
  setTransactionQuickRangeSelection("");
  loadTransactions();
});
$("transaction-filter-end").addEventListener("change",()=>{
  setTransactionQuickRangeSelection("");
  loadTransactions();
});
$("transaction-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if (transactionSaveInFlight) {
    notice("transaction-form-notice", "收支紀錄正在儲存，請勿重複送出。", "error");
    return;
  }
  if (Object.values(financialFormSaveState).some(Boolean)) {
    notice("transaction-form-notice", "另一筆帳務操作正在儲存，請完成後再送出。", "error");
    return;
  }
  transactionSaveInFlight = true;
  setTransactionFormSavingState(true);
  clearNotice("transaction-notice");
  clearNotice("transaction-form-notice");
  try {
    const account=transactionAccounts.find(row=>row.id===Number($("transaction-account").value));
    if(!account)throw new Error("請選擇有效帳戶。");
    const type=$("transaction-type").value;
    const categoryId=$("transaction-category").value;
    const wasEditing=Boolean(editingTransactionId);
    const savedTransactionId=wasEditing?Number(editingTransactionId):null;
    const payload={
      transaction_type:type,
      amount:$("transaction-amount").value,
      currency_code:account.currency_code,
      transaction_date:new Date($("transaction-date").value+"T12:00:00").toISOString(),
      description:$("transaction-description").value.trim()||null,
      category_id:categoryId?Number(categoryId):null,
      external_reference:$("transaction-reference").value.trim()||null,
      note:$("transaction-note").value.trim()||null,
      purchase_items:type==="expense"?readPurchaseItems():[]
    };
    if(wasEditing) {
      const importantChanges=getTransactionEditReviewRows().filter(row=>row.changed);
      if(importantChanges.length) {
        const confirmation=[
          "即將修改以下重要欄位：",
          ...importantChanges.map(row=>row.label+"："+row.before+" → "+row.after),
          "",
          "儲存後會更新這筆收支紀錄，並留下稽核紀錄。",
          "按「確定」繼續；按「取消」不會儲存。"
        ].join("\n");
        if(!window.confirm(confirmation))return;
      }
      delete payload.currency_code;
      await api("/transactions/"+editingTransactionId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      payload.account_id=account.id;
      await api("/transactions?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
      // Persist only after a successful create; preferences are isolated by family
      // and transaction type and never change the saved accounting record.
      rememberRecentTransactionDefaults(account.id, type, categoryId, payload.description);
    }
    // The API has confirmed the write. Restore control states before resetting,
    // so the new form does not inherit edit-mode disabled states.
    setTransactionFormSavingState(false);
    resetTransactionForm({ afterSave: true });
    const refreshed=await loadTransactions();
    await loadAccounts();
    let successMessage;
    if (refreshed && wasEditing) {
      successMessage = "收支紀錄 #" + savedTransactionId + " 已成功更新。";
      if (!focusUpdatedTransaction(savedTransactionId)) {
        successMessage += " 但目前清單未顯示此筆紀錄，可能受篩選條件或載入筆數影響；可清除篩選或載入更多紀錄查看。";
      }
    } else if (refreshed) {
      successMessage = "收支紀錄已新增。";
    } else if (wasEditing) {
      successMessage = "收支紀錄 #" + savedTransactionId + " 已成功更新，但清單重新載入失敗，請重新整理。";
    } else {
      successMessage = "資料已儲存，但收支清單重新載入失敗，請重新整理。";
    }
    notice("transaction-notice",successMessage,refreshed?"success":"error");
  } catch(error) {
    const failedWhileEditing=Boolean(editingTransactionId);
    const message=(failedWhileEditing?"修改未成功，原紀錄沒有變更。":"新增未成功。")+" "+error.message;
    $("transaction-form-panel").classList.remove("hidden");
    notice("transaction-form-notice",message,"error");
    notice("transaction-notice",message,"error");
    $("transaction-form-notice").scrollIntoView({behavior:"smooth",block:"center"});
  } finally {
    transactionSaveInFlight = false;
    setTransactionFormSavingState(false);
  }
});

async function voidTransaction(item, button=null) {
  if(button?.disabled)return;
  const account=transactionAccounts.find(row=>row.id===item.account_id);
  const confirmation=[
    "請再次確認是否作廢以下紀錄：",
    "類型："+transactionTypeLabel(item.transaction_type),
    "日期："+transactionDateInput(item.transaction_date),
    "說明："+(item.description||"（未填寫）"),
    "金額："+money(item.amount,item.currency_code),
    "帳戶："+(account?account.name:"帳戶 #"+item.account_id),
    "",
    "作廢後，這筆紀錄將不再計入有效帳戶餘額與收支摘要。",
    "歷史資料與稽核紀錄仍會保留；此操作無法直接復原。",
    "",
    "按「確定」才會作廢；按「取消」不會變更資料。"
  ].join("\n");
  if(!window.confirm(confirmation))return;

  if(button) {
    button.disabled=true;
    button.textContent="處理中…";
  }
  try {
    await api("/transactions/"+item.id+"?family_id="+selectedFamilyId,{method:"DELETE"});
    const refreshed=await loadTransactions();
    await loadAccounts();
    notice("transaction-notice",refreshed?"收支紀錄已作廢，歷史資料仍會保留。":"已完成作廢，但收支清單重新載入失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("transaction-notice",error.message,"error");
  } finally {
    if(button) {
      button.disabled=false;
      button.textContent="作廢…";
    }
  }
}


// --------------------------------------------------
// G-02-04：帳戶轉帳管理
// --------------------------------------------------
let editingTransferId = null;
let transferRows = [];
let transferAccounts = [];

function transferDateInput(value) {
  if (!value) return localDateString();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return localDateString();
  return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}

function transferDateTime(value) {
  return value ? value+"T12:00:00+08:00" : "";
}

function transferFilterDateTime(value, endOfDay=false) {
  return value ? value+(endOfDay?"T23:59:59+08:00":"T00:00:00+08:00") : "";
}

function transferAccountLabel(account) {
  return account.name+" · "+account.currency_code;
}

function transferEligibleAccounts() {
  return transferAccounts.filter(account=>account.is_active!==false);
}

function populateTransferAccountSelects(preferred={}) {
  const eligible=transferEligibleAccounts();
  const from=$("transfer-from-account");
  const to=$("transfer-to-account");
  const fee=$("transfer-fee-account");
  const filter=$("transfer-filter-account");
  const previous={from:preferred.from??from.value,to:preferred.to??to.value,fee:preferred.fee??fee.value,filter:filter.value};
  from.replaceChildren();
  to.replaceChildren();
  fee.replaceChildren(new Option("不指定（無手續費時）",""));
  filter.replaceChildren(new Option("全部帳戶",""));
  for(const account of eligible) {
    const label=transferAccountLabel(account);
    from.add(new Option(label,String(account.id)));
    filter.add(new Option(label,String(account.id)));
  }
  const source=eligible.find(account=>account.id===Number(previous.from))||eligible[0]||null;
  if(source)from.value=String(source.id);
  const currency=source?.currency_code;
  for(const account of eligible.filter(item=>item.currency_code===currency)) {
    to.add(new Option(transferAccountLabel(account),String(account.id)));
    fee.add(new Option(transferAccountLabel(account),String(account.id)));
  }
  if(previous.to && [...to.options].some(option=>option.value===String(previous.to)))to.value=String(previous.to);
  if(previous.fee && [...fee.options].some(option=>option.value===String(previous.fee)))fee.value=String(previous.fee);
  if(previous.filter && [...filter.options].some(option=>option.value===String(previous.filter)))filter.value=String(previous.filter);
  updateTransferCurrencyHint();
}

function updateTransferCurrencyHint() {
  const source=transferAccounts.find(account=>account.id===Number($("transfer-from-account").value));
  $("transfer-currency-hint").textContent=source
    ?"轉帳幣別："+source.currency_code+"。轉入帳戶與手續費扣款帳戶必須使用相同幣別。"
    :"請先建立至少兩個啟用中的同幣別帳戶。";
}

async function loadTransferSupportData() {
  const result=await api("/accounts?family_id="+selectedFamilyId);
  transferAccounts=result.accounts||[];
  populateTransferAccountSelects();
}

function transferQuery() {
  const params=new URLSearchParams({family_id:String(selectedFamilyId),limit:"200"});
  const account=$("transfer-filter-account").value;
  const start=$("transfer-filter-start").value;
  const end=$("transfer-filter-end").value;
  if(account)params.set("account_id",account);
  if(start)params.set("start_date",transferFilterDateTime(start));
  if(end)params.set("end_date",transferFilterDateTime(end,true));
  if($("transfer-include-voided").checked)params.set("include_voided","true");
  return params.toString();
}

function renderTransfers() {
  const list=$("transfers-list");
  list.replaceChildren();
  $("transfers-count").textContent=transferRows.length+" 筆轉帳";
  $("transfers-empty").classList.toggle("hidden",transferRows.length!==0);
  for(const item of transferRows) {
    const from=transferAccounts.find(account=>account.id===item.from_account_id);
    const to=transferAccounts.find(account=>account.id===item.to_account_id);
    const feeAccount=transferAccounts.find(account=>account.id===item.fee_account_id);
    const card=document.createElement("article");
    card.className="transaction-card"+(item.is_voided?" transaction-voided":"");
    const top=document.createElement("div");
    top.className="transaction-card-top";
    const main=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=item.description||"帳戶轉帳";
    const meta=document.createElement("p");
    meta.className="muted tiny";
    meta.textContent=[transferDateInput(item.transfer_date),(from?.name||"帳戶 #"+item.from_account_id)+" → "+(to?.name||"帳戶 #"+item.to_account_id)].join(" · ");
    main.append(title,meta);
    const amount=document.createElement("strong");
    amount.className="transaction-amount";
    amount.textContent=money(item.amount,item.currency_code);
    top.append(main,amount);
    card.append(top);
    const details=document.createElement("p");
    details.className="tiny muted";
    details.textContent="手續費："+money(item.fee_amount||0,item.currency_code)+(Number(item.fee_amount||0)>0?" · 扣款帳戶："+(feeAccount?.name||"帳戶 #"+item.fee_account_id):"");
    card.append(details);
    if(item.is_voided) {
      const status=document.createElement("span");
      status.className="transaction-status";
      status.textContent="已作廢";
      card.append(status);
    } else {
      const actions=document.createElement("div");
      actions.className="account-actions";
      const edit=document.createElement("button");
      edit.type="button";edit.className="secondary small";edit.textContent="修改";
      edit.addEventListener("click",()=>startEditTransfer(item));
      const voidButton=document.createElement("button");
      voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢";
      voidButton.addEventListener("click",()=>voidTransfer(item,voidButton));
      actions.append(edit,voidButton);
      card.append(actions);
    }
    list.append(card);
  }
}

async function loadTransfers() {
  if(!selectedFamilyId)return false;
  if (!validateDateRange("transfer-filter-start","transfer-filter-end","transfer-notice","轉帳紀錄")) return false;
  clearNotice("transfer-notice");
  $("transfers-loading").classList.remove("hidden");
  try {
    const result=await api("/transfers?"+transferQuery());
    transferRows=result.transfers||[];
    renderTransfers();
    return true;
  } catch(error) {
    notice("transfer-notice","轉帳紀錄載入失敗："+error.message,"error");
    return false;
  } finally {
    $("transfers-loading").classList.add("hidden");
  }
}

async function showTransfers() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理轉帳。","error");return;}
  $("transfers-view").classList.remove("hidden");
  $("transfers-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadTransferSupportData();
    await loadTransfers();
  } catch(error) {
    notice("transfer-notice","轉帳管理初始化失敗："+error.message,"error");
  }
}

function resetTransferForm({afterSave=false}={}) {
  if(financialFormSaveState.transfer&&!afterSave) {
    notice("transfer-notice","轉帳正在儲存，完成前無法清除表單。","error");
    return false;
  }
  editingTransferId=null;
  $("transfer-form").reset();
  $("transfer-form-title").textContent="新增轉帳";
  $("transfer-submit").textContent="新增轉帳";
  $("transfer-date").value=localDateString();
  $("transfer-fee-amount").value="0";
  $("transfer-form-panel").classList.add("hidden");
  populateTransferAccountSelects();
  return true;
}

function startEditTransfer(item) {
  if(financialOperationInFlight()) {
    notice("transfer-notice","另一筆帳務操作正在處理，請完成後再修改轉帳。","error");
    return;
  }
  editingTransferId=item.id;
  $("transfer-form-title").textContent="修改轉帳";
  $("transfer-submit").textContent="儲存修改";
  populateTransferAccountSelects({from:item.from_account_id,to:item.to_account_id,fee:item.fee_account_id});
  $("transfer-from-account").value=String(item.from_account_id);
  populateTransferAccountSelects({from:item.from_account_id,to:item.to_account_id,fee:item.fee_account_id});
  $("transfer-to-account").value=String(item.to_account_id);
  $("transfer-amount").value=item.amount;
  $("transfer-date").value=transferDateInput(item.transfer_date);
  $("transfer-fee-amount").value=item.fee_amount||0;
  $("transfer-fee-account").value=item.fee_account_id?String(item.fee_account_id):"";
  $("transfer-description").value=item.description||"";
  $("transfer-note").value=item.note||"";
  $("transfer-form-panel").classList.remove("hidden");
  $("transfer-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

$("open-transfers").addEventListener("click",showTransfers);
$("close-transfers").addEventListener("click",()=>{
  if(financialFormSaveState.transfer) {
    notice("transfer-notice","轉帳正在處理，完成前無法收起此頁。","error");
    return;
  }
  $("transfers-view").classList.add("hidden");
  resetTransferForm();
});
$("add-transfer-button").addEventListener("click",()=>{
  if(financialOperationInFlight()) {
    notice("transfer-notice","另一筆帳務操作正在處理，請完成後再新增轉帳。","error");
    return;
  }
  resetTransferForm();
  if(transferEligibleAccounts().length<2) {
    notice("transfer-notice","請先建立至少兩個啟用中的同幣別帳戶。","error");
    return;
  }
  $("transfer-form-panel").classList.remove("hidden");
  $("transfer-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
});
$("transfer-cancel").addEventListener("click",resetTransferForm);
$("transfer-from-account").addEventListener("change",()=>{
  const from=$("transfer-from-account").value;
  populateTransferAccountSelects({from,to:"",fee:""});
});
$("transfer-fee-amount").addEventListener("input",()=>{
  if(Number($("transfer-fee-amount").value||0)<=0)$("transfer-fee-account").value="";
});
$("apply-transfer-filters").addEventListener("click",loadTransfers);
$("transfer-filter-account").addEventListener("change",loadTransfers);
$("transfer-include-voided").addEventListener("change",loadTransfers);
$("transfer-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(financialOperationInFlight()) {
    notice("transfer-notice","目前有一筆帳務操作正在儲存，請勿重複送出。","error");
    return;
  }
  financialFormSaveState.transfer=true;
  setFinancialFormSavingState("transfer-form","transfer-submit",true,editingTransferId?"修改儲存中…":"新增儲存中…",null,["close-transfers","add-transfer-button"]);
  clearNotice("transfer-notice");
  const wasEditing=Boolean(editingTransferId);
  try {
    const from=transferAccounts.find(account=>account.id===Number($("transfer-from-account").value));
    const to=transferAccounts.find(account=>account.id===Number($("transfer-to-account").value));
    const fee=Number($("transfer-fee-amount").value||0);
    const feeAccountId=$("transfer-fee-account").value;
    if(!from||!to)throw new Error("請選擇有效的轉出與轉入帳戶。");
    if(from.id===to.id)throw new Error("轉出帳戶與轉入帳戶不可相同。");
    if(from.currency_code!==to.currency_code)throw new Error("轉出與轉入帳戶幣別必須相同。");
    if(fee>0&&!feeAccountId)throw new Error("有手續費時必須指定扣款帳戶。");
    const feeAccount=feeAccountId?transferAccounts.find(account=>account.id===Number(feeAccountId)):null;
    if(fee>0&&(!feeAccount||feeAccount.currency_code!==from.currency_code))throw new Error("手續費扣款帳戶幣別必須與轉帳一致。");
    const payload={
      from_account_id:from.id,
      to_account_id:to.id,
      amount:$("transfer-amount").value,
      currency_code:from.currency_code,
      transfer_date:transferDateTime($("transfer-date").value),
      description:$("transfer-description").value.trim(),
      fee_amount:String(fee),
      fee_account_id:fee>0?Number(feeAccountId):null,
      note:$("transfer-note").value.trim()||null
    };
    if(wasEditing) {
      await api("/transfers/"+editingTransferId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      await api("/transfers?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    resetTransferForm({afterSave:true});
    const transferRefreshed=await loadTransfers();
    const accountsRefreshed=await loadAccounts();
    const refreshed=transferRefreshed&&accountsRefreshed;
    notice("transfer-notice",refreshed?(wasEditing?"轉帳紀錄已更新，兩端交易明細已同步。":"轉帳已新增，兩端交易明細已建立。"):"資料已儲存，但轉帳或帳戶清單更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("transfer-notice",error.message,"error");
  } finally {
    financialFormSaveState.transfer=false;
    setFinancialFormSavingState("transfer-form","transfer-submit",false,null,editingTransferId?"儲存修改":"新增轉帳",["close-transfers","add-transfer-button"]);
  }
});

async function voidTransfer(item,button) {
  if(financialOperationInFlight()) {
    notice("transfer-notice","另一筆帳務操作正在處理，請完成後再作廢轉帳。","error");
    return;
  }
  if(!window.confirm("確定要作廢這筆帳戶轉帳？系統會一併作廢轉出、轉入及手續費交易，並保留歷史資料。"))return;
  financialFormSaveState.transfer=true;
  setFinancialActionButtonBusyState(button,true,"作廢中…");
  try {
    await api("/transfers/"+item.id+"?family_id="+selectedFamilyId,{method:"DELETE"});
    const transferRefreshed=await loadTransfers();
    const accountsRefreshed=await loadAccounts();
    const refreshed=transferRefreshed&&accountsRefreshed;
    notice("transfer-notice",refreshed?"轉帳及相關交易已作廢，歷史資料仍會保留。":"已完成作廢，但轉帳或帳戶清單更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("transfer-notice",error.message,"error");
  } finally {
    financialFormSaveState.transfer=false;
    setFinancialActionButtonBusyState(button,false);
  }
}


// --------------------------------------------------
// G-02-05：信用卡繳款管理
// --------------------------------------------------
let editingCreditCardPaymentId = null;
let creditCardPaymentRows = [];
let creditCardPaymentAccounts = [];

function paymentDateInput(value) {
  if (!value) return localDateString();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return localDateString();
  return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}

function paymentDateTime(value, endOfDay=false) {
  return value ? value+(endOfDay ? "T23:59:59+08:00" : "T12:00:00+08:00") : "";
}

function paymentAccountLabel(account) {
  return account.name+" · "+account.currency_code;
}

function paymentSourceAccounts() {
  return creditCardPaymentAccounts.filter(account=>["bank","cash","e_wallet"].includes(account.account_type)&&account.is_active!==false);
}

function paymentCardAccounts() {
  return creditCardPaymentAccounts.filter(account=>account.account_type==="credit_card"&&account.is_active!==false);
}

function populateCreditCardPaymentAccounts(preferred={}) {
  const source=$("credit-payment-source");
  const card=$("credit-payment-card");
  const filter=$("credit-payment-filter-account");
  const previous={source:preferred.source??source.value,card:preferred.card??card.value,filter:filter.value};
  source.replaceChildren();
  card.replaceChildren();
  filter.replaceChildren(new Option("全部帳戶",""));
  for(const account of creditCardPaymentAccounts) filter.add(new Option(paymentAccountLabel(account),String(account.id)));
  for(const account of paymentSourceAccounts()) source.add(new Option(paymentAccountLabel(account),String(account.id)));
  for(const account of paymentCardAccounts()) card.add(new Option(paymentAccountLabel(account),String(account.id)));
  if(previous.source&&[...source.options].some(option=>option.value===String(previous.source)))source.value=String(previous.source);
  if(previous.card&&[...card.options].some(option=>option.value===String(previous.card)))card.value=String(previous.card);
  if(previous.filter&&[...filter.options].some(option=>option.value===String(previous.filter)))filter.value=String(previous.filter);
  updateCreditPaymentCurrencyHint();
}

function updateCreditPaymentCurrencyHint() {
  const source=creditCardPaymentAccounts.find(account=>account.id===Number($("credit-payment-source").value));
  const card=creditCardPaymentAccounts.find(account=>account.id===Number($("credit-payment-card").value));
  $("credit-payment-currency-hint").textContent=source&&card
    ? "繳款幣別："+source.currency_code+"。來源帳戶與信用卡帳戶必須使用相同幣別。"
    : "請先建立可扣款的銀行／現金／電子支付帳戶，以及信用卡帳戶。";
}

async function loadCreditCardPaymentSupportData() {
  const result=await api("/accounts?family_id="+selectedFamilyId);
  creditCardPaymentAccounts=result.accounts||[];
  populateCreditCardPaymentAccounts();
}

function creditCardPaymentQuery() {
  const params=new URLSearchParams({family_id:String(selectedFamilyId),limit:"200"});
  const account=$("credit-payment-filter-account").value;
  const start=$("credit-payment-filter-start").value;
  const end=$("credit-payment-filter-end").value;
  if(account)params.set("account_id",account);
  if(start)params.set("start_date",paymentDateTime(start));
  if(end)params.set("end_date",paymentDateTime(end,true));
  if($("credit-payment-include-voided").checked)params.set("include_voided","true");
  return params.toString();
}

function renderCreditCardPayments() {
  const list=$("credit-card-payments-list");
  list.replaceChildren();
  $("credit-card-payments-count").textContent=creditCardPaymentRows.length+" 筆繳款";
  $("credit-card-payments-empty").classList.toggle("hidden",creditCardPaymentRows.length!==0);
  for(const item of creditCardPaymentRows) {
    const source=creditCardPaymentAccounts.find(account=>account.id===item.from_account_id);
    const cardAccount=creditCardPaymentAccounts.find(account=>account.id===item.credit_card_account_id);
    const card=document.createElement("article");
    card.className="transaction-card"+(item.is_voided?" transaction-voided":"");
    const top=document.createElement("div");
    top.className="transaction-card-top";
    const main=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=item.description||"信用卡繳款";
    const meta=document.createElement("p");
    meta.className="muted tiny";
    meta.textContent=[paymentDateInput(item.payment_date),(source?.name||"來源帳戶 #"+item.from_account_id)+" → "+(cardAccount?.name||"信用卡 #"+item.credit_card_account_id)].join(" · ");
    main.append(title,meta);
    const amount=document.createElement("strong");
    amount.className="transaction-amount expense";
    amount.textContent=money(item.amount,item.currency_code);
    top.append(main,amount);
    card.append(top);
    if(item.note) {
      const note=document.createElement("p");
      note.className="tiny muted transfer-card-details";
      note.textContent="備註："+item.note;
      card.append(note);
    }
    if(item.is_voided) {
      const status=document.createElement("span");
      status.className="transaction-status";
      status.textContent="已作廢";
      card.append(status);
    } else {
      const actions=document.createElement("div");
      actions.className="account-actions";
      const edit=document.createElement("button");
      edit.type="button";edit.className="secondary small";edit.textContent="修改";
      edit.addEventListener("click",()=>startEditCreditCardPayment(item));
      const voidButton=document.createElement("button");
      voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢";
      voidButton.addEventListener("click",()=>voidCreditCardPayment(item,voidButton));
      actions.append(edit,voidButton);
      card.append(actions);
    }
    list.append(card);
  }
}

async function loadCreditCardPayments() {
  if(!selectedFamilyId)return false;
  if (!validateDateRange("credit-payment-filter-start","credit-payment-filter-end","credit-payment-notice","信用卡繳款")) return false;
  clearNotice("credit-payment-notice");
  $("credit-card-payments-loading").classList.remove("hidden");
  try {
    const result=await api("/credit-card-payments?"+creditCardPaymentQuery());
    creditCardPaymentRows=result.payments||[];
    renderCreditCardPayments();
    return true;
  } catch(error) {
    notice("credit-payment-notice","信用卡繳款清單載入失敗："+error.message,"error");
    return false;
  } finally {
    $("credit-card-payments-loading").classList.add("hidden");
  }
}

async function showCreditCardPayments() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理信用卡繳款。","error");return;}
  $("credit-card-payments-view").classList.remove("hidden");
  $("credit-card-payments-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadCreditCardPaymentSupportData();
    await loadCreditCardPayments();
  } catch(error) {
    notice("credit-payment-notice","信用卡繳款管理初始化失敗："+error.message,"error");
  }
}

function resetCreditCardPaymentForm({afterSave=false}={}) {
  if(financialFormSaveState.creditCardPayment&&!afterSave) {
    notice("credit-payment-notice","信用卡繳款正在儲存，完成前無法清除表單。","error");
    return false;
  }
  editingCreditCardPaymentId=null;
  $("credit-payment-form").reset();
  $("credit-payment-optional-fields").open=false;
  $("credit-payment-form-title").textContent="新增信用卡繳款";
  $("credit-payment-submit").textContent="新增繳款";
  $("credit-payment-source").disabled=false;
  $("credit-payment-card").disabled=false;
  $("credit-payment-date").value=localDateString();
  $("credit-payment-form-panel").classList.add("hidden");
  populateCreditCardPaymentAccounts();
  return true;
}

function startEditCreditCardPayment(item) {
  if(financialOperationInFlight()) {
    notice("credit-payment-notice","另一筆帳務操作正在處理，請完成後再修改繳款。","error");
    return;
  }
  editingCreditCardPaymentId=item.id;
  $("credit-payment-form-title").textContent="修改信用卡繳款";
  $("credit-payment-submit").textContent="儲存修改";
  populateCreditCardPaymentAccounts({source:item.from_account_id,card:item.credit_card_account_id});
  $("credit-payment-source").value=String(item.from_account_id);
  $("credit-payment-card").value=String(item.credit_card_account_id);
  $("credit-payment-source").disabled=true;
  $("credit-payment-card").disabled=true;
  $("credit-payment-amount").value=item.amount;
  $("credit-payment-date").value=paymentDateInput(item.payment_date);
  $("credit-payment-description").value=item.description||"";
  $("credit-payment-note").value=item.note||"";
  $("credit-payment-optional-fields").open=Boolean(String(item.note||"").trim());
  $("credit-payment-form-panel").classList.remove("hidden");
  $("credit-payment-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

$("open-credit-card-payments").addEventListener("click",showCreditCardPayments);
$("close-credit-card-payments").addEventListener("click",()=>{
  if(financialFormSaveState.creditCardPayment) {
    notice("credit-payment-notice","信用卡繳款正在處理，完成前無法收起此頁。","error");
    return;
  }
  $("credit-card-payments-view").classList.add("hidden");
  resetCreditCardPaymentForm();
});
$("add-credit-payment-button").addEventListener("click",()=>{
  if(financialOperationInFlight()) {
    notice("credit-payment-notice","另一筆帳務操作正在處理，請完成後再新增信用卡繳款。","error");
    return;
  }
  resetCreditCardPaymentForm();
  if(!paymentSourceAccounts().length||!paymentCardAccounts().length) {
    notice("credit-payment-notice","請先建立至少一個銀行／現金／電子支付帳戶及一個信用卡帳戶。","error");
    return;
  }
  $("credit-payment-form-panel").classList.remove("hidden");
  $("credit-payment-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
});
$("credit-payment-cancel").addEventListener("click",resetCreditCardPaymentForm);
$("credit-payment-source").addEventListener("change",updateCreditPaymentCurrencyHint);
$("credit-payment-card").addEventListener("change",updateCreditPaymentCurrencyHint);
$("apply-credit-payment-filters").addEventListener("click",loadCreditCardPayments);
$("credit-payment-filter-account").addEventListener("change",loadCreditCardPayments);
$("credit-payment-include-voided").addEventListener("change",loadCreditCardPayments);
$("credit-payment-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(financialOperationInFlight()) {
    notice("credit-payment-notice","目前有一筆帳務操作正在儲存，請勿重複送出。","error");
    return;
  }
  financialFormSaveState.creditCardPayment=true;
  setFinancialFormSavingState("credit-payment-form","credit-payment-submit",true,editingCreditCardPaymentId?"修改儲存中…":"新增繳款中…",null,["close-credit-card-payments","add-credit-payment-button"]);
  clearNotice("credit-payment-notice");
  const wasEditing=Boolean(editingCreditCardPaymentId);
  try {
    const source=creditCardPaymentAccounts.find(account=>account.id===Number($("credit-payment-source").value));
    const card=creditCardPaymentAccounts.find(account=>account.id===Number($("credit-payment-card").value));
    if(!source||!card)throw new Error("請選擇有效的扣款帳戶及信用卡帳戶。");
    if(source.id===card.id)throw new Error("扣款帳戶不可與信用卡帳戶相同。");
    if(source.currency_code!==card.currency_code)throw new Error("扣款帳戶與信用卡帳戶幣別必須相同。");
    const payload={
      amount:$("credit-payment-amount").value,
      payment_date:paymentDateTime($("credit-payment-date").value),
      description:$("credit-payment-description").value.trim()||null,
      note:$("credit-payment-note").value.trim()||null
    };
    if(wasEditing) {
      await api("/credit-card-payments/"+editingCreditCardPaymentId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      payload.from_account_id=source.id;
      payload.credit_card_account_id=card.id;
      payload.currency_code=source.currency_code;
      await api("/credit-card-payments?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    // Restore the original edit-mode selector state before reset re-enables both selectors.
    setFinancialFormSavingState("credit-payment-form","credit-payment-submit",false,null,wasEditing?"儲存修改":"新增繳款",["close-credit-card-payments","add-credit-payment-button"]);
    resetCreditCardPaymentForm({afterSave:true});
    const paymentRefreshed=await loadCreditCardPayments();
    const accountsRefreshed=await loadAccounts();
    const refreshed=paymentRefreshed&&accountsRefreshed;
    notice("credit-payment-notice",refreshed?(wasEditing?"信用卡繳款已更新，來源帳戶與信用卡交易明細已同步。":"信用卡繳款已新增，系統已同步兩端帳戶交易。"):"資料已儲存，但繳款或帳戶清單更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("credit-payment-notice",error.message,"error");
  } finally {
    financialFormSaveState.creditCardPayment=false;
    setFinancialFormSavingState("credit-payment-form","credit-payment-submit",false,null,editingCreditCardPaymentId?"儲存修改":"新增繳款",["close-credit-card-payments","add-credit-payment-button"]);
  }
});

async function voidCreditCardPayment(item,button) {
  if(financialOperationInFlight()) {
    notice("credit-payment-notice","另一筆帳務操作正在處理，請完成後再作廢信用卡繳款。","error");
    return;
  }
  if(!window.confirm("確定要作廢這筆信用卡繳款？系統會一併作廢來源帳戶及信用卡交易，並保留歷史紀錄。"))return;
  financialFormSaveState.creditCardPayment=true;
  setFinancialActionButtonBusyState(button,true,"作廢中…");
  try {
    await api("/credit-card-payments/"+item.id+"?family_id="+selectedFamilyId,{method:"DELETE"});
    const paymentRefreshed=await loadCreditCardPayments();
    const accountsRefreshed=await loadAccounts();
    const refreshed=paymentRefreshed&&accountsRefreshed;
    notice("credit-payment-notice",refreshed?"信用卡繳款及相關交易已作廢，歷史資料仍會保留。":"已完成作廢，但繳款或帳戶清單更新失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("credit-payment-notice",error.message,"error");
  } finally {
    financialFormSaveState.creditCardPayment=false;
    setFinancialActionButtonBusyState(button,false);
  }
}


// --------------------------------------------------
// G-02-06：家庭帳單管理
// --------------------------------------------------
let billRows=[];
let billCategories=[];
let editingBillId=null;
let editingBillPaymentHistory=false;

function billDateInput(value) {
  if(!value)return "";
  return String(value).slice(0,10);
}

function billStatusLabel(status) {
  return ({unpaid:"未繳",partially_paid:"部分付款",paid:"已繳清",overdue:"已逾期",voided:"已作廢"})[status]||status;
}

function billStatusClass(status) {
  return status==="paid"?"bill-status-paid":status==="overdue"?"bill-status-overdue":status==="voided"?"bill-status-voided":"bill-status-open";
}

function billTotalValue(item) {
  return Number(item.original_amount||0)+Number(item.tax_amount||0)-Number(item.discount_amount||0);
}

function populateBillCategories(selectedId=null) {
  const select=$("bill-category");
  select.replaceChildren(new Option("未指定分類",""));
  for(const category of billCategories)select.add(new Option(category.name,String(category.id)));
  if(selectedId!==null&&selectedId!==undefined) {
    if(!billCategories.some(item=>item.id===Number(selectedId)))select.add(new Option("既有分類 #"+selectedId,String(selectedId)));
    select.value=String(selectedId);
  }
}

async function loadBillSupportData() {
  const result=await api("/categories?family_id="+selectedFamilyId+"&category_type=expense").catch(()=>({categories:[]}));
  billCategories=(result.categories||[]).filter(item=>item.is_active!==false);
  populateBillCategories();
}

function billQuery() {
  const params=new URLSearchParams({family_id:String(selectedFamilyId),limit:"200"});
  const start=$("bill-filter-start").value;
  const end=$("bill-filter-end").value;
  if(start)params.set("start_date",start);
  if(end)params.set("end_date",end);
  if($("bill-include-voided").checked)params.set("include_voided","true");
  return params.toString();
}

function renderBills() {
  const list=$("bills-list");
  list.replaceChildren();
  $("bills-count").textContent=billRows.length+" 張帳單";
  $("bills-empty").classList.toggle("hidden",billRows.length!==0);
  for(const item of billRows) {
    const category=billCategories.find(row=>row.id===item.category_id);
    const card=document.createElement("article");
    card.className="bill-card"+(item.is_voided?" bill-card-voided":"");
    const top=document.createElement("div");
    top.className="bill-card-top";
    const main=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=item.title;
    const meta=document.createElement("p");
    meta.className="muted tiny";
    meta.textContent=[item.bill_number?"帳單編號 "+item.bill_number:null,"帳單日 "+billDateInput(item.bill_date),item.due_date?"到期 "+billDateInput(item.due_date):null,category?.name||"未分類"].filter(Boolean).join(" · ");
    main.append(title,meta);
    const amountWrap=document.createElement("div");
    amountWrap.className="bill-amount-wrap";
    const total=document.createElement("strong");
    total.className="bill-total";
    total.textContent=money(item.total_amount,item.currency_code);
    const remaining=document.createElement("span");
    remaining.className="tiny muted";
    remaining.textContent=item.status==="voided"?"已作廢":"未付 "+money(item.remaining_amount,item.currency_code);
    amountWrap.append(total,remaining);
    top.append(main,amountWrap);
    card.append(top);
    const detail=document.createElement("div");
    detail.className="bill-card-details";
    const paid=document.createElement("span");
    paid.textContent="已付 "+money(item.paid_amount,item.currency_code);
    const status=document.createElement("span");
    status.className="bill-status "+billStatusClass(item.status);
    status.textContent=billStatusLabel(item.status);
    detail.append(paid,status);
    card.append(detail);
    if(item.note) {
      const note=document.createElement("p");
      note.className="tiny muted";
      note.textContent="備註："+item.note;
      card.append(note);
    }
    if(item.is_voided) {
      if(item.void_reason) {
        const reason=document.createElement("p");
        reason.className="tiny muted";
        reason.textContent="作廢原因："+item.void_reason;
        card.append(reason);
      }
    } else {
      const actions=document.createElement("div");
      actions.className="account-actions";
      const payments=document.createElement("button");
      payments.type="button";payments.className="secondary small";payments.textContent="付款／退款";
      payments.addEventListener("click",()=>showBillPayments(item));
      const edit=document.createElement("button");
      edit.type="button";edit.className="secondary small";edit.textContent="修改";
      edit.addEventListener("click",()=>startEditBill(item));
      const voidButton=document.createElement("button");
      voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢";
      voidButton.addEventListener("click",()=>voidBill(item));
      actions.append(payments,edit,voidButton);
      card.append(actions);
    }
    list.append(card);
  }
}

async function loadBills() {
  if(!selectedFamilyId)return false;
  if (!validateDateRange("bill-filter-start","bill-filter-end","bill-notice","帳單列表")) return false;
  clearNotice("bill-notice");
  $("bills-loading").classList.remove("hidden");
  try {
    const result=await api("/bills?"+billQuery());
    billRows=result.bills||[];
    renderBills();
    return true;
  } catch(error) {
    notice("bill-notice","帳單清單載入失敗："+error.message,"error");
    return false;
  } finally {
    $("bills-loading").classList.add("hidden");
  }
}

async function showBills() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理帳單。","error");return;}
  $("bills-view").classList.remove("hidden");
  $("bills-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadBillSupportData();
    await loadBills();
  } catch(error) {
    notice("bill-notice","帳單管理初始化失敗："+error.message,"error");
  }
}

function resetBillForm() {
  editingBillId=null;
  editingBillPaymentHistory=false;
  $("bill-form").reset();
  $("bill-advanced-fields").open=false;
  $("bill-form-title").textContent="新增帳單";
  $("bill-submit").textContent="新增帳單";
  $("bill-currency").disabled=false;
  $("bill-date").value=localDateString();
  $("bill-period-start").value="";
  $("bill-period-end").value="";
  $("bill-due-date").value="";
  $("bill-tax").value="0";
  $("bill-discount").value="0";
  $("bill-form-panel").classList.add("hidden");
  $("bill-currency-hint").textContent="若帳單已有付款／退款紀錄，幣別將無法變更。";
  populateBillCategories();
}

async function startEditBill(item) {
  editingBillId=item.id;
  editingBillPaymentHistory=true;
  $("bill-form-title").textContent="修改帳單";
  $("bill-submit").textContent="儲存修改";
  $("bill-number").value=item.bill_number||"";
  $("bill-title").value=item.title;
  $("bill-category").value=item.category_id?String(item.category_id):"";
  $("bill-date").value=billDateInput(item.bill_date);
  $("bill-period-start").value=billDateInput(item.billing_period_start);
  $("bill-period-end").value=billDateInput(item.billing_period_end);
  $("bill-due-date").value=billDateInput(item.due_date);
  $("bill-original-amount").value=item.original_amount;
  $("bill-tax").value=item.tax_amount||0;
  $("bill-discount").value=item.discount_amount||0;
  $("bill-currency").value=item.currency_code;
  $("bill-currency").disabled=editingBillPaymentHistory;
  $("bill-note").value=item.note||"";
  const hasSupplementalFields=Boolean(
    item.bill_number||item.billing_period_start||item.billing_period_end||
    Number(item.tax_amount||0)!==0||Number(item.discount_amount||0)!==0||
    String(item.note||"").trim()
  );
  $("bill-advanced-fields").open=hasSupplementalFields;
  populateBillCategories(item.category_id);
  $("bill-currency-hint").textContent="正在確認付款／退款歷史…";
  $("bill-form-panel").classList.remove("hidden");
  $("bill-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    const history=await api("/bill-payments?family_id="+selectedFamilyId+"&bill_id="+item.id+"&include_voided=true&limit=200");
    editingBillPaymentHistory=(history.payments||[]).length>0;
    $("bill-currency").disabled=editingBillPaymentHistory;
    $("bill-currency-hint").textContent=editingBillPaymentHistory?"此帳單已有付款／退款歷史，為避免幣別與歷史交易不一致，幣別已鎖定。":"目前沒有付款／退款歷史，可修改帳單幣別。";
  } catch(error) {
    editingBillPaymentHistory=true;
    $("bill-currency").disabled=true;
    $("bill-currency-hint").textContent="無法確認付款／退款歷史，為避免幣別與既有交易不一致，暫時鎖定幣別。";
  }
}

$("open-bills").addEventListener("click",showBills);
$("close-bills").addEventListener("click",()=>{
  $("bills-view").classList.add("hidden");
  resetBillForm();
});
$("add-bill-button").addEventListener("click",()=>{
  resetBillForm();
  $("bill-form-panel").classList.remove("hidden");
  $("bill-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
});
$("bill-cancel").addEventListener("click",resetBillForm);
$("apply-bill-filters").addEventListener("click",loadBills);
$("bill-include-voided").addEventListener("change",loadBills);
$("bill-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  const button=$("bill-submit");
  button.disabled=true;
  clearNotice("bill-notice");
  try {
    const original=Number($("bill-original-amount").value);
    const tax=Number($("bill-tax").value||0);
    const discount=Number($("bill-discount").value||0);
    if(!(original>0)||tax<0||discount<0)throw new Error("金額格式不正確，原始金額必須大於 0，稅額與折扣不可小於 0。");
    if(original+tax-discount<0)throw new Error("折扣金額不可大於原始金額加稅額。");
    const periodStart=$("bill-period-start").value;
    const periodEnd=$("bill-period-end").value;
    if(Boolean(periodStart)!==Boolean(periodEnd))throw new Error("帳單期間起日與迄日必須同時填寫。");
    if(periodStart&&periodEnd&&periodStart>periodEnd)throw new Error("帳單期間起日不可晚於迄日。");
    const payload={
      bill_number:$("bill-number").value.trim()||null,
      title:$("bill-title").value.trim(),
      category_id:$("bill-category").value?Number($("bill-category").value):null,
      bill_date:$("bill-date").value,
      billing_period_start:periodStart||null,
      billing_period_end:periodEnd||null,
      due_date:$("bill-due-date").value||null,
      original_amount:$("bill-original-amount").value,
      tax_amount:$("bill-tax").value||"0",
      discount_amount:$("bill-discount").value||"0",
      currency_code:$("bill-currency").value.trim().toUpperCase(),
      note:$("bill-note").value.trim()||null
    };
    const wasEditing=Boolean(editingBillId);
    if(wasEditing) {
      await api("/bills/"+editingBillId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      await api("/bills?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    resetBillForm();
    const refreshed=await loadBills();
    notice("bill-notice",refreshed?(wasEditing?"帳單已更新。":"帳單已新增。"):"帳單已儲存，但清單重新載入失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("bill-notice",error.message,"error");
  } finally {
    button.disabled=false;
  }
});

async function voidBill(item) {
  const reason=window.prompt("請輸入作廢原因（可留空）：","");
  if(reason===null)return;
  if(!window.confirm("確定作廢「"+item.title+"」？若仍有有效付款／退款紀錄，系統會拒絕作廢，需先處理付款紀錄。"))return;
  try {
    const params=new URLSearchParams({family_id:String(selectedFamilyId)});
    if(reason.trim())params.set("reason",reason.trim());
    await api("/bills/"+item.id+"?"+params.toString(),{method:"DELETE"});
    const refreshed=await loadBills();
    notice("bill-notice",refreshed?"帳單已作廢，歷史資料已保留。":"帳單已作廢，但清單重新載入失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("bill-notice",error.message,"error");
  }
}


// --------------------------------------------------
// G-02-07：帳單付款與退款管理
// --------------------------------------------------
let activeBillForPayments=null;
let billPaymentRows=[];
let billPaymentTotal=0;
let billPaymentAccounts=[];
let billPaymentMode="payment";
let billPaymentOriginalId=null;
let billPaymentLastAccountCurrencyCode=null;

function billPaymentAccountLabel(account) {
  return account.name+" · "+account.currency_code;
}

function populateBillPaymentAccounts(preferredId=null, currencyCode=null) {
  const select=$("bill-payment-account");
  select.replaceChildren();
  const active=billPaymentAccounts.filter(account=>account.is_active!==false&&(!currencyCode||account.currency_code===currencyCode));
  for(const account of active)select.add(new Option(billPaymentAccountLabel(account),String(account.id)));
  if(preferredId&&active.some(account=>account.id===Number(preferredId)))select.value=String(preferredId);
  else if(active.length)select.value=String(active[0].id);
}

function updateBillPaymentExchangeFields(){
  const account=billPaymentAccounts.find(row=>row.id===Number($("bill-payment-account").value));
  const billCurrency=activeBillForPayments?.currency_code||"TWD";
  const rateField=$("bill-payment-rate-field");
  const rateInput=$("bill-payment-exchange-rate");
  const amount=Number($("bill-payment-amount").value||0);
  const summary=$("bill-payment-currency-summary");
  $("bill-payment-amount-label").firstChild.textContent="帳單金額（"+billCurrency+"）";
  const selectedAccountCurrency=account?.currency_code||null;
  if(selectedAccountCurrency!==billPaymentLastAccountCurrencyCode){
    rateInput.value="";
    billPaymentLastAccountCurrencyCode=selectedAccountCurrency;
  }
  const crossCurrency=Boolean(account&&account.currency_code!==billCurrency);
  rateField.classList.toggle("hidden",!crossCurrency);
  rateInput.required=crossCurrency;
  if(!crossCurrency){
    rateInput.value="";
    summary.textContent="帳單與付款帳戶都是 "+billCurrency+"，不需要匯率；帳戶交易金額與帳單付款金額相同。";
    return;
  }
  rateField.firstChild.textContent="實際匯率（1 "+billCurrency+" = ? "+account.currency_code+"）";
  const rate=Number(rateInput.value||0);
  if(rate>0&&amount>0){
    summary.textContent="預估帳戶"+(billPaymentMode==="refund"?"入帳":"扣款")+"金額："+money(amount*rate,account.currency_code)+"（實際匯率 1 "+billCurrency+" = "+rate+" "+account.currency_code+"）。";
  }else{
    summary.textContent="請輸入實際匯率：1 "+billCurrency+" 可換算 "+account.currency_code+"；確認後會固定保存匯率與換算金額。";
  }
}

async function loadBillPaymentSupportData(preferredId=null) {
  const result=await api("/accounts?family_id="+selectedFamilyId);
  billPaymentAccounts=result.accounts||[];
  populateBillPaymentAccounts(preferredId);
}

function billPaymentRefundable(payment) {
  const refunded=billPaymentRows.filter(row=>row.payment_type==="refund"&&row.original_payment_id===payment.id&&!row.is_voided)
    .reduce((sum,row)=>sum+Number(row.amount||0),0);
  return Math.max(Number(payment.amount||0)-refunded,0);
}

function hasActiveBillPaymentRefund(payment) {
  return billPaymentRows.some(row=>row.payment_type==="refund"&&row.original_payment_id===payment.id&&!row.is_voided);
}

function billPaymentFxMoney(value,currencyCode) {
  const amount=Number(value||0);
  try {
    return new Intl.NumberFormat("zh-TW",{
      style:"currency",
      currency:currencyCode||"TWD",
      minimumFractionDigits:2,
      maximumFractionDigits:4
    }).format(amount);
  } catch {
    return amount.toFixed(4)+" "+(currencyCode||"");
  }
}

function renderBillPaymentFxSummary() {
  const panel=$("bill-payment-fx-summary");
  const content=$("bill-payment-fx-summary-content");
  if(!panel||!content)return;
  content.replaceChildren();
  panel.classList.add("hidden");

  // The API returns at most 200 rows per request. Never present a partial
  // collection as the whole-bill realized FX result.
  if(billPaymentTotal>billPaymentRows.length) {
    const message=document.createElement("p");
    message.textContent="共 "+billPaymentTotal+" 筆紀錄，目前載入 "+billPaymentRows.length+" 筆；完整匯兌損益暫不彙總，避免少算。各筆退款仍顯示匯差。";
    content.append(message);
    panel.classList.remove("hidden");
    return;
  }

  const totalsByCurrency=new Map();
  for(const item of billPaymentRows) {
    if(item.is_voided||item.payment_type!=="refund")continue;
    if(item.currency_code===item.account_currency_code)continue;
    const difference=Number(item.exchange_difference||0);
    if(!Number.isFinite(difference)||difference===0)continue;
    const currencyCode=item.account_currency_code;
    if(!totalsByCurrency.has(currencyCode)) {
      totalsByCurrency.set(currencyCode,{gain:0,loss:0,count:0});
    }
    const total=totalsByCurrency.get(currencyCode);
    if(difference>0)total.gain+=difference;
    else total.loss+=Math.abs(difference);
    total.count+=1;
  }

  if(!totalsByCurrency.size)return;
  for(const [currencyCode,total] of [...totalsByCurrency.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
    const gain=Number(total.gain.toFixed(4));
    const loss=Number(total.loss.toFixed(4));
    const net=Number((gain-loss).toFixed(4));
    const netLabel=net>0?"淨收益":net<0?"淨損失":"淨額";
    const netSign=net>0?"+":net<0?"−":"";
    const row=document.createElement("p");
    row.className="bill-payment-fx-summary-row";
    row.textContent=currencyCode
      +"｜收益 "+billPaymentFxMoney(gain,currencyCode)
      +"｜損失 "+billPaymentFxMoney(loss,currencyCode)
      +"｜"+netLabel+" "+netSign+billPaymentFxMoney(Math.abs(net),currencyCode)
      +"（"+total.count+" 筆有匯差退款）";
    content.append(row);
  }
  panel.classList.remove("hidden");
}

function renderBillPayments() {
  const list=$("bill-payments-list");
  list.replaceChildren();
  $("bill-payments-count").textContent=billPaymentRows.length+" 筆付款／退款";
  $("bill-payments-empty").classList.toggle("hidden",billPaymentRows.length!==0);
  for(const item of billPaymentRows) {
    const account=billPaymentAccounts.find(row=>row.id===item.account_id);
    const isRefund=item.payment_type==="refund";
    const card=document.createElement("article");
    card.className="bill-payment-card"+(item.is_voided?" bill-payment-voided":"");
    const top=document.createElement("div");
    top.className="bill-payment-top";
    const main=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=isRefund?"帳單退款":"帳單付款";
    const meta=document.createElement("p");
    meta.className="muted tiny";
    meta.textContent=[billDateInput(item.payment_date),account?.name||"帳戶 #"+item.account_id,isRefund?"原付款 #"+item.original_payment_id:null].filter(Boolean).join(" · ");
    main.append(title,meta);
    const amount=document.createElement("strong");
    amount.className="bill-payment-amount "+(isRefund?"income":"expense");
    amount.textContent=(isRefund?"+":"−")+money(item.amount,item.currency_code);
    top.append(main,amount);
    card.append(top);
    if(item.currency_code!==item.account_currency_code){
      const exchange=document.createElement("p");
      exchange.className="tiny muted";
      const difference=Number(item.exchange_difference||0);
      const differenceLabel=isRefund&&difference!==0
        ? (item.is_voided?"作廢前匯差（不列入統計）：":difference>0?"匯兌收益：":"匯兌損失：")
          +(difference>0?"+":"−")+billPaymentFxMoney(Math.abs(difference),item.account_currency_code)
        : "";
      exchange.textContent="實際帳戶"+(isRefund?"入帳：":"扣款：")+money(item.account_amount,item.account_currency_code)
        +" · 匯率 1 "+item.currency_code+" = "+Number(item.exchange_rate)+" "+item.account_currency_code
        +(differenceLabel?" · "+differenceLabel:"");
      card.append(exchange);
    }
    if(item.description) {
      const description=document.createElement("p");
      description.className="tiny muted";
      description.textContent=item.description;
      card.append(description);
    }
    if(item.note) {
      const note=document.createElement("p");
      note.className="tiny muted";
      note.textContent="備註："+item.note;
      card.append(note);
    }
    if(item.is_voided) {
      const status=document.createElement("span");
      status.className="bill-status bill-status-voided";
      status.textContent="已作廢";
      card.append(status);
      if(item.void_reason) {
        const reason=document.createElement("p");
        reason.className="tiny muted";
        reason.textContent="作廢原因："+item.void_reason;
        card.append(reason);
      }
    } else {
      const actions=document.createElement("div");
      actions.className="account-actions";
      if(!isRefund&&billPaymentRefundable(item)>0) {
        const refund=document.createElement("button");
        refund.type="button";refund.className="secondary small";
        refund.textContent="建立退款（可退 "+money(billPaymentRefundable(item),item.currency_code)+"）";
        refund.addEventListener("click",()=>startBillRefund(item));
        actions.append(refund);
      }
      const voidButton=document.createElement("button");
      voidButton.type="button";voidButton.className="danger small";voidButton.textContent="作廢";
      const blocked=!isRefund&&hasActiveBillPaymentRefund(item);
      voidButton.disabled=blocked;
      if(blocked)voidButton.title="此付款已有有效退款，請先作廢退款紀錄";
      voidButton.addEventListener("click",()=>voidBillPayment(item,voidButton));
      actions.append(voidButton);
      card.append(actions);
    }
    list.append(card);
  }
  renderBillPaymentFxSummary();
}

async function loadBillPayments() {
  if(!activeBillForPayments)return false;
  clearNotice("bill-payment-notice");
  $("bill-payments-loading").classList.remove("hidden");
  try {
    const params=new URLSearchParams({family_id:String(selectedFamilyId),bill_id:String(activeBillForPayments.id),limit:"200"});
    if($("bill-payment-include-voided").checked)params.set("include_voided","true");
    const result=await api("/bill-payments?"+params.toString());
    billPaymentRows=result.payments||[];
    billPaymentTotal=Number(result.total||billPaymentRows.length);
    renderBillPayments();
    return true;
  } catch(error) {
    notice("bill-payment-notice","付款／退款紀錄載入失敗："+error.message,"error");
    return false;
  } finally {
    $("bill-payments-loading").classList.add("hidden");
  }
}

async function showBillPayments(item) {
  if(!selectedFamilyId||!item)return;
  if(financialOperationInFlight()) {
    notice("bill-payment-notice","另一筆帳務操作正在處理，請完成後再切換帳單。","error");
    return;
  }
  activeBillForPayments=item;
  $("bill-payments-view").classList.remove("hidden");
  $("bill-payments-title").textContent="帳單付款／退款："+item.title;
  $("bill-payments-summary").textContent="應繳 "+money(item.total_amount,item.currency_code)+" · 已付 "+money(item.paid_amount,item.currency_code)+" · 未付 "+money(item.remaining_amount,item.currency_code);
  $("bill-payments-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadBillPaymentSupportData();
    await loadBillPayments();
  } catch(error) {
    notice("bill-payment-notice","付款／退款管理初始化失敗："+error.message,"error");
  }
}

function resetBillPaymentForm({afterSave=false}={}) {
  if(financialFormSaveState.billPayment&&!afterSave) {
    notice("bill-payment-notice","帳單付款／退款正在儲存，完成前無法清除表單。","error");
    return false;
  }
  billPaymentMode="payment";
  billPaymentOriginalId=null;
  $("bill-payment-form").reset();
  $("bill-payment-optional-fields").open=false;
  $("bill-payment-date").value=localDateString();
  $("bill-payment-exchange-rate").value="";
  $("bill-payment-form-title").textContent="新增帳單付款";
  $("bill-payment-submit").textContent="確認付款";
  $("bill-payment-form-panel").classList.add("hidden");
  populateBillPaymentAccounts();
  return true;
}

function startBillPaymentCreate() {
  if(financialOperationInFlight()) {
    notice("bill-payment-notice","另一筆帳務操作正在處理，請完成後再新增帳單付款。","error");
    return;
  }
  if(!billPaymentAccounts.filter(account=>account.is_active!==false).length) {
    notice("bill-payment-notice","請先建立至少一個有效帳戶，才能記錄付款。","error");
    return;
  }
  if(!activeBillForPayments||activeBillForPayments.is_voided) {
    notice("bill-payment-notice","已作廢帳單不可新增付款。","error");
    return;
  }
  if(Number(activeBillForPayments.remaining_amount)<=0) {
    notice("bill-payment-notice","此帳單已繳清，若需退費請從原付款紀錄建立退款。","error");
    return;
  }
  billPaymentMode="payment";
  billPaymentOriginalId=null;
  $("bill-payment-optional-fields").open=false;
  $("bill-payment-form-title").textContent="新增帳單付款";
  $("bill-payment-submit").textContent="確認付款";
  $("bill-payment-amount").value="";
  $("bill-payment-date").value=localDateString();
  $("bill-payment-description").value="";
  $("bill-payment-note").value="";
  $("bill-payment-exchange-rate").value="";
  populateBillPaymentAccounts();
  $("bill-payment-form-panel").classList.remove("hidden");
  updateBillPaymentExchangeFields();
  $("bill-payment-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

function startBillRefund(original) {
  if(financialOperationInFlight()) {
    notice("bill-payment-notice","另一筆帳務操作正在處理，請完成後再建立退款。","error");
    return;
  }
  const refundable=billPaymentRefundable(original);
  if(refundable<=0) {
    notice("bill-payment-notice","此筆付款已無可退款餘額。","error");
    return;
  }
  billPaymentMode="refund";
  billPaymentOriginalId=original.id;
  $("bill-payment-optional-fields").open=false;
  $("bill-payment-form-title").textContent="建立帳單退款（原付款 #"+original.id+"）";
  $("bill-payment-submit").textContent="確認退款";
  $("bill-payment-amount").value="";
  $("bill-payment-date").value=localDateString();
  $("bill-payment-description").value="帳單退款："+activeBillForPayments.title;
  $("bill-payment-note").value="";
  $("bill-payment-exchange-rate").value="";
  populateBillPaymentAccounts(original.account_id,original.account_currency_code);
  $("bill-payment-form-panel").classList.remove("hidden");
  updateBillPaymentExchangeFields();
  $("bill-payment-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

$("close-bill-payments").addEventListener("click",()=>{
  if(financialFormSaveState.billPayment) {
    notice("bill-payment-notice","帳單付款／退款正在處理，完成前無法離開此頁。","error");
    return;
  }
  $("bill-payments-view").classList.add("hidden");
  resetBillPaymentForm();
  $("bills-view").scrollIntoView({behavior:"smooth",block:"start"});
});
$("add-bill-payment-button").addEventListener("click",startBillPaymentCreate);
$("bill-payment-cancel").addEventListener("click",resetBillPaymentForm);
$("bill-payment-include-voided").addEventListener("change",loadBillPayments);
$("bill-payment-account").addEventListener("change",updateBillPaymentExchangeFields);
$("bill-payment-amount").addEventListener("input",updateBillPaymentExchangeFields);
$("bill-payment-exchange-rate").addEventListener("input",updateBillPaymentExchangeFields);
$("bill-payment-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(financialOperationInFlight()) {
    notice("bill-payment-notice","目前有一筆帳務操作正在儲存，請勿重複送出。","error");
    return;
  }
  financialFormSaveState.billPayment=true;
  setFinancialFormSavingState("bill-payment-form","bill-payment-submit",true,billPaymentMode==="refund"?"退款儲存中…":"付款儲存中…",null,["close-bill-payments","add-bill-payment-button"]);
  clearNotice("bill-payment-notice");
  const wasRefund=billPaymentMode==="refund";
  try {
    if(!activeBillForPayments)throw new Error("請先選擇帳單。");
    const account=billPaymentAccounts.find(row=>row.id===Number($("bill-payment-account").value));
    if(!account||account.is_active===false)throw new Error("請選擇有效的付款帳戶。");
    const amount=Number($("bill-payment-amount").value);
    if(!(amount>0))throw new Error("付款／退款金額必須大於 0。");
    const payload={
      account_id:account.id,
      amount:$("bill-payment-amount").value,
      currency_code:activeBillForPayments.currency_code,
      payment_date:paymentDateTime($("bill-payment-date").value),
      description:$("bill-payment-description").value.trim()||null,
      note:$("bill-payment-note").value.trim()||null
    };
    if(account.currency_code!==activeBillForPayments.currency_code) {
      const rate=$("bill-payment-exchange-rate").value.trim();
      if(!(Number(rate)>0))throw new Error("帳單與付款帳戶幣別不同，請輸入實際匯率。");
      payload.exchange_rate=rate;
    }
    if(wasRefund) {
      const original=billPaymentRows.find(row=>row.id===billPaymentOriginalId&&row.payment_type==="payment");
      if(!original||original.is_voided)throw new Error("找不到有效的原始付款紀錄。");
      const refundable=billPaymentRefundable(original);
      if(amount>refundable)throw new Error("退款金額超過可退餘額："+money(refundable,original.currency_code));
      await api("/bill-payments/"+billPaymentOriginalId+"/refund?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    } else {
      const remaining=Number(activeBillForPayments.remaining_amount||0);
      if(amount>remaining)throw new Error("付款金額超過帳單未付餘額："+money(remaining,activeBillForPayments.currency_code));
      payload.bill_id=activeBillForPayments.id;
      await api("/bill-payments?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    resetBillPaymentForm({afterSave:true});
    const paymentsRefreshed=await loadBillPayments();
    const billsRefreshed=await loadBills();
    const updated=billsRefreshed?billRows.find(row=>row.id===activeBillForPayments.id):null;
    if(updated) {
      activeBillForPayments=updated;
      $("bill-payments-summary").textContent="應繳 "+money(updated.total_amount,updated.currency_code)+" · 已付 "+money(updated.paid_amount,updated.currency_code)+" · 未付 "+money(updated.remaining_amount,updated.currency_code);
    }
    const actionMessage=wasRefund?"退款已建立，已同步產生帳戶收入交易。":"付款已建立，已同步產生帳戶支出交易。";
    notice("bill-payment-notice",paymentsRefreshed&&billsRefreshed?actionMessage:actionMessage+" 但部分清單更新失敗，請重新整理。",paymentsRefreshed&&billsRefreshed?"success":"error");
  } catch(error) {
    notice("bill-payment-notice",error.message,"error");
  } finally {
    financialFormSaveState.billPayment=false;
    setFinancialFormSavingState("bill-payment-form","bill-payment-submit",false,null,billPaymentMode==="refund"?"確認退款":"確認付款",["close-bill-payments","add-bill-payment-button"]);
  }
});

async function voidBillPayment(item,button) {
  if(financialOperationInFlight()) {
    notice("bill-payment-notice","另一筆帳務操作正在處理，請完成後再作廢付款／退款。","error");
    return;
  }
  if(item.payment_type==="payment"&&hasActiveBillPaymentRefund(item)) {
    notice("bill-payment-notice","此付款已有有效退款，請先作廢退款紀錄。","error");
    return;
  }
  const reason=window.prompt("請輸入作廢原因（可留空）：","");
  if(reason===null)return;
  if(!window.confirm("確定作廢這筆"+(item.payment_type==="refund"?"退款":"付款")+"？系統會一併作廢對應帳戶交易並保留歷史紀錄。"))return;
  financialFormSaveState.billPayment=true;
  setFinancialActionButtonBusyState(button,true,"作廢中…");
  try {
    const params=new URLSearchParams({family_id:String(selectedFamilyId)});
    if(reason.trim())params.set("reason",reason.trim());
    await api("/bill-payments/"+item.id+"?"+params.toString(),{method:"DELETE"});
    const paymentsRefreshed=await loadBillPayments();
    const billsRefreshed=await loadBills();
    const updated=billsRefreshed?billRows.find(row=>row.id===activeBillForPayments.id):null;
    if(updated) {
      activeBillForPayments=updated;
      $("bill-payments-summary").textContent="應繳 "+money(updated.total_amount,updated.currency_code)+" · 已付 "+money(updated.paid_amount,updated.currency_code)+" · 未付 "+money(updated.remaining_amount,updated.currency_code);
    }
    notice("bill-payment-notice",paymentsRefreshed&&billsRefreshed?"付款／退款紀錄及對應交易已作廢，歷史資料已保留。":"已完成作廢，但部分清單更新失敗，請重新整理。",paymentsRefreshed&&billsRefreshed?"success":"error");
  } catch(error) {
    notice("bill-payment-notice",error.message,"error");
  } finally {
    financialFormSaveState.billPayment=false;
    setFinancialActionButtonBusyState(button,false);
  }
}


// --------------------------------------------------
// G-02-08：定期帳單管理
// --------------------------------------------------
let recurringBillRows=[];
let recurringBillCategories=[];
let editingRecurringBillId=null;

function recurringFrequencyLabel(frequency) {
  return ({weekly:"每週",monthly:"每月",yearly:"每年"})[frequency]||frequency;
}

function recurringBillDate(value) {
  return value?String(value).slice(0,10):"";
}

function populateRecurringBillCategories(selectedId=null) {
  const select=$("recurring-bill-category");
  select.replaceChildren(new Option("未指定分類",""));
  for(const category of recurringBillCategories)select.add(new Option(category.name,String(category.id)));
  if(selectedId!==null&&selectedId!==undefined) {
    if(!recurringBillCategories.some(item=>item.id===Number(selectedId)))select.add(new Option("既有分類 #"+selectedId,String(selectedId)));
    select.value=String(selectedId);
  }
}

async function loadRecurringBillSupportData() {
  const result=await api("/categories?family_id="+selectedFamilyId+"&category_type=expense").catch(()=>({categories:[]}));
  recurringBillCategories=(result.categories||[]).filter(item=>item.is_active!==false);
  populateRecurringBillCategories();
}

function recurringBillQuery() {
  const params=new URLSearchParams({family_id:String(selectedFamilyId)});
  if($("recurring-bill-include-inactive").checked)params.set("include_inactive","true");
  return params.toString();
}

function renderRecurringBills() {
  const list=$("recurring-bills-list");
  list.replaceChildren();
  $("recurring-bills-count").textContent=recurringBillRows.length+" 個定期規則";
  $("recurring-bills-empty").classList.toggle("hidden",recurringBillRows.length!==0);
  for(const item of recurringBillRows) {
    const category=recurringBillCategories.find(row=>row.id===item.category_id);
    const card=document.createElement("article");
    card.className="recurring-bill-card"+(!item.is_active?" recurring-bill-inactive":"");
    const top=document.createElement("div");
    top.className="recurring-bill-top";
    const main=document.createElement("div");
    const title=document.createElement("strong");
    title.textContent=item.title;
    const meta=document.createElement("p");
    meta.className="muted tiny";
    meta.textContent=[recurringFrequencyLabel(item.frequency)+(item.interval_count>1?" · 每 "+item.interval_count+" 個週期":""),category?.name||"未分類","起始 "+recurringBillDate(item.start_date),item.end_date?"結束 "+recurringBillDate(item.end_date):"無結束日"].join(" · ");
    main.append(title,meta);
    const amount=document.createElement("div");
    amount.className="recurring-bill-amount";
    const total=document.createElement("strong");
    total.textContent=money(Number(item.original_amount||0)+Number(item.tax_amount||0)-Number(item.discount_amount||0),item.currency_code);
    const next=document.createElement("span");
    next.className="tiny muted";
    next.textContent=item.is_active?"下次產生 "+recurringBillDate(item.next_run_date):"已停用";
    amount.append(total,next);
    top.append(main,amount);
    card.append(top);
    const detail=document.createElement("p");
    detail.className="tiny muted";
    detail.textContent="產生帳單後 "+item.due_days_after+" 天到期"+(item.note?" · "+item.note:"");
    card.append(detail);
    if(!item.is_active) {
      const status=document.createElement("span");
      status.className="bill-status bill-status-voided";
      status.textContent="已停用";
      card.append(status);
    } else {
      const actions=document.createElement("div");
      actions.className="account-actions";
      const generate=document.createElement("button");
      generate.type="button";generate.className="primary small";generate.textContent="立即產生帳單";
      generate.addEventListener("click",()=>generateRecurringBills(item));
      const edit=document.createElement("button");
      edit.type="button";edit.className="secondary small";edit.textContent="修改";
      edit.addEventListener("click",()=>startEditRecurringBill(item));
      const deactivate=document.createElement("button");
      deactivate.type="button";deactivate.className="danger small";deactivate.textContent="停用";
      deactivate.addEventListener("click",()=>deactivateRecurringBill(item));
      actions.append(generate,edit,deactivate);
      card.append(actions);
    }
    list.append(card);
  }
}

async function loadRecurringBills() {
  if(!selectedFamilyId)return false;
  clearNotice("recurring-bill-notice");
  $("recurring-bills-loading").classList.remove("hidden");
  try {
    const result=await api("/recurring-bills?"+recurringBillQuery());
    recurringBillRows=result.recurring_bills||[];
    renderRecurringBills();
    return true;
  } catch(error) {
    notice("recurring-bill-notice","定期帳單清單載入失敗："+error.message,"error");
    return false;
  } finally {
    $("recurring-bills-loading").classList.add("hidden");
  }
}

async function showRecurringBills() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理定期帳單。","error");return;}
  $("recurring-bills-view").classList.remove("hidden");
  $("recurring-bills-view").scrollIntoView({behavior:"smooth",block:"start"});
  try {
    await loadRecurringBillSupportData();
    await loadRecurringBills();
  } catch(error) {
    notice("recurring-bill-notice","定期帳單管理初始化失敗："+error.message,"error");
  }
}

function resetRecurringBillForm() {
  editingRecurringBillId=null;
  $("recurring-bill-form").reset();
  $("recurring-bill-form-title").textContent="新增定期帳單";
  $("recurring-bill-submit").textContent="新增定期帳單";
  $("recurring-bill-start").value=localDateString();
  $("recurring-bill-next").value=localDateString();
  $("recurring-bill-end").value="";
  $("recurring-bill-interval").value="1";
  $("recurring-bill-due-days").value="0";
  $("recurring-bill-tax").value="0";
  $("recurring-bill-discount").value="0";
  $("recurring-bill-currency").value="TWD";
  $("recurring-bill-form-panel").classList.add("hidden");
  populateRecurringBillCategories();
}

function startEditRecurringBill(item) {
  editingRecurringBillId=item.id;
  $("recurring-bill-form-title").textContent="修改定期帳單";
  $("recurring-bill-submit").textContent="儲存修改";
  $("recurring-bill-title").value=item.title;
  $("recurring-bill-category").value=item.category_id?String(item.category_id):"";
  $("recurring-bill-frequency").value=item.frequency;
  $("recurring-bill-interval").value=item.interval_count;
  $("recurring-bill-start").value=recurringBillDate(item.start_date);
  $("recurring-bill-end").value=recurringBillDate(item.end_date);
  $("recurring-bill-next").value=recurringBillDate(item.next_run_date);
  $("recurring-bill-due-days").value=item.due_days_after;
  $("recurring-bill-original").value=item.original_amount;
  $("recurring-bill-tax").value=item.tax_amount||0;
  $("recurring-bill-discount").value=item.discount_amount||0;
  $("recurring-bill-currency").value=item.currency_code;
  $("recurring-bill-note").value=item.note||"";
  populateRecurringBillCategories(item.category_id);
  $("recurring-bill-form-panel").classList.remove("hidden");
  $("recurring-bill-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

$("open-recurring-bills").addEventListener("click",showRecurringBills);
$("close-recurring-bills").addEventListener("click",()=>{
  $("recurring-bills-view").classList.add("hidden");
  resetRecurringBillForm();
});
$("add-recurring-bill-button").addEventListener("click",()=>{
  resetRecurringBillForm();
  $("recurring-bill-form-panel").classList.remove("hidden");
  $("recurring-bill-form-panel").scrollIntoView({behavior:"smooth",block:"start"});
});
$("recurring-bill-cancel").addEventListener("click",resetRecurringBillForm);
$("recurring-bill-include-inactive").addEventListener("change",loadRecurringBills);
$("recurring-bill-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  const button=$("recurring-bill-submit");
  button.disabled=true;
  clearNotice("recurring-bill-notice");
  try {
    const original=Number($("recurring-bill-original").value);
    const tax=Number($("recurring-bill-tax").value||0);
    const discount=Number($("recurring-bill-discount").value||0);
    if(!(original>0)||tax<0||discount<0)throw new Error("原始金額必須大於 0，稅額與折扣不可小於 0。");
    if(original+tax-discount<0)throw new Error("折扣金額不可大於原始金額加稅額。");
    const start=$("recurring-bill-start").value;
    const end=$("recurring-bill-end").value;
    const next=$("recurring-bill-next").value;
    if(end&&end<start)throw new Error("結束日期不可早於開始日期。");
    if(next&&next<start)throw new Error("下次產生日期不可早於開始日期。");
    const payload={
      title:$("recurring-bill-title").value.trim(),
      category_id:$("recurring-bill-category").value?Number($("recurring-bill-category").value):null,
      frequency:$("recurring-bill-frequency").value,
      interval_count:Number($("recurring-bill-interval").value),
      start_date:start,
      end_date:end||null,
      next_run_date:next||null,
      due_days_after:Number($("recurring-bill-due-days").value||0),
      original_amount:$("recurring-bill-original").value,
      tax_amount:$("recurring-bill-tax").value||"0",
      discount_amount:$("recurring-bill-discount").value||"0",
      currency_code:$("recurring-bill-currency").value.trim().toUpperCase(),
      note:$("recurring-bill-note").value.trim()||null
    };
    const wasEditing=Boolean(editingRecurringBillId);
    if(wasEditing) {
      await api("/recurring-bills/"+editingRecurringBillId+"?family_id="+selectedFamilyId,{method:"PATCH",body:JSON.stringify(payload)});
    } else {
      await api("/recurring-bills?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(payload)});
    }
    resetRecurringBillForm();
    const refreshed=await loadRecurringBills();
    notice("recurring-bill-notice",refreshed?(wasEditing?"定期帳單規則已更新。":"定期帳單規則已新增。"):"規則已儲存，但清單重新載入失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("recurring-bill-notice",error.message,"error");
  } finally {
    button.disabled=false;
  }
});

async function generateRecurringBills(item) {
  const through=window.prompt("請輸入要產生帳單至哪一天（YYYY-MM-DD）：",localDateString());
  if(through===null)return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(through)) {
    notice("recurring-bill-notice","日期格式請使用 YYYY-MM-DD。","error");
    return;
  }
  if(through<recurringBillDate(item.next_run_date)) {
    notice("recurring-bill-notice","產生截止日不可早於下次產生日期。","error");
    return;
  }
  try {
    const result=await api("/recurring-bills/"+item.id+"/generate?family_id="+selectedFamilyId+"&through_date="+encodeURIComponent(through),{method:"POST"});
    const refreshed=await loadRecurringBills();
    if(!$("bills-view").classList.contains("hidden"))await loadBills();
    notice("recurring-bill-notice","已產生 "+result.generated_count+" 張帳單。"+(result.next_run_date?"下次產生日期："+recurringBillDate(result.next_run_date):"此規則已到期或停用。"),refreshed?"success":"error");
  } catch(error) {
    notice("recurring-bill-notice",error.message,"error");
  }
}

async function deactivateRecurringBill(item) {
  if(!window.confirm("確定停用「"+item.title+"」？已產生的帳單不會刪除，只有未來期數停止自動產生。"))return;
  try {
    await api("/recurring-bills/"+item.id+"?family_id="+selectedFamilyId,{method:"DELETE"});
    const refreshed=await loadRecurringBills();
    notice("recurring-bill-notice",refreshed?"定期帳單已停用，既有帳單保留。":"已停用，但清單重新載入失敗，請重新整理。",refreshed?"success":"error");
  } catch(error) {
    notice("recurring-bill-notice",error.message,"error");
  }
}


// --------------------------------------------------
// G-02-09：家庭財務報表
// --------------------------------------------------
let monthlyReportData=null;
let realizedFxReportData=null;
let realizedFxAccounts=[];
let realizedFxReportFamilyId=null;
let realizedFxReportRequestId=0;
let yearlyReportData=null;
let categoryReportData=null;

function reportAmountMap(rows) {
  return new Map((rows||[]).map(row=>[row.currency_code,Number(row.amount||0)]));
}

function renderHomeFinanceSummary(data) {
  const host=$("home-finance-summary-cards");
  host.replaceChildren();
  const currencies=reportCurrencies(data.total_income,data.total_expense,data.net_amount);
  const income=reportAmountMap(data.total_income);
  const expense=reportAmountMap(data.total_expense);
  const net=reportAmountMap(data.net_amount);
  $("home-finance-summary-empty").classList.toggle("hidden",currencies.length!==0);

  for(const currency of currencies) {
    const card=document.createElement("article");
    card.className="home-finance-currency-card";
    const title=document.createElement("h3");
    title.textContent=currency;
    card.append(title);

    for(const [label,value,kind] of [
      ["收入",income.get(currency)||0,"income"],
      ["支出",expense.get(currency)||0,"expense"],
      ["淨收支",net.get(currency)||0,"net"]
    ]) {
      const row=document.createElement("div");
      row.className="home-finance-metric "+kind;
      const name=document.createElement("span");
      name.textContent=label;
      const amount=document.createElement("strong");
      amount.textContent=money(value,currency);
      row.append(name,amount);
      card.append(row);
    }
    host.append(card);
  }

  $("home-finance-summary-period").textContent=data.year+" 年 "+data.month+" 月";
}

async function loadHomeFinanceSummary() {
  const section=$("home-finance-summary");
  if(!section)return false;
  const requestId=++homeFinanceSummaryRequestId;
  const familyId=selectedFamilyId;

  if(!familyId||!currentFamilyPermissionCodes.has("reports.view")) {
    section.classList.add("hidden");
    $("home-finance-summary-cards").replaceChildren();
    return false;
  }

  section.classList.remove("hidden");
  $("home-finance-summary-cards").replaceChildren();
  $("home-finance-summary-empty").classList.add("hidden");
  $("home-finance-summary-status").textContent="正在載入本月摘要…";

  try {
    const parts=new Intl.DateTimeFormat("en-US",{
      timeZone:"Asia/Taipei",
      year:"numeric",
      month:"numeric"
    }).formatToParts(new Date());
    const year=Number(parts.find(part=>part.type==="year")?.value);
    const month=Number(parts.find(part=>part.type==="month")?.value);
    const data=await api("/reports/monthly-summary?family_id="+familyId+"&year="+year+"&month="+month);

    if(requestId!==homeFinanceSummaryRequestId||selectedFamilyId!==familyId)return false;
    renderHomeFinanceSummary(data);
    $("home-finance-summary-status").textContent=
      "依台灣時間及您目前可查看的交易資料統計；不同幣別分開顯示，不進行匯率換算。";
    return true;
  } catch(error) {
    if(requestId!==homeFinanceSummaryRequestId||selectedFamilyId!==familyId)return false;
    $("home-finance-summary-cards").replaceChildren();
    $("home-finance-summary-empty").classList.add("hidden");
    $("home-finance-summary-status").textContent=
      "摘要載入失敗，請按「重新整理」再試。";
    return false;
  }
}

function reportCurrencies(...groups) {
  return [...new Set(groups.flatMap(rows=>(rows||[]).map(row=>row.currency_code)))].sort();
}

function reportCsvCell(value) {
  const raw=value===null||value===undefined?"":String(value);
  const safe=typeof value==="string"&&/^\s*[=+\-@]/.test(raw)?"'"+raw:raw;
  return '"'+safe.replace(/"/g,'""')+'"';
}

function downloadReportCsv(fileName,headers,rows) {
  if(!Array.isArray(rows)||rows.length===0) {
    notice("reports-notice","目前沒有可匯出的報表資料。","error");
    return false;
  }
  const csv="\uFEFF"+[headers,...rows].map(row=>row.map(reportCsvCell).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=fileName;
  link.style.display="none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  notice("reports-notice","CSV 報表已開始下載。","success");
  return true;
}

function setReportExportAvailability(enabled) {
  for(const id of ["export-monthly-report","export-yearly-report","export-category-report"]) {
    const button=$(id);
    if(button)button.disabled=!enabled;
  }
  const fxButton=$("export-realized-fx-report");
  if(fxButton)fxButton.disabled=!enabled||!realizedFxReportData;
}

function downloadMonthlyReportCsv() {
  if(!monthlyReportData) {
    notice("reports-notice","請先載入報表資料，再匯出。","error");
    return;
  }
  const data=monthlyReportData;
  const income=reportAmountMap(data.total_income);
  const expense=reportAmountMap(data.total_expense);
  const net=reportAmountMap(data.net_amount);
  const period=String(data.year)+"-"+String(data.month).padStart(2,"0");
  const monthStart=period+"-01";
  const monthEndDate=new Date(data.year,data.month,0);
  const monthEnd=String(data.year)+"-"+String(data.month).padStart(2,"0")+"-"+String(monthEndDate.getDate()).padStart(2,"0");
  const rows=[];
  for(const currency of reportCurrencies(data.total_income,data.total_expense,data.net_amount)) {
    rows.push(["月份合計",monthStart+"～"+monthEnd,currency,income.get(currency)||0,expense.get(currency)||0,net.get(currency)||0,data.transaction_count||0]);
  }
  for(const item of data.daily_reports||[]) {
    rows.push(["每日明細",reportDateIso(item.report_date),item.currency_code,item.total_income,item.total_expense,item.net_amount,item.transaction_count||0]);
  }
  downloadReportCsv(
    "家庭財務報表_月份_"+period+".csv",
    ["資料類型","日期","幣別","總收入","總支出","淨收支","交易筆數"],
    rows
  );
}

function downloadYearlyReportCsv() {
  if(!yearlyReportData) {
    notice("reports-notice","請先載入報表資料，再匯出。","error");
    return;
  }
  const data=yearlyReportData;
  const currencies=reportCurrencies(data.total_income,data.total_expense,data.net_amount);
  const totalIncome=reportAmountMap(data.total_income);
  const totalExpense=reportAmountMap(data.total_expense);
  const totalNet=reportAmountMap(data.net_amount);
  const rows=[];
  for(const currency of currencies) {
    rows.push([data.year,"全年合計",currency,totalIncome.get(currency)||0,totalExpense.get(currency)||0,totalNet.get(currency)||0]);
    for(const item of data.monthly_reports||[]) {
      const income=reportAmountMap(item.total_income);
      const expense=reportAmountMap(item.total_expense);
      const net=reportAmountMap(item.net_amount);
      rows.push([data.year,item.month+"月",currency,income.get(currency)||0,expense.get(currency)||0,net.get(currency)||0]);
    }
  }
  downloadReportCsv("家庭財務報表_年度_"+data.year+".csv",["年度","期間","幣別","總收入","總支出","淨收支"],rows);
}

function downloadCategoryReportCsv() {
  if(!categoryReportData) {
    notice("reports-notice","請先載入報表資料，再匯出。","error");
    return;
  }
  const data=categoryReportData;
  const rows=(data.categories||[]).map(item=>[
    item.category_type==="income"?"收入":"支出",
    item.category_name,
    item.currency_code,
    item.total_amount,
    item.transaction_count,
    Number(item.percentage||0).toFixed(2)
  ]);
  const suffix=[data.start_date||"不限開始日",data.end_date||"不限結束日"].join("_");
  downloadReportCsv("家庭財務報表_分類_"+suffix+".csv",["收支類型","分類名稱","幣別","金額","交易筆數","同幣別類型占比(%)"],rows);
}


function realizedFxMoney(value,currency) {
  const amount=Number(value||0);
  try {
    return new Intl.NumberFormat("zh-TW",{
      minimumFractionDigits:2,
      maximumFractionDigits:4
    }).format(amount)+" "+currency;
  } catch {
    return amount.toFixed(4)+" "+currency;
  }
}

async function downloadRealizedFxCsv() {
  if(!selectedFamilyId||!realizedFxReportData) {
    notice("reports-notice","請先載入匯兌損益報表，再下載 CSV。","error");
    return false;
  }
  const params=new URLSearchParams({family_id:String(selectedFamilyId)});
  const start=$("report-start-date").value,end=$("report-end-date").value;
  const accountId=$("realized-fx-account-filter").value;
  if(start)params.set("start_date",start);
  if(end)params.set("end_date",end);
  if(accountId)params.set("account_id",accountId);
  try {
    const response=await fetch("/reports/realized-fx-summary.csv?"+params.toString(),{
      headers:token()?{Authorization:"Bearer "+token()}:{}
    });
    if(!response.ok) {
      let message="下載失敗（HTTP "+response.status+"）";
      try { const body=await response.json();if(body.detail)message=body.detail; } catch {}
      throw new Error(message);
    }
    const blob=await response.blob();
    const disposition=response.headers.get("content-disposition")||"";
    const match=disposition.match(/filename="([^"]+)"/i);
    const link=document.createElement("a");
    const url=URL.createObjectURL(blob);
    link.href=url;
    link.download=match?match[1]:"realized-fx-report.csv";
    link.style.display="none";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    notice("reports-notice","已開始下載完整匯兌損益 CSV。","success");
    return true;
  } catch(error) {
    notice("reports-notice","匯兌損益 CSV 下載失敗："+error.message,"error");
    return false;
  }
}

function reportDateIso(value) {
  const text=String(value||"");
  return /^\d{4}-\d{2}-\d{2}$/.test(text)?text:"—";
}

function renderMonthlyDailyReport(data) {
  const host=$("monthly-daily-report-list");
  host.replaceChildren();
  const rows=data.daily_reports||[];
  $("monthly-daily-report-empty").classList.toggle("hidden",rows.length>0);
  if(!rows.length)return;
  const wrap=document.createElement("div");wrap.className="monthly-daily-table-wrap";
  const table=document.createElement("table");table.className="monthly-daily-table";
  const thead=document.createElement("thead"),headRow=document.createElement("tr");
  for(const label of ["日期","幣別","收入","支出","淨收支","筆數"]) {
    const th=document.createElement("th");th.scope="col";th.textContent=label;headRow.append(th);
  }
  thead.append(headRow);
  const tbody=document.createElement("tbody");
  for(const item of rows) {
    const tr=document.createElement("tr");
    const values=[
      reportDateIso(item.report_date),
      item.currency_code,
      money(item.total_income,item.currency_code),
      money(item.total_expense,item.currency_code),
      money(item.net_amount,item.currency_code),
      String(item.transaction_count||0)
    ];
    for(let index=0;index<values.length;index++) {
      const td=document.createElement("td");td.textContent=String(values[index]);
      if(index===0)td.className="monthly-daily-date";
      if(index>=2&&index<=4)td.className="numeric";
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead,tbody);wrap.append(table);host.append(wrap);
}

function renderMonthlyReport(data) {
  const host=$("monthly-report-summary");
  host.replaceChildren();
  $("monthly-report-period").textContent=data.year+" 年 "+data.month+" 月";
  $("monthly-report-count").textContent=data.transaction_count+" 筆交易";
  const currencies=reportCurrencies(data.total_income,data.total_expense,data.net_amount);
  $("monthly-report-empty").classList.toggle("hidden",currencies.length!==0);
  const income=reportAmountMap(data.total_income),expense=reportAmountMap(data.total_expense),net=reportAmountMap(data.net_amount);
  for(const currency of currencies) {
    const card=document.createElement("article");
    card.className="report-currency-card";
    const title=document.createElement("h4");title.textContent=currency;
    card.append(title);
    for(const [label,value,kind] of [["總收入",income.get(currency)||0,"income"],["總支出",expense.get(currency)||0,"expense"],["淨收支",net.get(currency)||0,"net"]]) {
      const row=document.createElement("div");row.className="report-metric "+kind;
      const name=document.createElement("span");name.textContent=label;
      const amount=document.createElement("strong");amount.textContent=money(value,currency);
      row.append(name,amount);card.append(row);
    }
    host.append(card);
  }
}

function renderYearlyReport(data) {
  const host=$("yearly-report-list");host.replaceChildren();
  const currencies=reportCurrencies(data.total_income,data.total_expense,data.net_amount);
  $("yearly-report-empty").classList.toggle("hidden",currencies.length!==0);
  const monthly=data.monthly_reports||[];
  for(const currency of currencies) {
    const block=document.createElement("article");block.className="yearly-currency-block";
    const title=document.createElement("h4");title.textContent=currency+" · "+data.year+" 年";
    block.append(title);
    const maxAmount=Math.max(1,...monthly.flatMap(item=>[reportAmountMap(item.total_income).get(currency)||0,reportAmountMap(item.total_expense).get(currency)||0]));
    for(const item of monthly) {
      const income=reportAmountMap(item.total_income).get(currency)||0;
      const expense=reportAmountMap(item.total_expense).get(currency)||0;
      const net=reportAmountMap(item.net_amount).get(currency)||0;
      const row=document.createElement("div");row.className="yearly-month-row";
      const month=document.createElement("strong");month.textContent=item.month+" 月";
      const bars=document.createElement("div");bars.className="yearly-bars";
      const incomeTrack=document.createElement("div");incomeTrack.className="yearly-bar-track";
      const incomeFill=document.createElement("div");incomeFill.className="yearly-bar-fill";incomeFill.style.width=(income/maxAmount*100)+"%";incomeTrack.append(incomeFill);
      const expenseTrack=document.createElement("div");expenseTrack.className="yearly-bar-track";
      const expenseFill=document.createElement("div");expenseFill.className="yearly-bar-fill expense";expenseFill.style.width=(expense/maxAmount*100)+"%";expenseTrack.append(expenseFill);
      bars.append(incomeTrack,expenseTrack);
      const netLabel=document.createElement("span");netLabel.className="yearly-month-net";netLabel.textContent="淨額 "+money(net,currency);
      row.append(month,bars,netLabel);block.append(row);
    }
    const legend=document.createElement("p");legend.className="tiny muted";legend.textContent="上方綠色：收入；下方橘色：支出。每個幣別使用自己的比例尺。";
    block.append(legend);host.append(block);
  }
}

function renderCategoryReport(data) {
  const host=$("category-report-list");host.replaceChildren();
  $("category-report-period").textContent=(data.start_date||"不限開始日")+" 至 "+(data.end_date||"不限結束日");
  const rows=data.categories||[];
  $("category-report-empty").classList.toggle("hidden",rows.length===0);
  for(const item of rows) {
    const card=document.createElement("article");card.className="category-report-item";
    const top=document.createElement("div");top.className="category-report-item-top";
    const name=document.createElement("strong");name.textContent=(item.category_type==="income"?"收入 · ":"支出 · ")+item.category_name;
    const amount=document.createElement("strong");amount.textContent=money(item.total_amount,item.currency_code);
    top.append(name,amount);
    const track=document.createElement("div");track.className="category-report-track";
    const fill=document.createElement("div");fill.className="category-report-fill";fill.style.width=Math.max(0,Math.min(100,Number(item.percentage||0)))+"%";track.append(fill);
    const meta=document.createElement("div");meta.className="category-report-meta tiny muted";
    const count=document.createElement("span");count.textContent=item.transaction_count+" 筆 · "+Number(item.percentage||0).toFixed(2)+"%";
    const currency=document.createElement("span");currency.textContent=item.currency_code;
    meta.append(count,currency);card.append(top,track,meta);host.append(card);
  }
}



function realizedFxAccountLabel(accountId) {
  const id=Number(accountId);
  const account=realizedFxAccounts.find(item=>Number(item.id)===id);
  if(!account)return "帳戶 #"+id;
  const currency=account.currency_code?" · "+account.currency_code:"";
  return account.name+"（#"+id+currency+"）";
}

function renderRealizedFxAccountFilter(data) {
  const select=$("realized-fx-account-filter");
  const selected=select.value;
  const ids=new Set([
    ...realizedFxAccounts.map(item=>Number(item.id)),
    ...(data.summary||[]).map(item=>Number(item.account_id)),
    ...(data.refunds||[]).map(item=>Number(item.account_id))
  ]);
  if(selected)ids.add(Number(selected));
  select.replaceChildren(new Option("全部帳戶",""));
  const accountMap=new Map(realizedFxAccounts.map(item=>[Number(item.id),item]));
  for(const id of [...ids].filter(Number.isFinite).sort((a,b)=>a-b)) {
    const account=accountMap.get(id);
    const label=account
      ?account.name+"（"+(account.currency_code||"") +" · #"+id+"）"
      :"帳戶 #"+id;
    select.add(new Option(label,String(id)));
  }
  select.value=selected&&ids.has(Number(selected))?selected:"";
  $("realized-fx-account-filter-hint").textContent=realizedFxAccounts.length
    ?"帳戶名稱依目前帳戶查看權限顯示；可選擇帳戶查看該帳戶的匯差。"
    :"目前無法讀取帳戶名稱，仍可使用報表中的帳戶編號篩選。";
}

async function loadRealizedFxAccounts() {
  const familyId=selectedFamilyId;
  if(realizedFxReportFamilyId!==familyId)$("realized-fx-account-filter").value="";
  realizedFxAccounts=[];
  realizedFxReportFamilyId=familyId;
  try {
    const result=await api("/accounts?family_id="+familyId+"&include_inactive=true");
    if(selectedFamilyId!==familyId||realizedFxReportFamilyId!==familyId)return false;
    realizedFxAccounts=result.accounts||[];
    return true;
  } catch {
    // reports.view does not imply accounts.view; keep the FX report usable by ID.
    if(selectedFamilyId===familyId&&realizedFxReportFamilyId===familyId)realizedFxAccounts=[];
    return false;
  }
}

async function loadRealizedFxReport() {
  if(!selectedFamilyId)return false;
  const familyId=selectedFamilyId;
  const requestId=++realizedFxReportRequestId;
  const params=new URLSearchParams({family_id:String(familyId)});
  const start=$("report-start-date").value,end=$("report-end-date").value;
  const accountId=$("realized-fx-account-filter").value;
  if(start)params.set("start_date",start);
  if(end)params.set("end_date",end);
  if(accountId)params.set("account_id",accountId);

  realizedFxReportData=null;
  $("export-realized-fx-report").disabled=true;
  $("realized-fx-loading").classList.remove("hidden");
  $("realized-fx-status").textContent="";
  try {
    const data=await api("/reports/realized-fx-summary?"+params.toString());
    if(selectedFamilyId!==familyId||requestId!==realizedFxReportRequestId)return false;
    realizedFxReportData=data;
    renderRealizedFxReport(data);
    $("export-realized-fx-report").disabled=false;
    $("realized-fx-status").textContent="共 "+(data.refund_count||0)+" 筆有效匯差退款。";
    return true;
  } catch(error) {
    if(selectedFamilyId!==familyId||requestId!==realizedFxReportRequestId)return false;
    realizedFxReportData=null;
    $("realized-fx-summary-grid").replaceChildren();
    $("realized-fx-details-list").replaceChildren();
    $("realized-fx-empty").classList.add("hidden");
    $("realized-fx-details-empty").classList.remove("hidden");
    $("realized-fx-status").textContent="匯兌報表載入失敗："+error.message;
    return false;
  } finally {
    if(requestId===realizedFxReportRequestId)$("realized-fx-loading").classList.add("hidden");
  }
}

function renderRealizedFxReport(data) {
  renderRealizedFxAccountFilter(data);
  const host=$("realized-fx-summary-grid");
  host.replaceChildren();
  const groups=data.summary||[];
  $("realized-fx-empty").classList.toggle("hidden",groups.length>0);
  for(const item of groups) {
    const card=document.createElement("article");
    card.className="fx-summary-card";
    const title=document.createElement("h4");
    title.textContent=item.month+" · "+realizedFxAccountLabel(item.account_id);
    const metrics=document.createElement("div");
    metrics.className="fx-summary-metrics";
    for(const [label,value,kind] of [
      ["匯兌收益",item.gross_gain_amount,"gain"],
      ["匯兌損失",item.gross_loss_amount,"loss"],
      ["淨匯差",item.net_amount,"net"]
    ]) {
      const metric=document.createElement("div");
      metric.className="fx-summary-metric "+kind;
      const name=document.createElement("span");name.textContent=label;
      const amount=document.createElement("strong");
      const number=Number(value||0);
      amount.textContent=(kind==="net"&&number>0?"+":"")+realizedFxMoney(value,item.account_currency_code);
      metric.append(name,amount);metrics.append(metric);
    }
    const count=document.createElement("p");
    count.className="tiny muted";
    count.textContent=item.refund_count+" 筆有效退款匯差";
    card.append(title,metrics,count);host.append(card);
  }

  const detailHost=$("realized-fx-details-list");
  detailHost.replaceChildren();
  const refunds=data.refunds||[];
  $("realized-fx-details-count").textContent=refunds.length+" 筆";
  for(const item of refunds) {
    const card=document.createElement("article");card.className="fx-refund-row";
    const heading=document.createElement("div");heading.className="fx-refund-heading";
    const label=document.createElement("strong");
    label.textContent=String(item.payment_date||"").slice(0,10)+" · "+(item.bill_title||"帳單");
    const result=document.createElement("span");result.className="fx-refund-result "+item.result;
    result.textContent=item.result==="gain"?"匯兌收益":"匯兌損失";
    heading.append(label,result);
    const amount=document.createElement("p");amount.className="fx-refund-amount";
    amount.textContent="退款 "+realizedFxMoney(item.refund_amount,item.bill_currency_code)
      +" · 實際退回 "+realizedFxMoney(item.account_amount,item.account_currency_code);
    const rate=document.createElement("p");rate.className="tiny muted";
    rate.textContent=realizedFxAccountLabel(item.account_id)+" · 原付款匯率 "+item.original_exchange_rate
      +" · 退款匯率 "+item.refund_exchange_rate;
    const difference=document.createElement("p");difference.className="fx-refund-difference";
    difference.textContent=(item.result==="gain"?"收益 +":"損失 ")
      +realizedFxMoney(item.exchange_difference,item.account_currency_code);
    card.append(heading,amount,rate,difference);detailHost.append(card);
  }
  $("realized-fx-details-empty").classList.toggle("hidden",refunds.length>0);
}

async function loadFinancialReports() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再查看財務報表。","error");return false;}
  const year=Number($("report-year").value),month=Number($("report-month").value);
  const start=$("report-start-date").value,end=$("report-end-date").value;
  if(!Number.isInteger(year)||year<2000||year>2100){notice("reports-notice","報表年份必須介於 2000 至 2100。","error");return false;}
  if(start&&end&&start>end){notice("reports-notice","分類開始日期不可晚於結束日期。","error");return false;}
  monthlyReportData=null;yearlyReportData=null;categoryReportData=null;realizedFxReportData=null;
  setReportExportAvailability(false);
  $("reports-loading").classList.remove("hidden");clearNotice("reports-notice");
  try {
    const categoryParams=new URLSearchParams({family_id:String(selectedFamilyId)});
    if(start)categoryParams.set("start_date",start);
    if(end)categoryParams.set("end_date",end);
    if($("report-category-type").value)categoryParams.set("transaction_type",$("report-category-type").value);
    const [monthly,yearly,categories]=await Promise.all([
      api("/reports/monthly-summary?family_id="+selectedFamilyId+"&year="+year+"&month="+month),
      api("/reports/yearly-summary?family_id="+selectedFamilyId+"&year="+year),
      api("/reports/category-summary?"+categoryParams.toString())
    ]);
    monthlyReportData=monthly;yearlyReportData=yearly;categoryReportData=categories;
    renderMonthlyReport(monthly);renderMonthlyDailyReport(monthly);renderYearlyReport(yearly);renderCategoryReport(categories);
    await loadRealizedFxAccounts();
    await loadRealizedFxReport();
    if(monthlyBudgetsFeatureEnabled&&window.FamilyFinanceMonthlyBudgets){
      void window.FamilyFinanceMonthlyBudgets.load();
    }
    setReportExportAvailability(true);
    notice("reports-notice","財務報表已更新。","success");
    return true;
  } catch(error) {
    notice("reports-notice","報表載入失敗："+error.message,"error");
    return false;
  } finally {
    $("reports-loading").classList.add("hidden");
  }
}

function openFinancialReports() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再查看財務報表。","error");return;}
  const now=new Date(),year=now.getFullYear(),month=now.getMonth()+1;
  $("report-year").value=String(year);
  $("report-month").value=String(month);
  const first=new Date(year,month-1,1);
  const last=new Date(year,month,0);
  const iso=date=>date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
  $("report-start-date").value=iso(first);$("report-end-date").value=iso(last);
  $("reports-view").classList.remove("hidden");
  $("reports-view").scrollIntoView({behavior:"smooth",block:"start"});
  loadFinancialReports();
}

$("open-reports").addEventListener("click",openFinancialReports);
$("home-finance-summary-refresh").addEventListener("click",()=>{void loadHomeFinanceSummary();});
$("home-finance-summary-open-reports").addEventListener("click",()=>{$("open-reports").click();});
$("close-reports").addEventListener("click",()=>{$("reports-view").classList.add("hidden");});
$("refresh-reports").addEventListener("click",loadFinancialReports);
$("apply-reports").addEventListener("click",loadFinancialReports);
$("export-monthly-report").addEventListener("click",downloadMonthlyReportCsv);
$("export-yearly-report").addEventListener("click",downloadYearlyReportCsv);
$("export-category-report").addEventListener("click",downloadCategoryReportCsv);
$("apply-realized-fx-filter").addEventListener("click",loadRealizedFxReport);
$("export-realized-fx-report").addEventListener("click",downloadRealizedFxCsv);


// --------------------------------------------------
// G-02-10：家庭成員名單與邀請
// --------------------------------------------------
function renderFamilyMembers(members) {
  const host = $("family-members-list");
  host.replaceChildren();
  $("family-members-count").textContent = members.length + " 位成員";
  $("family-members-empty").classList.toggle("hidden", members.length > 0);
  for (const member of members) {
    const card = document.createElement("article");
    card.className = "family-member-card";
    const identity = document.createElement("div");
    identity.className = "family-member-identity";
    const name = document.createElement("strong");
    name.textContent = (member.display_name || "未設定名稱") + (member.is_me ? "（我）" : "");
    const email = document.createElement("span");
    email.className = "tiny muted";
    email.textContent = member.email;
    identity.append(name, email);
    const roles = document.createElement("div");
    roles.className = "family-member-roles";
    for (const role of (member.roles || [])) {
      const tag = document.createElement("span");
      tag.className = "member-role-tag";
      tag.textContent = role;
      roles.append(tag);
    }
    if (!member.roles || member.roles.length === 0) {
      const none = document.createElement("span");
      none.className = "tiny muted";
      none.textContent = "尚未指派角色";
      roles.append(none);
    }
    card.append(identity, roles);

    if (member.can_remove) {
      const actions = document.createElement("div");
      actions.className = "family-member-actions";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger small";
      remove.textContent = "移除成員";
      remove.addEventListener("click", async () => {
        const label = member.display_name || member.email || "這位成員";
        const accepted = window.confirm(
          "確定要將「" + label + "」移出目前家庭？\n\n" +
          "對方將無法再查看此家庭資料，但使用者帳號、既有帳務及歷史紀錄都會保留。\n" +
          "日後仍可重新邀請，重新加入時會先套用「一般成員」角色。"
        );
        if (!accepted) return;
        remove.disabled = true;
        try {
          const result = await api(
            "/families/" + selectedFamilyId + "/members/" + member.family_member_id,
            {method: "DELETE"}
          );
          await loadFamilyMembers();
          await loadFamilyInvitations();
          notice("family-members-notice", result.message || "家庭成員已移除。", "success");
        } catch (error) {
          notice("family-members-notice", "移除成員失敗：" + error.message, "error");
          remove.disabled = false;
        }
      });
      actions.append(remove);
      card.append(actions);
    }

    host.append(card);
  }
}

async function loadFamilyMembers() {
  if (!selectedFamilyId) {
    notice("notice-app", "請先建立或選擇家庭，再管理家庭成員。", "error");
    return;
  }
  $("family-members-loading").classList.remove("hidden");
  clearNotice("family-members-notice");
  try {
    const result = await api("/families/" + selectedFamilyId + "/members");
    renderFamilyMembers(result.members || []);
  } catch (error) {
    notice("family-members-notice", "家庭成員載入失敗：" + error.message, "error");
    $("family-members-list").replaceChildren();
    $("family-members-count").textContent = "—";
  } finally {
    $("family-members-loading").classList.add("hidden");
  }
}

function openFamilyMembers() {
  if (!selectedFamilyId) {
    notice("notice-app", "請先建立或選擇家庭，再管理家庭成員。", "error");
    return;
  }
  $("family-members-view").classList.remove("hidden");
  $("family-members-view").scrollIntoView({behavior: "smooth", block: "start"});
  loadFamilyMembers();
  loadFamilyInvitations();
}

$("open-family-members").addEventListener("click", openFamilyMembers);
$("close-family-members").addEventListener("click", () => {
  $("family-members-view").classList.add("hidden");
});
$("refresh-family-members").addEventListener("click", async () => { await loadFamilyMembers(); await loadFamilyInvitations(); });
$("copy-family-invite-link").addEventListener("click", async () => { const value = $("family-invite-url").value; if (!value) return; try { await navigator.clipboard.writeText(value); notice("family-members-notice", "邀請連結已複製。", "success"); } catch { $("family-invite-url").select(); notice("family-members-notice", "瀏覽器無法自動複製，已選取連結，請手動複製。", "error"); } });
$("family-member-invite-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedFamilyId) return;
  const button = $("family-member-invite-submit");
  button.disabled = true;
  clearNotice("family-members-notice");
  try {
    const email = $("family-member-email").value.trim();
    const result = await api("/families/" + selectedFamilyId + "/invitations", {
      method: "POST",
      body: JSON.stringify({email})
    });
    $("family-member-email").value = "";
    $("family-invite-url").value = result.invite_url;
    $("family-invite-link-panel").classList.remove("hidden");
    await loadFamilyInvitations();
    notice("family-members-notice", "邀請已建立。請複製邀請連結傳給家人；家人須使用此 Email 的 Google 帳號登入並接受邀請。", "success");
  } catch (error) {
    notice("family-members-notice", "邀請失敗：" + error.message, "error");
  } finally {
    button.disabled = false;
  }
});



async function loadFamilyInvitations() {
  if (!selectedFamilyId) return;
  const host = $("family-invitations-list");
  if (!host) return;
  host.replaceChildren();
  try {
    const result = await api("/families/" + selectedFamilyId + "/invitations");
    for (const invitation of (result.invitations || [])) {
      const row = document.createElement("article");
      row.className = "family-invitation-row";
      const info = document.createElement("div");
      const email = document.createElement("strong");
      email.textContent = invitation.email;
      const expiry = document.createElement("p");
      expiry.className = "tiny muted";
      expiry.textContent = "邀請人：" + invitation.invited_by + " · 到期：" + new Date(invitation.expires_at).toLocaleString("zh-TW");
      info.append(email, expiry);
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.className = "danger small";
      revoke.textContent = "撤銷邀請";
      revoke.addEventListener("click", async () => {
        if (!window.confirm("確定撤銷寄給 " + invitation.email + " 的邀請？")) return;
        try {
          await api("/families/" + selectedFamilyId + "/invitations/" + invitation.invitation_id, {method:"DELETE"});
          await loadFamilyInvitations();
          notice("family-members-notice", "邀請已撤銷。", "success");
        } catch (error) {
          notice("family-members-notice", error.message, "error");
        }
      });
      row.append(info, revoke);
      host.append(row);
    }
    $("family-invitations-empty").classList.toggle("hidden", (result.invitations || []).length > 0);
  } catch (error) {
    $("family-invitations-empty").classList.remove("hidden");
    $("family-invitations-empty").textContent = "待接受邀請載入失敗：" + error.message;
  }
}

function captureFamilyInvitationToken() {
  const params = new URLSearchParams(window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "");
  const inviteToken = params.get("invite");
  if (inviteToken) {
    sessionStorage.setItem(INVITE_TOKEN_KEY, inviteToken);
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
  }
}

async function handlePendingFamilyInvitation() {
  const inviteToken = sessionStorage.getItem(INVITE_TOKEN_KEY);
  if (!inviteToken) return;
  try {
    const result = await api("/families/invitations/accept", {
      method: "POST",
      body: JSON.stringify({token: inviteToken})
    });
    sessionStorage.removeItem(INVITE_TOKEN_KEY);
    selectedFamilyId = result.family_id;
    await loadFamilies();
    notice("notice-app", "已成功加入家庭！系統已先指派「一般成員」角色，家庭管理員可再調整權限。", "success");
  } catch (error) {
    if ([404, 409, 410].includes(error.status)) sessionStorage.removeItem(INVITE_TOKEN_KEY);
    notice("notice-app", error.message + "。若目前登入的不是受邀 Google 帳號，請先登出再使用正確帳號登入。", "error");
  }
}

// --------------------------------------------------
// G-02-11：角色、細項權限及成員角色指派
// --------------------------------------------------
let familyRoles = [];
let familyMembersForRoles = [];
let familyPermissionCatalog = [];
let editingFamilyRoleId = null;

const ROLE_CATEGORY_NAMES = {
  dashboard:"儀表板", transactions:"帳務紀錄", accounts:"帳戶管理",
  categories:"收支分類", bills:"帳單管理", recurring_bills:"定期帳單",
  payments:"帳單付款", reconciliation:"帳務對帳", reports:"財務報表",
  notifications:"通知", exports:"匯出管理", imports:"資料匯入",
  attachments:"附件", ocr:"文字辨識", family:"家庭設定",
  members:"家庭成員", roles:"角色權限", audit_logs:"稽核紀錄",
  backups:"備份管理", exchange_rates:"匯率管理"
};

function canGrantPermission(code) {
  return familyPermissionCatalog.some(permission => permission.code === code && permission.grantable === true);
}

function refreshRolePermissionControls() {
  $("new-family-role").classList.toggle("hidden", !canGrantPermission("roles.create"));
  $("family-role-form").classList.add("hidden");
}

function renderFamilyRoles() {
  const host = $("family-roles-list");
  host.replaceChildren();
  if (!familyRoles.length) {
    const empty = document.createElement("p");
    empty.className = "muted tiny";
    empty.textContent = "目前沒有可顯示的角色，或目前帳號沒有查看角色的權限。";
    host.append(empty);
  }
  for (const role of familyRoles) {
    const card = document.createElement("article");
    card.className = "family-role-card";
    const top = document.createElement("div");
    top.className = "family-role-card-top";
    const info = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = role.name + (role.is_system ? "（系統預設）" : "");
    const desc = document.createElement("p");
    desc.className = "tiny muted";
    desc.textContent = role.description || "未設定說明";
    const meta = document.createElement("span");
    meta.className = "tiny muted";
    meta.textContent = role.permission_codes.length + " 項權限 · " + role.assigned_member_count + " 位成員";
    info.append(name, desc, meta);
    top.append(info);
    const actions = document.createElement("div");
    actions.className = "form-actions";
    if (!role.is_system) {
      if (canGrantPermission("roles.update")) {
        const edit = document.createElement("button");
        edit.type = "button"; edit.className = "secondary small"; edit.textContent = "編輯";
        edit.addEventListener("click", () => openFamilyRoleEditor(role));
        actions.append(edit);
      }
      if (canGrantPermission("roles.void")) {
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "danger small"; remove.textContent = "作廢";
        remove.addEventListener("click", () => voidFamilyRole(role));
        actions.append(remove);
      }
      if (!actions.childElementCount) {
        const locked = document.createElement("span");
        locked.className = "tiny muted"; locked.textContent = "目前無管理權限";
        actions.append(locked);
      }
    } else {
      const locked = document.createElement("span");
      locked.className = "member-role-tag"; locked.textContent = "受保護";
      actions.append(locked);
    }
    card.append(top, actions);
    host.append(card);
  }
}

function renderRolePermissionEditor(selectedCodes = [], selectedScopes = {}) {
  const host = $("family-role-permissions");
  host.replaceChildren();
  const grouped = new Map();
  for (const permission of familyPermissionCatalog) {
    if (!grouped.has(permission.category)) grouped.set(permission.category, []);
    grouped.get(permission.category).push(permission);
  }
  for (const [category, permissions] of grouped) {
    const group = document.createElement("section");
    group.className = "role-permission-group";
    const heading = document.createElement("h4");
    heading.textContent = ROLE_CATEGORY_NAMES[category] || "其他功能";
    group.append(heading);
    for (const permission of permissions) {
      const label = document.createElement("label");
      label.className = "role-permission-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.permissionCode = permission.code;
      checkbox.checked = selectedCodes.includes(permission.code);
      checkbox.disabled = !permission.grantable && !checkbox.checked;
      const textWrap = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = permission.name;
      const description = document.createElement("small");
      description.className = "muted";
      description.textContent = permission.description || "";
      textWrap.append(title, description);
      label.append(checkbox, textWrap);
      group.append(label);
    }
    host.append(group);
  }
  renderRoleScopeEditor(selectedScopes);
}

function renderRoleScopeEditor(selectedScopes = {}) {
  const host = $("family-role-scopes");
  host.replaceChildren();
  const categories = new Set(
    [...$("family-role-permissions").querySelectorAll("input:checked")]
      .map(input => input.dataset.permissionCode.split(".")[0])
  );
  for (const category of [...categories].sort()) {
    const label = document.createElement("label");
    label.className = "field role-scope-field";
    const title = document.createElement("span");
    title.textContent = (ROLE_CATEGORY_NAMES[category] || category) + "資料範圍";
    const select = document.createElement("select");
    select.dataset.scopeResource = category;
    for (const [value, text] of [["own","僅自己建立的資料"],["family","整個家庭的資料"]]) {
      const option = document.createElement("option");
      option.value = value; option.textContent = text;
      select.append(option);
    }
    select.value = selectedScopes[category] || "own";
    label.append(title, select);
    host.append(label);
  }
}

function openFamilyRoleEditor(role = null) {
  editingFamilyRoleId = role ? role.id : null;
  $("family-role-form-title").textContent = role ? "編輯自訂角色" : "建立自訂角色";
  $("family-role-name").value = role ? role.name : "";
  $("family-role-description").value = role ? (role.description || "") : "";
  renderRolePermissionEditor(role ? role.permission_codes : [], role ? role.data_scopes : {});
  $("family-role-form").classList.remove("hidden");
  $("family-role-form").scrollIntoView({behavior:"smooth", block:"start"});
}

function renderRoleMembers() {
  const host = $("family-role-members");
  host.replaceChildren();
  for (const member of familyMembersForRoles) {
    const card = document.createElement("article");
    card.className = "family-role-member-card";
    const identity = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = (member.display_name || "未設定名稱") + (member.is_me ? "（我）" : "");
    const email = document.createElement("span");
    email.className = "tiny muted"; email.textContent = member.email;
    identity.append(name, email);
    const controls = document.createElement("div");
    controls.className = "family-role-member-controls";
    if (!canGrantPermission("roles.assign")) {
      const currentRoles = document.createElement("span");
      currentRoles.className = "tiny muted";
      currentRoles.textContent = (member.roles || []).join("、") || "尚未指派角色";
      card.append(identity, currentRoles);
      host.append(card);
      continue;
    }
    const select = document.createElement("select");
    select.multiple = true;
    select.size = Math.min(Math.max(familyRoles.length, 2), 5);
    select.setAttribute("aria-label", "選擇" + (member.display_name || member.email) + "的角色");
    for (const role of familyRoles) {
      const option = document.createElement("option");
      option.value = String(role.id); option.textContent = role.name;
      option.selected = (member.role_ids || []).includes(role.id);
      select.append(option);
    }
    const save = document.createElement("button");
    save.type = "button"; save.className = "primary small"; save.textContent = "儲存指派";
    save.addEventListener("click", async () => {
      const roleIds = [...select.selectedOptions].map(option => Number(option.value));
      if (!roleIds.length) {
        notice("family-roles-notice", "每位有效成員至少必須保留一個角色。", "error");
        return;
      }
      save.disabled = true;
      try {
        await api("/families/" + selectedFamilyId + "/members/" + member.family_member_id + "/roles", {
          method:"PUT", body:JSON.stringify({role_ids:roleIds})
        });
        notice("family-roles-notice", "已更新 " + (member.display_name || member.email) + " 的角色。", "success");
        await loadFamilyRoles();
      } catch (error) {
        notice("family-roles-notice", "角色指派失敗：" + error.message, "error");
      } finally { save.disabled = false; }
    });
    controls.append(select, save);
    card.append(identity, controls);
    host.append(card);
  }
}

async function loadFamilyRoles() {
  if (!selectedFamilyId) return;
  clearNotice("family-roles-notice");
  try {
    const [roleResult, permissionResult, memberResult] = await Promise.all([
      api("/families/" + selectedFamilyId + "/roles"),
      api("/families/" + selectedFamilyId + "/permissions"),
      api("/families/" + selectedFamilyId + "/members")
    ]);
    familyRoles = roleResult.roles || [];
    familyPermissionCatalog = permissionResult.permissions || [];
    familyMembersForRoles = memberResult.members || [];
    refreshRolePermissionControls();
    renderFamilyRoles();
    renderRoleMembers();
  } catch (error) {
    notice("family-roles-notice", "角色資料載入失敗：" + error.message, "error");
    $("family-roles-list").replaceChildren();
    $("family-role-members").replaceChildren();
  }
}

async function openFamilyRoles() {
  if (!selectedFamilyId) {
    notice("notice-app", "請先建立或選擇家庭，再管理角色與權限。", "error");
    return;
  }
  $("family-roles-view").classList.remove("hidden");
  $("family-roles-view").scrollIntoView({behavior:"smooth", block:"start"});
  await loadFamilyRoles();
}

$("open-family-roles").addEventListener("click", openFamilyRoles);
$("close-family-roles").addEventListener("click", () => $("family-roles-view").classList.add("hidden"));
$("refresh-family-roles").addEventListener("click", loadFamilyRoles);
$("new-family-role").addEventListener("click", () => openFamilyRoleEditor());
$("cancel-family-role").addEventListener("click", () => {
  $("family-role-form").classList.add("hidden");
  editingFamilyRoleId = null;
});
$("family-role-permissions").addEventListener("change", event => {
  if (event.target.matches("input[data-permission-code]")) renderRoleScopeEditor();
});
$("family-role-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("save-family-role");
  button.disabled = true;
  try {
    const permissionCodes = [...$("family-role-permissions").querySelectorAll("input:checked")]
      .map(input => input.dataset.permissionCode);
    const dataScopes = {};
    for (const select of $("family-role-scopes").querySelectorAll("select[data-scope-resource]")) {
      dataScopes[select.dataset.scopeResource] = select.value;
    }
    const payload = {
      name:$("family-role-name").value.trim(),
      description:$("family-role-description").value.trim() || null,
      permission_codes:permissionCodes,
      data_scopes:dataScopes
    };
    const path = "/families/" + selectedFamilyId + "/roles" + (editingFamilyRoleId ? "/" + editingFamilyRoleId : "");
    await api(path, {method:editingFamilyRoleId ? "PATCH" : "POST", body:JSON.stringify(payload)});
    $("family-role-form").classList.add("hidden");
    editingFamilyRoleId = null;
    notice("family-roles-notice", "角色設定已儲存。", "success");
    await loadFamilyRoles();
  } catch (error) {
    notice("family-roles-notice", "儲存角色失敗：" + error.message, "error");
  } finally { button.disabled = false; }
});

async function voidFamilyRole(role) {
  if (!window.confirm("確定作廢自訂角色「" + role.name + "」？此操作不會刪除歷史資料。")) return;
  try {
    await api("/families/" + selectedFamilyId + "/roles/" + role.id, {method:"DELETE"});
    notice("family-roles-notice", "自訂角色已作廢。", "success");
    await loadFamilyRoles();
  } catch (error) {
    notice("family-roles-notice", "作廢角色失敗：" + error.message, "error");
  }
}


// --------------------------------------------------
// G-02-12：家庭稽核紀錄查詢
// --------------------------------------------------
let auditLogOffset = 0;
const AUDIT_LOG_LIMIT = 50;
const AUDIT_ACTION_LABELS = {
  "role.create":"建立角色", "role.update":"修改角色權限",
  "role.void":"作廢角色", "member.roles.update":"調整成員角色",
  "transaction.create":"新增帳務", "transaction.update":"修改帳務",
  "transaction.void":"作廢帳務", "account.create":"新增帳戶",
  "account.update":"修改帳戶", "account.void":"作廢帳戶"
};

function renderAuditLogs(records) {
  const host = $("audit-logs-list");
  host.replaceChildren();
  $("audit-logs-empty").classList.toggle("hidden", records.length > 0);
  for (const record of records) {
    const card = document.createElement("article");
    card.className = "audit-log-card";
    const top = document.createElement("div");
    top.className = "audit-log-card-top";
    const summary = document.createElement("div");
    const action = document.createElement("strong");
    action.textContent = AUDIT_ACTION_LABELS[record.action] || record.action;
    const details = document.createElement("p");
    details.className = "tiny muted";
    details.textContent = (record.actor_name || "未知操作者") + " · " + (record.actor_email || "系統操作");
    const entity = document.createElement("span");
    entity.className = "member-role-tag";
    entity.textContent = record.entity_type + (record.entity_id ? " #" + record.entity_id : "");
    summary.append(action, details, entity);
    const time = document.createElement("time");
    time.className = "tiny muted audit-log-time";
    time.textContent = record.created_at ? new Date(record.created_at).toLocaleString("zh-TW", {hour12:false}) : "時間未知";
    top.append(summary, time);
    card.append(top);
    if (record.description) {
      const description = document.createElement("p");
      description.className = "audit-log-description";
      description.textContent = record.description;
      card.append(description);
    }
    if (record.old_values || record.new_values) {
      const disclosure = document.createElement("details");
      disclosure.className = "audit-log-values";
      const label = document.createElement("summary");
      label.textContent = "查看異動內容";
      const values = document.createElement("div");
      values.className = "audit-log-value-grid";
      if (record.old_values) {
        const old = document.createElement("div");
        const oldTitle = document.createElement("strong");
        oldTitle.textContent = "異動前";
        const oldPre = document.createElement("pre");
        oldPre.textContent = JSON.stringify(record.old_values, null, 2);
        old.append(oldTitle, oldPre);
        values.append(old);
      }
      if (record.new_values) {
        const next = document.createElement("div");
        const nextTitle = document.createElement("strong");
        nextTitle.textContent = "異動後";
        const nextPre = document.createElement("pre");
        nextPre.textContent = JSON.stringify(record.new_values, null, 2);
        next.append(nextTitle, nextPre);
        values.append(next);
      }
      disclosure.append(label, values);
      card.append(disclosure);
    }
    host.append(card);
  }
}

async function loadAuditLogs() {
  if (!selectedFamilyId) return;
  $("audit-logs-loading").classList.remove("hidden");
  clearNotice("audit-logs-notice");
  try {
    const params = new URLSearchParams({limit:String(AUDIT_LOG_LIMIT), offset:String(auditLogOffset)});
    const start = $("audit-log-start-date").value;
    const end = $("audit-log-end-date").value;
    const action = $("audit-log-action").value.trim();
    const entity = $("audit-log-entity").value.trim();
    if (start) params.set("start_date", start);
    if (end) params.set("end_date", end);
    if (action) params.set("action", action);
    if (entity) params.set("entity_type", entity);
    const result = await api("/families/" + selectedFamilyId + "/audit-logs?" + params.toString());
    renderAuditLogs(result.records || []);
    $("audit-logs-count").textContent = result.total + " 筆紀錄";
    $("audit-logs-scope").textContent = result.scope === "family" ? "目前可查看全家庭紀錄" : "目前僅顯示自己執行的紀錄";
    const page = Math.floor(auditLogOffset / AUDIT_LOG_LIMIT) + 1;
    $("audit-log-page-label").textContent = "第 " + page + " 頁";
    $("audit-log-prev").disabled = auditLogOffset === 0;
    $("audit-log-next").disabled = auditLogOffset + AUDIT_LOG_LIMIT >= result.total;
  } catch (error) {
    notice("audit-logs-notice", "稽核紀錄載入失敗：" + error.message, "error");
    $("audit-logs-list").replaceChildren();
    $("audit-logs-count").textContent = "—";
    $("audit-logs-scope").textContent = "無法取得資料範圍";
  } finally {
    $("audit-logs-loading").classList.add("hidden");
  }
}

async function openAuditLogs() {
  if (!selectedFamilyId) {
    notice("notice-app", "請先建立或選擇家庭，再查看稽核紀錄。", "error");
    return;
  }
  $("audit-logs-view").classList.remove("hidden");
  $("audit-logs-view").scrollIntoView({behavior:"smooth", block:"start"});
  auditLogOffset = 0;
  await loadAuditLogs();
}

$("open-audit-logs").addEventListener("click", openAuditLogs);
$("close-audit-logs").addEventListener("click", () => $("audit-logs-view").classList.add("hidden"));
$("refresh-audit-logs").addEventListener("click", loadAuditLogs);
$("audit-log-filter-form").addEventListener("submit", event => {
  event.preventDefault();
  auditLogOffset = 0;
  loadAuditLogs();
});
$("clear-audit-log-filters").addEventListener("click", () => {
  $("audit-log-filter-form").reset();
  auditLogOffset = 0;
  loadAuditLogs();
});
$("audit-log-prev").addEventListener("click", () => {
  auditLogOffset = Math.max(0, auditLogOffset - AUDIT_LOG_LIMIT);
  loadAuditLogs();
});
$("audit-log-next").addEventListener("click", () => {
  auditLogOffset += AUDIT_LOG_LIMIT;
  loadAuditLogs();
});

/* G-02-13: family category management */
let categoryRows = [], editingCategoryId = null;
function renderCategories(){
 const host=$("categories-list");host.replaceChildren();$("categories-empty").classList.toggle("hidden",categoryRows.length>0);$("categories-count").textContent=categoryRows.length+" 個分類";
 for(const row of categoryRows){
  const card=document.createElement("article");card.className="category-admin-card";
  const info=document.createElement("div");info.className="category-admin-info";
  const name=document.createElement("strong");name.textContent=(row.icon?row.icon+" ":"")+row.name;
  const parent=categoryRows.find(item=>item.id===row.parent_id);
  const meta=document.createElement("p");meta.className="tiny muted";meta.textContent=(row.category_type==="income"?"收入":"支出")+(parent?" · 上層："+parent.name:" · 頂層")+" · 排序 "+row.sort_order+(row.is_system?" · 系統分類":" · 家庭自訂")+(row.is_active?"":" · 已停用");
  info.append(name,meta);card.append(info);const actions=document.createElement("div");actions.className="category-admin-actions";
  if(!row.is_system&&row.family_id===selectedFamilyId&&row.is_active){
   const edit=document.createElement("button");edit.type="button";edit.className="secondary small";edit.textContent="編輯";edit.addEventListener("click",()=>openCategoryForm(row));
   const disable=document.createElement("button");disable.type="button";disable.className="secondary small";disable.textContent="停用";disable.addEventListener("click",async()=>{if(!window.confirm("確定停用「"+row.name+"」？歷史資料會保留。"))return;try{await api("/categories/"+row.id+"?family_id="+selectedFamilyId,{method:"DELETE"});notice("categories-notice","分類已停用。");await loadCategories();}catch(error){notice("categories-notice",error.message,"error");}});
   actions.append(edit,disable);
  }else{const tag=document.createElement("span");tag.className="tiny muted";tag.textContent=row.is_system?"唯讀":"已停用（保留紀錄）";actions.append(tag);}
  card.append(actions);host.append(card);
 }
}
function populateCategoryParents(type,id=null){const select=$("category-parent");select.replaceChildren(new Option("無（頂層分類）",""));for(const row of categoryRows.filter(x=>x.is_active&&x.category_type===type&&x.id!==id))select.add(new Option((row.is_system?"系統 · ":"")+row.name,String(row.id)));}
async function loadCategories(){if(!selectedFamilyId)return;$("categories-loading").classList.remove("hidden");clearNotice("categories-notice");try{const params=new URLSearchParams({family_id:String(selectedFamilyId),include_inactive:String($("category-include-inactive").checked)});if($("category-filter-type").value)params.set("category_type",$("category-filter-type").value);const result=await api("/categories?"+params.toString());categoryRows=result.categories||[];renderCategories();}catch(error){categoryRows=[];renderCategories();notice("categories-notice","分類載入失敗："+error.message,"error");}finally{$("categories-loading").classList.add("hidden");}}
function openCategoryForm(row=null){editingCategoryId=row?row.id:null;$("category-form").reset();$("category-form-title").textContent=row?"編輯分類":"新增分類";$("category-submit").textContent=row?"儲存修改":"新增分類";$("category-type").disabled=Boolean(row);$("category-type").value=row?row.category_type:($("category-filter-type").value||"expense");populateCategoryParents($("category-type").value,row?row.id:null);$("category-parent").value=row&&row.parent_id?String(row.parent_id):"";$("category-name").value=row?row.name:"";$("category-sort-order").value=row?String(row.sort_order):"0";$("category-icon").value=row&&row.icon?row.icon:"";$("category-color").value=row&&row.color?row.color:"";$("category-note").value=row&&row.note?row.note:"";$("category-form-panel").classList.remove("hidden");$("category-form-panel").scrollIntoView({behavior:"smooth",block:"center"});}
async function openCategories(){if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理收支分類。","error");return;}$("categories-view").classList.remove("hidden");$("categories-view").scrollIntoView({behavior:"smooth",block:"start"});await loadCategories();}
$("open-categories").addEventListener("click",openCategories);$("close-categories").addEventListener("click",()=>$("categories-view").classList.add("hidden"));$("add-category-button").addEventListener("click",()=>openCategoryForm());$("category-cancel").addEventListener("click",()=>{$("category-form-panel").classList.add("hidden");editingCategoryId=null;});$("refresh-categories").addEventListener("click",loadCategories);$("category-filter-type").addEventListener("change",loadCategories);$("category-include-inactive").addEventListener("change",loadCategories);$("category-type").addEventListener("change",()=>populateCategoryParents($("category-type").value,editingCategoryId));
$("category-form").addEventListener("submit",async event=>{event.preventDefault();const payload={category_type:$("category-type").value,name:$("category-name").value.trim(),parent_id:$("category-parent").value?Number($("category-parent").value):null,sort_order:Number($("category-sort-order").value),icon:$("category-icon").value.trim()||null,color:$("category-color").value.trim()||null,note:$("category-note").value.trim()||null};try{const path="/categories"+(editingCategoryId?"/"+editingCategoryId:"")+"?family_id="+selectedFamilyId;await api(path,{method:editingCategoryId?"PATCH":"POST",body:JSON.stringify(payload)});$("category-form-panel").classList.add("hidden");editingCategoryId=null;notice("categories-notice","分類已成功儲存。");await loadCategories();}catch(error){notice("categories-notice","儲存分類失敗："+error.message,"error");}});

/* G-02-14: secure attachments and OCR review */
let attachmentRecords = [], selectedAttachment = null, currentOcrTask = null;
function selectedAttachmentTarget() {
  const id = Number($("attachment-target-record").value);
  return attachmentRecords.find(row => row.id === id) || null;
}
function renderAttachmentRows(rows) {
  const host=$("attachments-list");host.replaceChildren();$("attachments-empty").classList.toggle("hidden",rows.length>0);$("attachments-count").textContent=rows.length+" 個附件";
  for(const row of rows) {
    const isPdf=row.content_type==="application/pdf";
    const card=document.createElement("article");card.className="attachment-admin-card";
    const info=document.createElement("div");info.className="attachment-admin-info";
    const name=document.createElement("strong");name.textContent=row.original_filename;
    const meta=document.createElement("p");meta.className="tiny muted";meta.textContent=(row.content_type||"附件")+" · "+Math.ceil((row.file_size||0)/1024)+" KB · "+(row.created_at?new Date(row.created_at).toLocaleString("zh-TW",{hour12:false}):"時間未知")+(row.is_voided?" · 已作廢":"");
    info.append(name,meta);card.append(info);
    const actions=document.createElement("div");actions.className="attachment-admin-actions";
    if(!row.is_voided) {
      const view=document.createElement("button");view.type="button";view.className="secondary small";view.textContent=isPdf?"下載 PDF":"查看圖片";view.addEventListener("click",()=>viewAttachment(row));
      actions.append(view);
      if(!isPdf) {
        const ocr=document.createElement("button");ocr.type="button";ocr.className="secondary small";ocr.textContent="OCR 辨識";ocr.addEventListener("click",()=>startAttachmentOcr(row));
        actions.append(ocr);
      }
      const voidButton=document.createElement("button");voidButton.type="button";voidButton.className="secondary small";voidButton.textContent="作廢附件";voidButton.addEventListener("click",async()=>{if(!window.confirm("確定作廢附件「"+row.original_filename+"」？原始檔案會保留。"))return;try{await api("/attachments/"+row.id+"?family_id="+selectedFamilyId,{method:"DELETE"});notice("attachments-notice","附件已作廢，檔案本體仍保留。");await loadAttachments();}catch(error){notice("attachments-notice",error.message,"error");}});
      actions.append(voidButton);
    } else {const tag=document.createElement("span");tag.className="tiny muted";tag.textContent="已作廢（保留原始檔案）";actions.append(tag);}
    card.append(actions);host.append(card);
  }
}
async function loadAttachmentTargets() {
  const type=$("attachment-target-type").value,select=$("attachment-target-record"),previous=select.value;
  select.replaceChildren(new Option("請選擇資料",""));
  try {
    const result=await api(type==="bill"?"/bills?family_id="+selectedFamilyId+"&limit=200":"/transactions?family_id="+selectedFamilyId+"&limit=200");
    attachmentRecords=type==="bill"?(result.bills||[]):(result.transactions||[]);
    for(const row of attachmentRecords) {
      const label=type==="bill"?(row.bill_date+" · "+row.title+" · "+row.total_amount+" "+row.currency_code):(String(row.transaction_date||"").slice(0,10)+" · "+(row.description||row.transaction_type)+" · "+row.amount+" "+row.currency_code);
      select.add(new Option(label,String(row.id)));
    }
    if(previous&&attachmentRecords.some(row=>String(row.id)===previous))select.value=previous;
    $("attachment-upload-panel").classList.toggle("hidden",!select.value);
  } catch(error) { attachmentRecords=[];$("attachment-upload-panel").classList.add("hidden");notice("attachments-notice","帳單／交易清單載入失敗："+error.message,"error"); }
}
async function loadAttachments() {
  const target=selectedAttachmentTarget();
  if(!target){$("attachments-list").replaceChildren();$("attachments-empty").classList.add("hidden");$("attachments-count").textContent="0 個附件";$("attachment-upload-panel").classList.add("hidden");return;}
  $("attachment-upload-panel").classList.remove("hidden");$("attachments-loading").classList.remove("hidden");clearNotice("attachments-notice");
  const type=$("attachment-target-type").value,params=new URLSearchParams({family_id:String(selectedFamilyId)});
  params.set(type==="bill"?"bill_id":"transaction_id",String(target.id));
  try {const result=await api("/attachments?"+params.toString());renderAttachmentRows(result.attachments||[]);}
  catch(error){renderAttachmentRows([]);notice("attachments-notice","附件載入失敗："+error.message,"error");}
  finally{$("attachments-loading").classList.add("hidden");}
}
async function viewAttachment(row) {
  try {const response=await fetch("/attachments/"+row.id+"/content?family_id="+selectedFamilyId,{headers:token()?{Authorization:"Bearer "+token()}:{}});
    let data={};if(!response.ok){try{data=await response.json();}catch{}throw new Error(data.detail||"無法讀取附件");}
    const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;
    if(row.content_type==="application/pdf"){link.download=row.original_filename||"attachment.pdf";}
    else{link.target="_blank";link.rel="noopener";}
    link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  } catch(error){notice("attachments-notice","附件讀取失敗："+error.message,"error");}
}
function renderOcrTask(task) {
  currentOcrTask=task;$("ocr-result-panel").classList.remove("hidden");
  const labels={queued:"排隊中",processing:"辨識中",succeeded:"辨識成功",failed:"辨識失敗",confirmed:"已人工確認"};
  $("ocr-result-status").textContent=(labels[task.status]||task.status)+" · 嘗試 "+task.attempts+"/5"+(task.error_message?" · "+task.error_message:"");
  $("ocr-extracted-text").textContent=task.extracted_text||"目前沒有辨識文字。";
  const host=$("ocr-suggested-fields");host.replaceChildren();
  if(task.suggested_fields){const pre=document.createElement("pre");pre.textContent=JSON.stringify(task.suggested_fields,null,2);host.append(pre);}
  if(task.status==="succeeded") {
    const confirm=document.createElement("button");confirm.type="button";confirm.className="primary small";confirm.textContent="我已核對，確認辨識結果";confirm.addEventListener("click",async()=>{try{const result=await api("/ocr/tasks/"+task.id+"/confirm?family_id="+selectedFamilyId,{method:"POST"});renderOcrTask(result.task);notice("attachments-notice","OCR 結果已確認；正式帳單與交易未被修改。");}catch(error){notice("attachments-notice",error.message,"error");}});
    host.append(confirm);
  } else if(task.status==="failed"&&task.attempts<5) {
    const retry=document.createElement("button");retry.type="button";retry.className="secondary small";retry.textContent="重新排入辨識";retry.addEventListener("click",async()=>{try{const result=await api("/ocr/tasks/"+task.id+"/retry?family_id="+selectedFamilyId,{method:"POST"});await processOcrTask(result.task);}catch(error){notice("attachments-notice",error.message,"error");}});
    host.append(retry);
  }
}
async function processOcrTask(task) {
  try {const result=await api("/ocr/tasks/"+task.id+"/process?family_id="+selectedFamilyId,{method:"POST"});renderOcrTask(result.task);notice("attachments-notice",result.message||"OCR 作業已完成。");}
  catch(error){notice("attachments-notice","OCR 執行失敗："+error.message,"error");try{const latest=await api("/ocr/tasks/"+task.id+"?family_id="+selectedFamilyId);renderOcrTask(latest);}catch{}}
}
async function startAttachmentOcr(row) {
  selectedAttachment=row;$("ocr-result-panel").classList.remove("hidden");$("ocr-result-status").textContent="正在建立或讀取 OCR 任務…";$("ocr-extracted-text").textContent="";$("ocr-suggested-fields").replaceChildren();
  try {
    const result=await api("/ocr/tasks?attachment_id="+row.id+"&family_id="+selectedFamilyId,{method:"POST"});
    const task=result.task;renderOcrTask(task);
    if(task.status==="queued")await processOcrTask(task);
  } catch(error){notice("attachments-notice","無法建立 OCR 任務："+error.message,"error");}
}
async function openAttachments() {
  if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭，再管理附件。","error");return;}
  $("attachments-view").classList.remove("hidden");$("attachments-view").scrollIntoView({behavior:"smooth",block:"start"});await loadAttachmentTargets();await loadAttachments();
}
$("open-attachments").addEventListener("click",openAttachments);
$("close-attachments").addEventListener("click",()=>$("attachments-view").classList.add("hidden"));
$("refresh-attachments").addEventListener("click",async()=>{await loadAttachmentTargets();await loadAttachments();});
$("attachment-target-type").addEventListener("change",async()=>{await loadAttachmentTargets();await loadAttachments();});
$("attachment-target-record").addEventListener("change",loadAttachments);
$("attachment-upload-form").addEventListener("submit",async event=>{
  event.preventDefault();const target=selectedAttachmentTarget(),file=$("attachment-file").files[0];if(!target||!file)return;
  if(file.size>10*1024*1024){notice("attachments-notice","附件大小不可超過 10 MB。","error");return;}
  const formData=new FormData();formData.append("file",file);
  const type=$("attachment-target-type").value,params=new URLSearchParams({family_id:String(selectedFamilyId)});params.set(type==="bill"?"bill_id":"transaction_id",String(target.id));
  $("attachment-upload-submit").disabled=true;
  try {
    const response=await fetch("/attachments?"+params.toString(),{method:"POST",headers:token()?{Authorization:"Bearer "+token()}: {},body:formData});
    let data={};try{data=await response.json();}catch{}if(!response.ok)throw new Error(data.detail||"上傳附件失敗");
    $("attachment-upload-form").reset();notice("attachments-notice","附件已成功上傳。");await loadAttachments();
  } catch(error){notice("attachments-notice","上傳附件失敗："+error.message,"error");}
  finally{$("attachment-upload-submit").disabled=false;}
});

/* G-02-15: notifications and export management */
const exportColumns={
 transactions:[["id","交易編號"],["occurred_on","日期"],["type","類型"],["amount","金額"],["currency_code","幣別"],["description","說明"],["category_id","分類 ID"],["account_id","帳戶 ID"],["created_by","建立者 ID"]],
 bills:[["id","帳單編號"],["bill_number","帳單號碼"],["title","帳單名稱"],["bill_date","帳單日期"],["due_date","到期日"],["original_amount","金額"],["currency_code","幣別"],["status","狀態"],["created_by","建立者 ID"]]
};
let exportTemplates=[],exportSchedules=[],exportRuns=[],editingExportTemplate=null;
const exportStatusLabel={draft:"草稿",published:"已發布",disabled:"已停用",queued:"排隊中",running:"執行中",succeeded:"成功",failed:"失敗",revoked:"已撤銷"};
function renderExportColumnChoices(selected=[]){
 const host=$("export-template-columns");host.replaceChildren();
 for(const [value,label] of exportColumns[$("export-template-dataset").value]){
  const wrap=document.createElement("label");wrap.className="export-column-option";
  const input=document.createElement("input");input.type="checkbox";input.value=value;input.checked=selected.includes(value);
  const text=document.createElement("span");text.textContent=label+"（"+value+"）";wrap.append(input,text);host.append(wrap);
 }
}
function renderExportTemplates(){
 const host=$("export-templates-list");host.replaceChildren();$("export-templates-empty").classList.toggle("hidden",exportTemplates.length>0);
 for(const item of exportTemplates){
  const card=document.createElement("article");card.className="export-admin-card";
  const info=document.createElement("div");const title=document.createElement("strong");title.textContent=item.name;
  const meta=document.createElement("p");meta.className="tiny muted";meta.textContent=(item.config.dataset==="transactions"?"交易資料":"帳單資料")+" · v"+item.version+" · "+(exportStatusLabel[item.status]||item.status)+" · "+(item.config.columns||[]).length+" 欄";
  info.append(title,meta);if(item.description){const desc=document.createElement("p");desc.className="tiny muted";desc.textContent=item.description;info.append(desc);}card.append(info);
  const actions=document.createElement("div");actions.className="export-admin-actions";
  const edit=document.createElement("button");edit.type="button";edit.className="secondary small";edit.textContent="編輯";edit.disabled=item.status==="disabled";edit.addEventListener("click",()=>openExportTemplateForm(item));actions.append(edit);
  if(item.status==="draft"){
   const publish=document.createElement("button");publish.type="button";publish.className="primary small";publish.textContent="發布";publish.addEventListener("click",async()=>{if(!window.confirm("發布範本「"+item.name+"」第 "+item.version+" 版？"))return;try{await api("/exports/templates/"+item.id+"/publish?family_id="+selectedFamilyId+"&expected_version="+item.version,{method:"POST"});notice("notifications-exports-notice","匯出範本已發布。");await loadExportWorkspace();}catch(error){notice("notifications-exports-notice",error.message,"error");}});actions.append(publish);
  }
  if(item.status==="published"){
   const run=document.createElement("button");run.type="button";run.className="primary small";run.textContent="立即匯出";run.addEventListener("click",async()=>{if(!window.confirm("立即執行「"+item.name+"」並產生 CSV 檔案？"))return;try{await api("/exports/templates/"+item.id+"/run?family_id="+selectedFamilyId,{method:"POST"});notice("notifications-exports-notice","匯出已完成，請至執行紀錄下載。");await loadExportWorkspace();}catch(error){notice("notifications-exports-notice","匯出失敗："+error.message,"error");}});actions.append(run);
   const disable=document.createElement("button");disable.type="button";disable.className="secondary small";disable.textContent="停用";disable.addEventListener("click",async()=>{if(!window.confirm("停用範本後，相關定期排程也會停止。確定繼續？"))return;try{await api("/exports/templates/"+item.id+"/disable?family_id="+selectedFamilyId+"&expected_version="+item.version,{method:"POST"});notice("notifications-exports-notice","範本已停用。");await loadExportWorkspace();}catch(error){notice("notifications-exports-notice",error.message,"error");}});actions.append(disable);
  }
  card.append(actions);host.append(card);
 }
 const select=$("export-schedule-template"),previous=select.value;select.replaceChildren(new Option("請選擇已發布範本",""));
 for(const item of exportTemplates.filter(x=>x.status==="published"))select.add(new Option(item.name+"（v"+item.version+"）",String(item.id)));
 if(previous&&Array.from(select.options).some(x=>x.value===previous))select.value=previous;
}
function openExportTemplateForm(item=null){
 editingExportTemplate=item; $("export-template-form").reset();$("export-template-form-title").textContent=item?"編輯範本草稿":"新增匯出範本";
 $("export-template-submit").textContent=item?"儲存新版本草稿":"建立草稿";
 $("export-template-name").value=item?item.name:"";$("export-template-description").value=item?(item.description||""):"";
 $("export-template-dataset").disabled=Boolean(item);$("export-template-dataset").value=item?item.config.dataset:"transactions";
 renderExportColumnChoices(item?item.config.columns:[]);$("export-template-form-panel").classList.remove("hidden");
}
async function loadNotificationItems(){
 const result=await api("/notifications?family_id="+selectedFamilyId+"&limit=100");
 $("notification-unread-count").textContent="未讀 "+result.unread+" 則";
 const host=$("notifications-list");host.replaceChildren();$("notifications-empty").classList.toggle("hidden",(result.notifications||[]).length>0);
 for(const item of result.notifications||[]){
  const card=document.createElement("article");card.className="notification-admin-card"+(item.read_at?"":" notification-unread");
  const body=document.createElement("div");const title=document.createElement("strong");title.textContent=item.title;
  const desc=document.createElement("p");desc.className="tiny muted";desc.textContent=item.body||"";
  const meta=document.createElement("span");meta.className="tiny muted";meta.textContent=(item.created_at?new Date(item.created_at).toLocaleString("zh-TW",{hour12:false}):"時間未知")+" · "+item.notification_type;
  body.append(title,desc,meta);card.append(body);
  if(!item.read_at){const read=document.createElement("button");read.type="button";read.className="secondary small";read.textContent="標記已讀";read.addEventListener("click",async()=>{try{await api("/notifications/"+item.id+"/read?family_id="+selectedFamilyId,{method:"POST"});await loadNotificationItems();}catch(error){notice("notifications-exports-notice",error.message,"error");}});card.append(read);}
  host.append(card);
 }
}
async function loadExportTemplates(){
 const result=await api("/exports/templates?family_id="+selectedFamilyId);exportTemplates=result.templates||[];renderExportTemplates();
}
async function loadExportSchedules(){
 const result=await api("/exports/schedules?family_id="+selectedFamilyId);exportSchedules=result.schedules||[];
 const host=$("export-schedules-list");host.replaceChildren();$("export-schedules-empty").classList.toggle("hidden",exportSchedules.length>0);
 for(const item of exportSchedules){
  const card=document.createElement("article");card.className="export-admin-card";const info=document.createElement("div");
  const title=document.createElement("strong");title.textContent=item.name;const meta=document.createElement("p");meta.className="tiny muted";
  const frequency={daily:"每日",weekly:"每週",monthly:"每月"}[item.frequency]||item.frequency;
  meta.textContent=frequency+" · "+String(item.local_hour).padStart(2,"0")+":"+String(item.local_minute).padStart(2,"0")+"（台灣時間） · 下次："+new Date(item.next_run_at).toLocaleString("zh-TW",{hour12:false})+" · "+(item.enabled?"啟用":"已停用");
  info.append(title,meta);card.append(info);
  if(item.enabled){const disable=document.createElement("button");disable.type="button";disable.className="secondary small";disable.textContent="停用排程";disable.addEventListener("click",async()=>{if(!window.confirm("確定停用此排程？"))return;try{await api("/exports/schedules/"+item.id+"/disable?family_id="+selectedFamilyId,{method:"POST"});await loadExportSchedules();}catch(error){notice("notifications-exports-notice",error.message,"error");}});card.append(disable);}
  host.append(card);
 }
}
async function loadExportRuns(){
 const [result,dashboard]=await Promise.all([api("/exports/runs?family_id="+selectedFamilyId+"&limit=100"),api("/exports/dashboard?family_id="+selectedFamilyId)]);
 exportRuns=result.runs||[];$("export-runs-summary").textContent="共 "+result.total+" 筆 · 失敗 "+(dashboard.alert_count||0)+" 筆";
 const host=$("export-runs-list");host.replaceChildren();$("export-runs-empty").classList.toggle("hidden",exportRuns.length>0);
 for(const item of exportRuns){
  const card=document.createElement("article");card.className="export-admin-card";const info=document.createElement("div");
  const title=document.createElement("strong");title.textContent="匯出 #"+item.id+" · "+(exportStatusLabel[item.status]||item.status);
  const meta=document.createElement("p");meta.className="tiny muted";meta.textContent="範本 #"+item.template_id+" · v"+item.template_version+" · "+new Date(item.created_at).toLocaleString("zh-TW",{hour12:false})+(item.file_size?" · "+Math.ceil(item.file_size/1024)+" KB":"")+(item.error_code?" · "+item.error_code:"");
  info.append(title,meta);card.append(info);
  if(item.status==="succeeded"){const download=document.createElement("button");download.type="button";download.className="primary small";download.textContent="下載 CSV";download.addEventListener("click",()=>downloadExportRun(item.id));card.append(download);}
  host.append(card);
 }
}
async function downloadExportRun(id){
 try{const response=await fetch("/exports/runs/"+id+"/download?family_id="+selectedFamilyId,{headers:token()?{Authorization:"Bearer "+token()}:{}});
  if(!response.ok){let data={};try{data=await response.json();}catch{}throw new Error(data.detail||"下載失敗");}
  const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="family-export-"+id+".csv";a.click();URL.revokeObjectURL(url);
 }catch(error){notice("notifications-exports-notice","下載失敗："+error.message,"error");}
}
async function loadExportWorkspace(){await Promise.all([loadNotificationItems(),loadExportTemplates(),loadExportSchedules(),loadExportRuns()]);}
async function openNotificationsExports(){if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭。","error");return;}$("notifications-exports-view").classList.remove("hidden");$("notifications-exports-view").scrollIntoView({behavior:"smooth",block:"start"});try{await loadExportWorkspace();}catch(error){notice("notifications-exports-notice","載入通知或匯出資料失敗："+error.message,"error");}}
$("open-notifications-exports").addEventListener("click",openNotificationsExports);
$("close-notifications-exports").addEventListener("click",()=>$("notifications-exports-view").classList.add("hidden"));
$("refresh-notifications-exports").addEventListener("click",openNotificationsExports);
$("new-export-template").addEventListener("click",()=>openExportTemplateForm());
$("export-template-cancel").addEventListener("click",()=>{$("export-template-form-panel").classList.add("hidden");editingExportTemplate=null;});
$("export-template-dataset").addEventListener("change",()=>renderExportColumnChoices());
$("export-template-form").addEventListener("submit",async event=>{
 event.preventDefault();const columns=Array.from($("export-template-columns").querySelectorAll("input:checked")).map(x=>x.value);
 if(!columns.length){notice("notifications-exports-notice","請至少選擇一個匯出欄位。","error");return;}
 const body={name:$("export-template-name").value.trim(),description:$("export-template-description").value.trim()||null,config:{dataset:$("export-template-dataset").value,columns}};
 try{const path="/exports/templates"+(editingExportTemplate?"/"+editingExportTemplate.id:"")+"?family_id="+selectedFamilyId;
  if(editingExportTemplate)body.expected_version=editingExportTemplate.version;
  await api(path,{method:editingExportTemplate?"PUT":"POST",body:JSON.stringify(body)});
  $("export-template-form-panel").classList.add("hidden");editingExportTemplate=null;notice("notifications-exports-notice","匯出範本草稿已儲存。");await loadExportWorkspace();
 }catch(error){notice("notifications-exports-notice","儲存範本失敗："+error.message,"error");}
});
$("export-schedule-frequency").addEventListener("change",()=>{$("export-schedule-weekday-wrap").classList.toggle("hidden",$("export-schedule-frequency").value!=="weekly");$("export-schedule-monthday-wrap").classList.toggle("hidden",$("export-schedule-frequency").value!=="monthly");});
$("export-schedule-form").addEventListener("submit",async event=>{
 event.preventDefault();const frequency=$("export-schedule-frequency").value,body={template_id:Number($("export-schedule-template").value),name:$("export-schedule-name").value.trim(),frequency,local_hour:Number($("export-schedule-hour").value),local_minute:Number($("export-schedule-minute").value),enabled:true};
 if(frequency==="weekly")body.weekday=Number($("export-schedule-weekday").value);if(frequency==="monthly")body.monthday=Number($("export-schedule-monthday").value);
 try{await api("/exports/schedules?family_id="+selectedFamilyId,{method:"POST",body:JSON.stringify(body)});$("export-schedule-form").reset();notice("notifications-exports-notice","定期匯出排程已建立。");await loadExportSchedules();}
 catch(error){notice("notifications-exports-notice","建立排程失敗："+error.message,"error");}
});

/* G-03-01: staged bank statement CSV/PDF import */
let importSourceFile=null,importSourceHeaders=[],importSourceSamples=[],importSourceTotalRows=0,selectedImportBatchId=null;
let bankImportMode="bank";
let bankImportAccountsCache=[];
function bankImportAccountMatchesMode(account,mode=bankImportMode){
 if(!account)return false;
 return mode==="credit_card"
  ? account.account_type==="credit_card"
  : ["bank","time_deposit","e_wallet"].includes(account.account_type);
}
function renderBankImportAccountOptions(){
 const select=$("bank-import-account");
 const current=select.value;
 select.replaceChildren(new Option(bankImportMode==="credit_card"?"請選擇信用卡帳戶":"請選擇銀行／定期存款帳戶",""));
 const accounts=bankImportAccountsCache.filter(account=>bankImportAccountMatchesMode(account));
 for(const account of accounts){
  const typeLabel=account.account_type==="time_deposit"?"定期存款":account.account_type==="e_wallet"?"電子支付":"";
  select.add(new Option(account.name+"（"+account.currency_code+(typeLabel?" · "+typeLabel:"")+"）",String(account.id)));
 }
 if(accounts.some(account=>String(account.id)===current))select.value=current;
 if(!accounts.length){
  select.replaceChildren(new Option(bankImportMode==="credit_card"?"尚未建立信用卡帳戶":"尚未建立銀行／定期存款帳戶",""));
 }
}
const importFields=[["date","交易日期",true],["amount","單一金額欄位（選填）",false],["debit_amount","支出金額欄位（選填）",false],["credit_amount","收入金額欄位（選填）",false],["description","交易說明",true],["type","交易類型",false],["currency_code","幣別",false],["external_reference","銀行交易序號",false]];
function renderImportMapping(suggestedMapping={}){
 const host=$("bank-import-mapping");host.replaceChildren();
 for(const [key,label,required] of importFields){
  const wrap=document.createElement("label");wrap.className="field";wrap.textContent=label+(required?"（必填）":"（選填）");
  const select=document.createElement("select");select.dataset.importField=key;select.required=required;select.add(new Option(required?"請選擇欄位":"不使用",""));
  for(const header of importSourceHeaders)select.add(new Option(header,header));
  const guesses={date:/date|日期|交易日|消費日|入帳起息日|時間/i,amount:/^(?!支出|收入|扣款|存入|借方|貸方).*(amount|金額)/i,debit_amount:/debit|支出|扣款|借方|提款/i,credit_amount:/credit|收入|存入|貸方|存款/i,description:/description|memo|摘要|說明|交易內容|消費明細|消費內容/i,type:/type|類型|收支|借貸/i,currency_code:/currency|幣別/i,external_reference:/reference|序號|交易序號|交易編號/i};
  const guess=suggestedMapping[key]||(
   key==="amount"
    ?(importSourceHeaders.find(x=>/新台幣金額|新臺幣金額|台幣金額|交易金額|TWD/i.test(x))||importSourceHeaders.find(x=>guesses[key].test(x)&&!/(外幣|幣別)/i.test(x)))
    :importSourceHeaders.find(x=>guesses[key].test(x))
  );
  if(guess&&importSourceHeaders.includes(guess))select.value=guess;
  wrap.append(select);host.append(wrap);
 }
 const sample=$("bank-import-sample");sample.replaceChildren();
 const title=document.createElement("p");title.className="tiny muted";title.textContent="檔案："+(importSourceFile?importSourceFile.name:"")+" · 完整辨識 "+importSourceTotalRows+" 筆明細 · 目前展示 "+importSourceSamples.length+" 筆樣本";sample.append(title);
 const helper=document.createElement("p");helper.className="import-sample-help tiny muted";helper.textContent="以下只顯示前幾筆樣本，協助確認欄位是否對應正確；按「建立匯入預覽」後，才會載入完整明細供逐筆檢查。";sample.append(helper);
 if(passbookOcrSummary){
  const summary=document.createElement("p");summary.className="tiny muted";
  summary.textContent="本機 OCR 候選 "+passbookOcrSummary.totalRows+" 筆；辨識字詞 "+passbookOcrSummary.totalWords+" 個；低信心字詞 "+passbookOcrSummary.lowConfidenceWords+" 個。餘額連續性檢查 "+passbookOcrSummary.balanceChecks+" 組，異常 "+passbookOcrSummary.balanceMismatches+" 組。原始照片未上傳，餘額不會匯入交易。";
  sample.append(summary);
  for(const warning of passbookOcrSummary.warnings){
   const item=document.createElement("p");item.className="tiny muted";item.textContent="辨識提醒："+warning;sample.append(item);
  }
 }
 const sampleList=document.createElement("div");sampleList.className="import-sample-list";sampleList.setAttribute("aria-label","明細辨識樣本");
 const sampleRows=importSourceSamples.slice(0,3);
 if(!sampleRows.length){
  const empty=document.createElement("p");empty.className="tiny muted";empty.textContent="目前沒有可展示的樣本資料，請檢查檔案內容或重新讀取。";sampleList.append(empty);
 }
 sampleRows.forEach((row,index)=>{
  const card=document.createElement("article");card.className="import-sample-card";
  const heading=document.createElement("h5");heading.className="import-sample-card-heading";heading.textContent="樣本 "+(index+1);card.append(heading);
  const fields=document.createElement("dl");fields.className="import-sample-fields";
  for(const header of importSourceHeaders){
   const field=document.createElement("div");field.className="import-sample-field";
   const label=document.createElement("dt");label.textContent=header;
   const value=document.createElement("dd");
   const rawValue=row&&Object.prototype.hasOwnProperty.call(row,header)?row[header]:"";
   value.textContent=rawValue===null||rawValue===undefined||String(rawValue).trim()===""?"—":String(rawValue);
   field.append(label,value);fields.append(field);
  }
  card.append(fields);sampleList.append(card);
 });
 sample.append(sampleList);
 $("bank-import-mapping-guidance").textContent=bankImportMode==="credit_card"
  ?"日期與交易說明為必填。若信用卡檔案提供單一帶正負號金額欄，請優先選用該欄：正數通常增加欠款，負數通常減少欠款。系統會依摘要關鍵字提示繳款、退款、手續費、分期或預借現金等性質，但只供人工核對，不代表正式會計分類。此分頁只保存帳單明細供對帳，不建立正式收支。"
  :"日期與交易說明為必填。金額可指定單一欄位；若銀行對帳單分成支出／收入兩欄，也可分別指定。存摺餘額僅用於辨識提醒，不會匯入為交易金額。";
 $("bank-import-mapping-panel").classList.remove("hidden");
}
async function loadBankImportAccounts(){
 const result=await api("/accounts?family_id="+selectedFamilyId);
 bankImportAccountsCache=result.accounts||[];
 renderBankImportAccountOptions();
}
async function loadBankImportBatches(){
 const result=await api("/imports/batches?family_id="+selectedFamilyId+"&limit=100");
 const allowedAccountIds=new Set(bankImportAccountsCache.filter(account=>bankImportAccountMatchesMode(account)).map(account=>Number(account.id)));
 const visibleBatches=(result.batches||[]).filter(item=>allowedAccountIds.has(Number(item.account_id)));
 const host=$("bank-import-batches");host.replaceChildren();$("bank-import-batches-empty").classList.toggle("hidden",visibleBatches.length>0);
 $("bank-import-batches-empty").textContent=bankImportMode==="credit_card"?"目前沒有信用卡帳單匯入批次。":"目前沒有銀行帳戶／存摺匯入批次。";
 const labels={previewed:"待確認匯入",confirmed:"已匯入明細",cancelled:"已取消"};
 const statusClasses={previewed:"import-batch-status-previewed",confirmed:"import-batch-status-confirmed",cancelled:"import-batch-status-cancelled"};
 for(const item of visibleBatches){
  const card=document.createElement("article");card.className="import-batch-card";
  const info=document.createElement("div");info.className="import-batch-info";
  const title=document.createElement("strong");title.textContent=item.source_filename;
  const status=document.createElement("span");
  status.className="import-batch-status "+(statusClasses[item.status]||"import-batch-status-unknown");
  status.textContent=labels[item.status]||item.status;
  const meta=document.createElement("p");meta.className="tiny muted import-batch-meta";
  meta.textContent="批次 #"+item.id+" · 總計 "+item.total_rows+" 筆 · 待確認明細 "+item.ready_rows+" · 疑似重複 "+item.duplicate_rows+" · 格式錯誤 "+item.invalid_rows+" · 已匯入 "+item.imported_rows;
  info.append(title,status,meta);card.append(info);
  const view=document.createElement("button");view.type="button";view.className="secondary small";view.textContent="查看明細";view.addEventListener("click",()=>loadBankImportBatch(item.id));card.append(view);host.append(card);
 }
}
async function loadBankImportBatch(id){
 try{const result=await api("/imports/batches/"+id+"?family_id="+selectedFamilyId+"&limit=500");const batch=result.batch;selectedImportBatchId=id;
  $("bank-import-detail-title").textContent="匯入批次 #"+id+" · "+batch.source_filename;
  $("bank-import-counts").textContent="狀態："+batch.status+" · 總計 "+batch.total_rows+" · 待確認 "+batch.ready_rows+" · 重複 "+batch.duplicate_rows+" · 錯誤 "+batch.invalid_rows+" · 已匯入對帳 "+batch.imported_rows;
  const body=$("bank-import-rows");body.replaceChildren();
  const statusLabels={ready:"待確認",duplicate:"疑似重複，仍保留對帳",invalid:"格式錯誤",imported:"已匯入對帳",skipped:"已略過"};
  for(const row of result.rows||[]){
   const tr=document.createElement("tr");
   const cardEntry=bankImportMode==="credit_card"?(row.credit_card_entry||null):null;
   const rowTypeLabel=bankImportMode==="credit_card"?(cardEntry?.label||(row.transaction_type==="expense"?"消費／費用":row.transaction_type==="income"?"其他折抵（待確認）":"待確認")):(row.transaction_type==="income"?"收入":row.transaction_type==="expense"?"支出":"—");
   const statusText=(statusLabels[row.status]||row.status)+(row.error_message?" · "+row.error_message:"");
   const reviewText=cardEntry?.needs_review?cardEntry.hint:"";
   const values=[row.row_number,row.transaction_date?new Date(row.transaction_date).toLocaleDateString("zh-TW"):"—",rowTypeLabel,row.amount?(row.amount+" "+(row.currency_code||"")):"—",row.description||"—",[statusText,reviewText].filter(Boolean).join(" · ")];
   for(const value of values){
    const td=document.createElement("td");td.textContent=String(value);if(cardEntry?.hint&&value===rowTypeLabel)td.title=cardEntry.hint;tr.append(td);
   }body.append(tr);
  }
  $("bank-import-confirm").textContent=bankImportMode==="credit_card"?"確認匯入信用卡明細":"確認匯入銀行明細";
  $("bank-import-confirm").disabled=batch.status!=="previewed"||(batch.ready_rows+batch.duplicate_rows)===0;
  $("bank-import-void").disabled=batch.status!=="previewed";
  $("bank-import-detail-panel").classList.remove("hidden");$("bank-import-detail-panel").scrollIntoView({behavior:"smooth",block:"start"});
 }catch(error){notice("bank-imports-notice","載入匯入明細失敗："+error.message,"error");}
}
async function openBankImports(){
 if(!selectedFamilyId){notice("notice-app","請先建立或選擇家庭。","error");return;}
 $("bank-imports-view").classList.remove("hidden");$("bank-imports-view").scrollIntoView({behavior:"smooth",block:"start"});
 try{await loadBankImportAccounts();updateBankImportModeUI();await loadBankImportBatches();}catch(error){notice("bank-imports-notice","載入匯入功能失敗："+error.message,"error");}
}
$("open-bank-imports").addEventListener("click",openBankImports);
$("close-bank-imports").addEventListener("click",()=>$("bank-imports-view").classList.add("hidden"));
$("refresh-bank-imports").addEventListener("click",async()=>{await loadBankImportAccounts();await loadBankImportBatches();});
let passbookOcrSummary=null;
let selectedPassbookFiles=[];
const passbookPicker=$("bank-import-passbook-files");
const passbookCamera=$("bank-import-passbook-camera");
function updateBankImportModeUI(){
 const isCard=bankImportMode==="credit_card";
 $("bank-import-type-header").textContent=isCard?"摘要初判":"類型";
 document.querySelectorAll(".bank-import-mode-tab").forEach(button=>{
  const active=button.dataset.importMode===bankImportMode;
  button.classList.toggle("active",active);
  button.setAttribute("aria-pressed",String(active));
 });
 $("bank-import-mode-description").textContent=isCard
  ?"匯入信用卡消費、退款、繳款與其他折抵明細。請選擇信用卡帳戶，使用 CSV 或可選取文字的電子 PDF。掃描影像 PDF／照片目前不支援信用卡辨識。"
  :"匯入銀行帳戶交易、存摺明細及定期存款紀錄。可使用 CSV、可選取文字的 PDF，或存摺掃描 PDF／照片。";
 $("bank-import-bank-mode-note").classList.toggle("hidden",isCard);
 $("bank-import-card-mode-note").classList.toggle("hidden",!isCard);
 $("bank-import-passbook-panel").classList.toggle("hidden",isCard);
 $("bank-import-file-label-text").textContent=isCard
  ?"信用卡消費明細 CSV 或可選取文字的 PDF"
  :"銀行帳戶 CSV 或可選取文字的 PDF";
 $("bank-import-mapping-guidance").textContent=isCard
  ?"日期與交易說明為必填。若信用卡檔案提供單一帶正負號金額欄，請優先選用該欄：正數通常增加欠款，負數通常減少欠款。系統會依摘要關鍵字提示繳款、退款、手續費、分期或預借現金等性質，但只供人工核對，不代表正式會計分類。此分頁只保存帳單明細供對帳，不建立正式收支。"
  :"日期與交易說明為必填。金額可指定單一欄位；若銀行對帳單分成支出／收入兩欄，也可分別指定。存摺餘額僅用於辨識提醒，不會匯入為交易金額。";
 $("bank-import-create-transactions-wrap").classList.toggle("hidden",isCard);
 $("bank-import-card-confirm-note").classList.toggle("hidden",!isCard);
 $("bank-import-confirm").textContent=isCard?"確認匯入信用卡明細":"確認匯入銀行明細";
}
async function setBankImportMode(mode){
 if(!["bank","credit_card"].includes(mode)||mode===bankImportMode)return;
 bankImportMode=mode;
 $("bank-import-inspect-form").reset();
 $("bank-import-file").value="";
 selectedPassbookFiles=[];
 passbookPicker.value="";
 passbookCamera.value="";
 $("bank-import-passbook-selection").textContent="尚未選擇存摺照片。";
 $("bank-import-passbook-clear").disabled=true;
 $("bank-import-create-transactions").checked=false;
 selectedImportBatchId=null;
 $("bank-import-detail-panel").classList.add("hidden");
 resetBankImportSourcePreview();
 renderBankImportAccountOptions();
 updateBankImportModeUI();
 try{await loadBankImportBatches();}
 catch(error){notice("bank-imports-notice","切換匯入類型後，載入批次紀錄失敗："+error.message,"error");}
}
document.querySelectorAll(".bank-import-mode-tab").forEach(button=>{
 button.addEventListener("click",()=>setBankImportMode(button.dataset.importMode));
});
function resetBankImportSourcePreview(){
 importSourceFile=null;importSourceHeaders=[];importSourceSamples=[];importSourceTotalRows=0;passbookOcrSummary=null;
 $("bank-import-mapping-panel").classList.add("hidden");
}
function showPassbookSelection(files,{append=false}={}){
 const incoming=Array.from(files||[]);
 const merged=append?selectedPassbookFiles.slice():[];
 const identities=new Set(merged.map(file=>[file.name,file.size,file.lastModified].join("|")));
 for(const file of incoming){
  const identity=[file.name,file.size,file.lastModified].join("|");
  if(!identities.has(identity)){merged.push(file);identities.add(identity);}
 }
 if(merged.length>12){notice("bank-imports-notice","存摺照片一次最多 12 張；目前照片未變更。","error");return false;}
 const totalBytes=merged.reduce((sum,file)=>sum+Number(file.size||0),0);
 if(totalBytes>50*1024*1024){notice("bank-imports-notice","存摺照片總容量不可超過 50 MB；目前照片未變更。","error");return false;}
 selectedPassbookFiles=merged;
 resetBankImportSourcePreview();
 $("bank-import-passbook-selection").textContent=selectedPassbookFiles.length
  ? "已選擇 "+selectedPassbookFiles.length+" 張照片："+selectedPassbookFiles.map(file=>file.name).join("、")
  : "尚未選擇存摺照片。";
 $("bank-import-passbook-clear").disabled=selectedPassbookFiles.length===0;
 return true;
}
$("bank-import-passbook-choose").addEventListener("click",()=>passbookPicker.click());
$("bank-import-passbook-camera-button").addEventListener("click",()=>passbookCamera.click());
passbookPicker.addEventListener("change",()=>{
 const files=Array.from(passbookPicker.files||[]);
 if(files.length){$("bank-import-file").value="";showPassbookSelection(files,{append:true});}
 passbookPicker.value="";
});
passbookCamera.addEventListener("change",()=>{
 const files=Array.from(passbookCamera.files||[]);
 if(files.length){$("bank-import-file").value="";showPassbookSelection(files,{append:true});}
 passbookCamera.value="";
});
$("bank-import-passbook-clear").addEventListener("click",()=>{
 selectedPassbookFiles=[];passbookPicker.value="";passbookCamera.value="";$("bank-import-file").value="";
 resetBankImportSourcePreview();
 $("bank-import-passbook-selection").textContent="尚未選擇存摺照片。";
 $("bank-import-passbook-clear").disabled=true;
 notice("bank-imports-notice","已清除選取的存摺照片與舊預覽。");
});
$("bank-import-file").addEventListener("change",()=>{
 if($("bank-import-file").files.length){
  selectedPassbookFiles=[];passbookPicker.value="";passbookCamera.value="";
  $("bank-import-passbook-selection").textContent="尚未選擇存摺照片。";
  $("bank-import-passbook-clear").disabled=true;
  resetBankImportSourcePreview();
 }
});
function updatePassbookOcrProgress(progress){
 if(progress?.message)notice("bank-imports-notice",progress.message);
 else if(progress?.status)notice("bank-imports-notice","本機辨識準備中："+progress.status+(progress.progress!==null&&progress.progress!==undefined?"（"+Math.round(progress.progress*100)+"%）":""));
}
$("bank-import-inspect-form").addEventListener("submit",async event=>{
 event.preventDefault();
 const normalFile=$("bank-import-file").files[0];
 const passbookFiles=selectedPassbookFiles.length?selectedPassbookFiles:[];
 const selectedAccount=bankImportAccountsCache.find(account=>String(account.id)===$("bank-import-account").value);
 if(!bankImportAccountMatchesMode(selectedAccount)){notice("bank-imports-notice",bankImportMode==="credit_card"?"請先選擇信用卡帳戶。":"請先選擇銀行帳戶或定期存款帳戶。","error");return;}
 if(bankImportMode==="credit_card"&&passbookFiles.length){notice("bank-imports-notice","信用卡帳單照片／掃描 OCR 尚未支援，請改用 CSV 或可選取文字的電子 PDF。","error");return;}
 if(!normalFile&&!passbookFiles.length){notice("bank-imports-notice","請選擇 CSV／PDF 檔案，或存摺照片。","error");return;}
 let isPassbook=passbookFiles.length>0;
 let passbookSourceKind="photo";
 let localOcrResult=null;

 // PDF.js checks the text layer in the browser before the PDF is sent anywhere.
 // Scanned/image-only PDFs are rendered and OCRed locally; only the generated CSV
 // candidates enter the existing staged import preview.
 if(!isPassbook&&normalFile&&String(normalFile.name||"").toLowerCase().endsWith(".pdf")){
  if(window.FamilyPassbookOcr?.inspectPdf&&window.FamilyPassbookOcr?.recognizePdf){
   $("bank-import-inspect").disabled=true;
   try{
    const pdfInfo=await window.FamilyPassbookOcr.inspectPdf(normalFile,updatePassbookOcrProgress);
    if(pdfInfo.isScanned){
     if(bankImportMode==="credit_card"){
      notice("bank-imports-notice","這份信用卡 PDF 是掃描影像版，目前尚未支援信用卡專用 OCR。原始檔未上傳，請改用可選取文字的電子 PDF 或銀行提供的 CSV。","error");
      return;
     }
     isPassbook=true;
     passbookSourceKind="pdf";
     localOcrResult=await window.FamilyPassbookOcr.recognizePdf(normalFile,updatePassbookOcrProgress);
    }else{
     notice("bank-imports-notice","已在本機確認 PDF 含可選取文字，接著使用原有 PDF 表格解析流程。");
    }
   }catch(error){
    notice("bank-imports-notice","本機 PDF 預檢失敗（"+error.message+"）。為避免未確認類型的掃描 PDF 被上傳，本次不會送出原始 PDF；請確認網路後重試，或改用銀行 CSV。","error");
    return;
   }finally{
    $("bank-import-inspect").disabled=false;
   }
  }else{
   notice("bank-imports-notice","本機 PDF 辨識模組尚未載入。為保護原始存摺資料，本次不會上傳 PDF，請重新整理頁面後再試。","error");
   return;
  }
 }
 if(isPassbook){
  if(!window.FamilyPassbookOcr?.recognize){notice("bank-imports-notice","存摺本機辨識模組尚未載入，請重新整理頁面後再試。","error");return;}
  $("bank-import-inspect").disabled=true;
  try{
   const result=localOcrResult||await window.FamilyPassbookOcr.recognize(passbookFiles,updatePassbookOcrProgress);
   passbookOcrSummary=result;
   const csvName=passbookSourceKind==="pdf"?"存摺PDF本機辨識.csv":"存摺照片辨識.csv";
   importSourceFile=new File([result.csv],csvName,{type:"text/csv;charset=utf-8"});
  }catch(error){
   notice("bank-imports-notice","存摺本機辨識失敗："+error.message,"error");
   $("bank-import-inspect").disabled=false;
   return;
  }
 }else{
  importSourceFile=normalFile;
 }
 const isPdf=String(importSourceFile.name||"").toLowerCase().endsWith(".pdf");const isCsv=String(importSourceFile.name||"").toLowerCase().endsWith(".csv");
 if(!isPdf&&!isCsv){notice("bank-imports-notice","請選擇 CSV 或 PDF 對帳單。","error");$("bank-import-inspect").disabled=false;return;}
 if(importSourceFile.size>10*1024*1024){notice("bank-imports-notice","檔案不可超過 10 MB。","error");$("bank-import-inspect").disabled=false;return;}
 const form=new FormData();form.append("file",importSourceFile);
 try{
  const response=await fetch("/imports/inspect?family_id="+selectedFamilyId,{method:"POST",headers:token()?{Authorization:"Bearer "+token()}: {},body:form});
  let data={};try{data=await response.json();}catch{}if(!response.ok)throw new Error(data.detail||"讀取檔案失敗");
  importSourceHeaders=data.headers||[];importSourceSamples=data.sample_rows||[];importSourceTotalRows=Number(data.total_rows??importSourceSamples.length);renderImportMapping(data.suggested_mapping||{});
  if(isPassbook){
   const warningText=passbookOcrSummary.warnings.length?"；注意："+passbookOcrSummary.warnings.join("／"):"；目前沒有偵測到明顯警示";
   const sourceLabel=passbookSourceKind==="pdf"?"掃描 PDF":"存摺照片";
   notice("bank-imports-notice",sourceLabel+"已在本機辨識，整理出 "+passbookOcrSummary.totalRows+" 筆候選資料。原始"+(passbookSourceKind==="pdf"?"PDF":"照片")+"未上傳。請逐筆核對日期、摘要與金額"+warningText,"success");
  }else{
   const sourceType=isPdf?"PDF":"CSV";
   notice("bank-imports-notice",sourceType+" 已辨識 "+importSourceTotalRows+" 筆完整明細；欄位對應區僅展示前 "+importSourceSamples.length+" 筆樣本。按「建立匯入預覽」後，才會載入完整明細供逐筆檢查。");
  }
 }catch(error){notice("bank-imports-notice","讀取檔案失敗："+error.message,"error");}
 finally{$("bank-import-inspect").disabled=false;}
});
$("bank-import-upload").addEventListener("click",async()=>{
 const selectedAccount=bankImportAccountsCache.find(account=>String(account.id)===$("bank-import-account").value);
 if(!importSourceFile||!bankImportAccountMatchesMode(selectedAccount)){notice("bank-imports-notice",bankImportMode==="credit_card"?"請先選擇信用卡帳戶及信用卡帳單檔案。":"請先選擇銀行帳戶及 CSV／PDF 檔案。","error");return;}
 const mapping={};for(const select of $("bank-import-mapping").querySelectorAll("select"))if(select.value)mapping[select.dataset.importField]=select.value;
 for(const key of ["date","description"])if(!mapping[key]){notice("bank-imports-notice","日期及交易說明欄位皆須指定。","error");return;}
 if(!mapping.amount&&!mapping.debit_amount&&!mapping.credit_amount){notice("bank-imports-notice","請指定單一金額欄位，或至少指定支出／收入其中一欄。","error");return;}
 if(mapping.amount&&(mapping.debit_amount||mapping.credit_amount)){notice("bank-imports-notice","請使用單一金額欄位，或改用支出／收入分欄，不要混用。","error");return;}
 const form=new FormData();form.append("file",importSourceFile);form.append("mapping",JSON.stringify(mapping));
 $("bank-import-upload").disabled=true;
 try{const response=await fetch("/imports/batches?family_id="+selectedFamilyId+"&account_id="+$("bank-import-account").value+"&statement_kind="+bankImportMode,{method:"POST",headers:token()?{Authorization:"Bearer "+token()}: {},body:form});
  let data={};try{data=await response.json();}catch{}if(!response.ok)throw new Error(typeof data.detail==="string"?data.detail:(data.detail?.message||"建立匯入預覽失敗"));
  notice("bank-imports-notice","匯入預覽已建立；尚未新增正式交易。");$("bank-import-mapping-panel").classList.add("hidden");$("bank-import-inspect-form").reset();importSourceFile=null;passbookOcrSummary=null;selectedPassbookFiles=[];passbookPicker.value="";passbookCamera.value="";$("bank-import-passbook-selection").textContent="尚未選擇存摺照片。";$("bank-import-passbook-clear").disabled=true;await loadBankImportBatches();await loadBankImportBatch(data.batch.id);
 }catch(error){notice("bank-imports-notice","建立匯入預覽失敗："+error.message,"error");}
 finally{$("bank-import-upload").disabled=false;}
});
$("bank-import-confirm").addEventListener("click",async()=>{
 const isCard=bankImportMode==="credit_card";
 const createTransactions=!isCard&&$("bank-import-create-transactions").checked;
 const prompt=isCard
  ?"確認只匯入信用卡帳單明細供對帳？這不會新增正式支出或收入。信用卡繳款請透過「信用卡繳款」功能記錄，避免重複計算。"
  :createTransactions
   ?"確認匯入銀行明細，並將所有有效且非重複的資料建立為正式交易？疑似重複資料仍會保留供對帳。"
   :"確認只匯入銀行帳戶對帳明細，不自動新增正式交易？這是避免重複記帳的建議方式。";
 if(!selectedImportBatchId||!window.confirm(prompt))return;
 try{
  const result=await api("/imports/batches/"+selectedImportBatchId+"/confirm?family_id="+selectedFamilyId+"&create_transactions="+(createTransactions?"true":"false"),{method:"POST"});
  notice("bank-imports-notice",result.message||(isCard?"信用卡帳單明細已確認。":"銀行明細已確認。"));
  $("bank-import-create-transactions").checked=false;
  await loadBankImportBatches();await loadBankImportBatch(selectedImportBatchId);
 }catch(error){notice("bank-imports-notice","確認匯入失敗："+error.message,"error");}
});
$("bank-import-void").addEventListener("click",async()=>{
 if(!selectedImportBatchId||!window.confirm("取消此匯入批次？這只會取消暫存預覽，不會修改正式交易。"))return;
 try{await api("/imports/batches/"+selectedImportBatchId+"/void?family_id="+selectedFamilyId,{method:"POST"});notice("bank-imports-notice","匯入批次已取消。");await loadBankImportBatches();await loadBankImportBatch(selectedImportBatchId);}
 catch(error){notice("bank-imports-notice","取消批次失敗："+error.message,"error");}
});


// Permission-aware navigation and compact "More" tool finder.
function hasAnyCurrentFamilyPermission(permissionCodes){
  return permissionCodes.some(code=>currentFamilyPermissionCodes.has(code));
}

function applyMoreToolsFilter(){
  const search=$("more-tools-search");
  const query=(search?.value||"").trim().toLowerCase();
  const compact=Boolean(window.matchMedia&&window.matchMedia("(max-width: 1200px), (pointer: coarse)").matches);
  let visibleResults=0;

  document.querySelectorAll(".quick-tool-group").forEach(group=>{
    let groupResults=0;
    group.querySelectorAll(".quick-card-button").forEach(card=>{
      const permissionAllowed=card.dataset.permissionAllowed==="true";
      const text=card.textContent.toLowerCase();
      const matches=query?text.includes(query):(activeMoreCategory?group.dataset.category===activeMoreCategory:!compact);
      const visible=permissionAllowed&&matches;
      card.classList.toggle("hidden",!visible);
      if(visible){groupResults+=1;visibleResults+=1;}
    });
    group.classList.toggle("hidden",groupResults===0);
  });

  document.querySelectorAll(".more-category-button").forEach(button=>{
    button.setAttribute("aria-pressed",String(button.dataset.category===activeMoreCategory&&!query));
  });
  const guidance=$("more-tools-guidance");
  if(guidance){
    guidance.classList.toggle("hidden",Boolean(query)||Boolean(activeMoreCategory)||!compact);
    guidance.textContent=activeMoreCategory
      ?"目前顯示「"+(document.querySelector('.more-category-button[data-category="'+activeMoreCategory+'"]')?.textContent.trim()||"所選分類")+"」的功能。"
      :"請選擇上方分類，或直接輸入功能名稱搜尋。";
  }
  $("more-tools-empty")?.classList.toggle("hidden",!query||visibleResults>0);
}

function applyFamilyNavigationPermissions(){
  document.querySelectorAll(".quick-card-button[data-permissions],.quick-card-button[data-permissions-all]").forEach(card=>{
    const anyCodes=(card.dataset.permissions||"").split(",").map(code=>code.trim()).filter(Boolean);
    const allCodes=(card.dataset.permissionsAll||"").split(",").map(code=>code.trim()).filter(Boolean);
    const allowed=(!anyCodes.length||hasAnyCurrentFamilyPermission(anyCodes))&&allCodes.every(code=>currentFamilyPermissionCodes.has(code));
    card.dataset.permissionAllowed=String(allowed);
    card.classList.toggle("hidden",!allowed);
  });

  document.querySelectorAll(".workspace-shortcut[data-permissions],.workspace-shortcut[data-permissions-all]").forEach(button=>{
    const anyCodes=(button.dataset.permissions||"").split(",").map(code=>code.trim()).filter(Boolean);
    const allCodes=(button.dataset.permissionsAll||"").split(",").map(code=>code.trim()).filter(Boolean);
    const allowed=(!anyCodes.length||hasAnyCurrentFamilyPermission(anyCodes))&&allCodes.every(code=>currentFamilyPermissionCodes.has(code));
    button.classList.toggle("hidden",!allowed);
  });
  const workspaceShortcuts=$("workspace-shortcuts");
  if(workspaceShortcuts){
    const hasShortcuts=[...workspaceShortcuts.querySelectorAll(".workspace-shortcut")].some(button=>!button.classList.contains("hidden"));
    workspaceShortcuts.classList.toggle("hidden",!hasShortcuts);
  }

  const homeQuickActions=$("home-quick-actions");
  if(homeQuickActions){
    const buttons=[...homeQuickActions.querySelectorAll(".home-quick-action")];
    buttons.forEach(button=>{
      const anyCodes=(button.dataset.permissions||"").split(",").map(code=>code.trim()).filter(Boolean);
      const allCodes=(button.dataset.permissionsAll||"").split(",").map(code=>code.trim()).filter(Boolean);
      const allowed=Boolean(selectedFamilyId)&&(!anyCodes.length||hasAnyCurrentFamilyPermission(anyCodes))&&allCodes.every(code=>currentFamilyPermissionCodes.has(code));
      button.classList.toggle("hidden",!allowed);
    });
    const hasVisibleActions=buttons.some(button=>!button.classList.contains("hidden"));
    homeQuickActions.classList.toggle("hidden",!selectedFamilyId||!hasVisibleActions);
  }

  document.querySelectorAll(".app-nav-button[data-permissions]").forEach(button=>{
    const codes=button.dataset.permissions.split(",").map(code=>code.trim()).filter(Boolean);
    button.classList.toggle("hidden",!hasAnyCurrentFamilyPermission(codes));
  });

  document.querySelectorAll(".quick-tool-group").forEach(group=>{
    const allowedCount=[...group.querySelectorAll(".quick-card-button")].filter(card=>card.dataset.permissionAllowed==="true").length;
    group.dataset.allowedCount=String(allowedCount);
    const categoryButton=document.querySelector('.more-category-button[data-category="'+group.dataset.category+'"]');
    if(categoryButton){
      categoryButton.classList.toggle("hidden",allowedCount===0);
      const count=categoryButton.querySelector(".more-category-count");
      if(count)count.textContent=allowedCount+" 項";
    }
  });

  const moreButton=document.querySelector('#app-navigation [data-nav-action="more"]');
  const hasMoreTools=[...document.querySelectorAll(".quick-card-button")].some(card=>card.dataset.permissionAllowed==="true");
  moreButton?.classList.toggle("hidden",!hasMoreTools);
  $("more-tools-panel")?.classList.toggle("no-authorized-tools",!hasMoreTools);
  const homeSummaryAllowed=Boolean(
    selectedFamilyId&&currentFamilyPermissionCodes.has("reports.view")
  );
  $("home-finance-summary")?.classList.toggle("hidden",!homeSummaryAllowed);
  if(homeSummaryAllowed)void loadHomeFinanceSummary();

  const navigation=$("app-navigation");
  if(navigation){
    const visibleButtons=[...navigation.querySelectorAll(".app-nav-button")].filter(button=>!button.classList.contains("hidden"));
    navigation.style.setProperty("--visible-nav-items",String(Math.max(1,visibleButtons.length)));
    navigation.classList.toggle("hidden",visibleButtons.length===0);
  }
  if(activeMoreCategory){
    const categoryButton=document.querySelector('.more-category-button[data-category="'+activeMoreCategory+'"]');
    if(!categoryButton||categoryButton.classList.contains("hidden"))activeMoreCategory=null;
  }
  applyMoreToolsFilter();
}

(() => {
  const quickActions=document.getElementById("home-quick-actions");
  if(!quickActions)return;
  quickActions.addEventListener("click",event=>{
    const button=event.target.closest(".home-quick-action");
    if(!button||button.classList.contains("hidden"))return;
    const targetId=button.dataset.target;
    if(!targetId)return;
    const requestedType=button.dataset.transactionType;
    if(requestedType==="expense"||requestedType==="income"){
      pendingHomeQuickTransactionType=requestedType;
    }
    const navigationButton=[...document.querySelectorAll(".app-nav-button[data-nav-target]")].find(item=>item.dataset.navTarget===targetId&&!item.classList.contains("hidden"));
    if(navigationButton){
      navigationButton.click();
      return;
    }
    // Reuse the existing feature entry point and its permission-aware workspace flow.
    const opener=document.getElementById(targetId);
    opener?.click();
    if(!opener)pendingHomeQuickTransactionType=null;
  });
})();

async function refreshFamilyNavigationPermissions(preloadedCodes=null){
  recordLoginTrace("permissions-check;selected="+(selectedFamilyId?"yes":"no"));
  homeFinanceSummaryRequestId+=1;
  $("home-finance-summary")?.classList.add("hidden");
  activeMoreCategory=null;
  if($("more-tools-search"))$("more-tools-search").value="";
  if(Array.isArray(preloadedCodes)){
    recordLoginTrace("permissions-preloaded;count="+preloadedCodes.length);
    currentFamilyPermissionCodes=new Set(preloadedCodes);
    applyFamilyNavigationPermissions();
    window.dispatchEvent(new Event("family-finance:permissions-updated"));
    return;
  }
  if(!selectedFamilyId){
    recordLoginTrace("permissions-skipped-no-family");
    currentFamilyPermissionCodes=new Set();
    applyFamilyNavigationPermissions();
    window.dispatchEvent(new Event("family-finance:permissions-updated"));
    return;
  }
  try{
    recordLoginTrace("permissions-request-start");
    const result=await api("/families/"+selectedFamilyId+"/my-permissions");
    recordLoginTrace("permissions-request-success;count="+(result.permission_codes||[]).length);
    currentFamilyPermissionCodes=new Set(result.permission_codes||[]);
    applyFamilyNavigationPermissions();
    window.dispatchEvent(new Event("family-finance:permissions-updated"));
  }catch(error){
    recordLoginTrace("permissions-request-error;status="+(error.status||"unknown"));
    currentFamilyPermissionCodes=new Set();
    applyFamilyNavigationPermissions();
    window.dispatchEvent(new Event("family-finance:permissions-updated"));
    notice("notice-app","目前無法確認功能權限，請重新整理後再試。","error");
  }
}

function setCompactWorkspaceMode(enabled){
  const appView=document.getElementById("app-view");
  if(!appView)return;
  const compact=enabled===true;
  if(appView.classList.contains("workspace-mode")!==compact){
    appView.classList.toggle("workspace-mode",compact);
  }
  if(!compact&&appView.classList.contains("workspace-family-open")){
    appView.classList.remove("workspace-family-open");
  }
  const title=document.getElementById("app-view-title");
  const nextTitle=compact?"家庭工作區":"家庭總覽";
  if(title&&title.textContent!==nextTitle)title.textContent=nextTitle;
  const familyToggle=document.getElementById("workspace-family-toggle");
  if(familyToggle&&familyToggle.getAttribute("aria-expanded")!=="false"){
    familyToggle.setAttribute("aria-expanded","false");
  }
}

// Responsive primary navigation: reuse existing feature buttons and permission checks.
(() => {
  const navigation = document.getElementById("app-navigation");
  const morePanel = document.getElementById("more-tools-panel");
  if (!navigation || !morePanel) return;

  let navigationTriggeredCard = false;
  const appView = document.getElementById("app-view");
  const familyToggle = document.getElementById("workspace-family-toggle");
  const familyPanel = document.getElementById("family-panel");

  familyToggle?.addEventListener("click", () => {
    const expanded = appView?.classList.toggle("workspace-family-open") === true;
    familyToggle.setAttribute("aria-expanded", String(expanded));
    if (expanded) familyPanel?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  const searchInput = document.getElementById("more-tools-search");
  const categoryPicker = document.getElementById("more-category-picker");

  searchInput?.addEventListener("input", () => {
    activeMoreCategory = null;
    applyMoreToolsFilter();
  });

  categoryPicker?.addEventListener("click", event => {
    const categoryButton = event.target.closest(".more-category-button");
    if (!categoryButton || categoryButton.classList.contains("hidden")) return;
    activeMoreCategory = categoryButton.dataset.category;
    if (searchInput) searchInput.value = "";
    applyMoreToolsFilter();
  });

  function setActive(key) {
    navigation.querySelectorAll(".app-nav-button").forEach(button => {
      const active = button.dataset.navKey === key;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function closeMorePanel() {
    morePanel.classList.add("hidden");
    const moreButton = navigation.querySelector('[data-nav-action="more"]');
    if (moreButton) moreButton.setAttribute("aria-expanded", "false");
  }

  function returnToFamilyOverview() {
    closeMorePanel();
    document.querySelectorAll("#app-view > .panel[id$='-view']").forEach(panel => {
      panel.classList.add("hidden");
    });
    setCompactWorkspaceMode(false);
    setActive("overview");
    void loadHomeFinanceSummary();
    document.querySelector(".family-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  document.getElementById("workspace-home-button")?.addEventListener("click", returnToFamilyOverview);

  navigation.addEventListener("click", event => {
    const button = event.target.closest(".app-nav-button");
    if (!button) return;

    const action = button.dataset.navAction;
    if (action === "more") {
      const opening = morePanel.classList.contains("hidden");
      morePanel.classList.toggle("hidden", !opening);
      button.setAttribute("aria-expanded", opening ? "true" : "false");
      setActive("more");
      if (opening) {
        setCompactWorkspaceMode(true);
        activeMoreCategory = null;
        if (searchInput) searchInput.value = "";
        applyMoreToolsFilter();
        morePanel.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (!document.querySelector("#app-view > .panel[id$='-view']:not(.hidden)")) {
        setCompactWorkspaceMode(false);
      }
      return;
    }

    closeMorePanel();
    if (action === "overview") {
      returnToFamilyOverview();
      return;
    }

    const target = button.dataset.navTarget;
    if (target) {
      setActive(button.dataset.navKey);
      const existingButton = document.getElementById(target);
      if (existingButton) {
        navigationTriggeredCard = true;
        existingButton.click();
        navigationTriggeredCard = false;
      }
    }
  });

  morePanel.addEventListener("click", event => {
    const card = event.target.closest(".quick-card-button");
    if (!card || navigationTriggeredCard) return;
    closeMorePanel();
    setActive("more");
  });
})();


// Keep a one-tap route back to the active workspace heading on long screens.
(() => {
  const button=document.getElementById("workspace-back-to-top");
  if(!button)return;
  const getActiveWorkspace=()=>[...document.querySelectorAll("#app-view > .panel[id$='-view']")]
    .find(panel=>!panel.classList.contains("hidden"));
  let framePending=false;
  const updateVisibility=()=>{
    if(framePending)return;
    framePending=true;
    window.requestAnimationFrame(()=>{
      framePending=false;
      const activeWorkspace=getActiveWorkspace();
      button.classList.toggle("hidden",!activeWorkspace||window.scrollY<320);
    });
  };
  button.addEventListener("click",()=>{
    const activeWorkspace=getActiveWorkspace();
    // The workspace heading is sticky; scrolling it into view can be a no-op
    // because it remains visible while the user is deep in the page.
    const target=activeWorkspace;
    if(!target)return;
    const reduceMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches===true;
    target.scrollIntoView({behavior:reduceMotion?"auto":"smooth",block:"start"});
  });
  window.addEventListener("scroll",updateVisibility,{passive:true});
  window.addEventListener("resize",updateVisibility);
  updateVisibility();
})();

// Keep one main workspace visible at a time and provide direct cross-workspace shortcuts.
// Hidden workspaces retain their form state; switching never discards unsaved input.
(() => {
  const shortcuts=document.getElementById("workspace-shortcuts");
  if(!shortcuts)return;
  const viewByButton={
    "open-accounts":"accounts-view","open-transactions":"transactions-view",
    "open-transfers":"transfers-view","open-credit-card-payments":"credit-card-payments-view",
    "open-bills":"bills-view","open-bill-payments":"bill-payments-view",
    "open-recurring-bills":"recurring-bills-view","open-reports":"reports-view",
    "open-categories":"categories-view","open-attachments":"attachments-view",
    "open-notifications-exports":"notifications-exports-view","open-einvoice-csv":"einvoice-csv-view","open-bank-imports":"bank-imports-view",
    "open-bank-reconciliation":"bank-reconciliation-view","open-family-members":"family-members-view",
    "open-family-roles":"family-roles-view","open-audit-logs":"audit-logs-view"
  };
  // Include every top-level workspace panel, including future modules added after this map.
  const workspaceViews=[...document.querySelectorAll("#app-view > .panel[id$='-view']")];
  function hasVisibleWorkspace(){return workspaceViews.some(view=>!view.classList.contains("hidden"));}
  function syncCompactWorkspaceMode(){
    const appView=document.getElementById("app-view");
    if(!appView||appView.classList.contains("hidden"))return;
    const moreOpen=!document.getElementById("more-tools-panel")?.classList.contains("hidden");
    setCompactWorkspaceMode(hasVisibleWorkspace()||moreOpen);
  }
  // Keep the compact state synchronized even when a module is opened or closed
  // through a secondary navigation path rather than one of the main shortcuts.
  if("MutationObserver" in window){
    let scheduledSync=0;
    let observerWindowStart=0;
    let observerWindowCount=0;
    let totalObserverCallbacks=0;
    let workspaceModeObserver=null;
    const scheduleWorkspaceModeSync=()=>{
      const now=performance.now();
      if(now-observerWindowStart>=1000){
        observerWindowStart=now;
        observerWindowCount=0;
      }
      observerWindowCount+=1;
      totalObserverCallbacks+=1;
      if([1,2,5,10,20,40,80].includes(totalObserverCallbacks)){
        recordLoginTrace("workspace-observer-callbacks;count="+totalObserverCallbacks);
      }
      // A runaway attribute-observer loop must never monopolize the UI thread.
      if(observerWindowCount>120){
        workspaceModeObserver?.disconnect();
        if(scheduledSync)window.cancelAnimationFrame(scheduledSync);
        scheduledSync=0;
        recordLoginTrace("workspace-observer-loop-guard;count="+totalObserverCallbacks);
        return;
      }
      if(scheduledSync)return;
      scheduledSync=window.requestAnimationFrame(()=>{
        scheduledSync=0;
        syncCompactWorkspaceMode();
      });
    };
    workspaceModeObserver=new MutationObserver(scheduleWorkspaceModeSync);
    workspaceViews.forEach(view=>workspaceModeObserver.observe(view,{attributes:true,attributeFilter:["class"]}));
    const morePanelForObserver=document.getElementById("more-tools-panel");
    if(morePanelForObserver)workspaceModeObserver.observe(morePanelForObserver,{attributes:true,attributeFilter:["class"]});
    const appViewForObserver=document.getElementById("app-view");
    if(appViewForObserver)workspaceModeObserver.observe(appViewForObserver,{attributes:true,attributeFilter:["class"]});
  }
  function showOnly(viewId){workspaceViews.forEach(view=>view.classList.toggle("hidden",view.id!==viewId));}
  syncCompactWorkspaceMode();
  document.addEventListener("click",event=>{
    const opener=event.target.closest("button[id^='open-']");
    if(!opener)return;
    const viewId=viewByButton[opener.id];
    if(!viewId)return;
    if(!selectedFamilyId)return;
    setCompactWorkspaceMode(true);
    showOnly(viewId);
    shortcuts.querySelectorAll(".workspace-shortcut").forEach(button=>{
      const active=button.dataset.target===opener.id;
      button.classList.toggle("active",active);
      if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");
    });
  },true);
  shortcuts.addEventListener("click",event=>{
    const button=event.target.closest(".workspace-shortcut");
    if(!button||button.classList.contains("hidden"))return;
    document.getElementById(button.dataset.target)?.click();
  });
  document.querySelectorAll(".app-nav-button[data-nav-action='overview']").forEach(button=>{
    button.addEventListener("click",()=>{
      workspaceViews.forEach(view=>view.classList.add("hidden"));
      setCompactWorkspaceMode(false);
      document.getElementById("family-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      shortcuts.querySelectorAll(".workspace-shortcut").forEach(item=>{
        item.classList.remove("active");item.removeAttribute("aria-current");
      });
    });
  });
})();
