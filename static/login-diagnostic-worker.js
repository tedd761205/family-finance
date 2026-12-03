/* Opt-in login diagnostic worker. Sends no account or financial information. */
let pageId = "";
let pageStartedAt = 0;
let timer = null;
let heartbeatCount = 0;
const MAX_HEARTBEATS = 18;

function sendHeartbeat() {
  if (!pageId || heartbeatCount >= MAX_HEARTBEATS) {
    if (timer) clearInterval(timer);
    timer = null;
    return;
  }
  heartbeatCount += 1;
  const payload = {
    event: "worker-heartbeat",
    page_id: pageId,
    page_age_ms: Math.max(0, Date.now() - pageStartedAt),
    execution_mode: "worker",
    visibility: "worker",
    has_focus: false,
    auth_display: "",
    app_display: "",
    family_count: 0,
    family_cards: 0,
    selected_family: false,
    session_token_present: false,
    load_generation: 0,
    active_loads: "",
    load_stage: "",
    last_interaction: "",
    login_trace: [],
    error_types: []
  };
  fetch(self.location.origin + "/client-diagnostics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "omit",
    cache: "no-store"
  }).catch(() => {});
}

self.addEventListener("message", event => {
  const data = event.data || {};
  if (data.type === "start" && typeof data.page_id === "string") {
    pageId = data.page_id.slice(0, 64);
    pageStartedAt = Date.now();
    heartbeatCount = 0;
    if (timer) clearInterval(timer);
    sendHeartbeat();
    timer = setInterval(sendHeartbeat, 5000);
  } else if (data.type === "stop") {
    pageId = "";
    if (timer) clearInterval(timer);
    timer = null;
    self.close();
  }
});
