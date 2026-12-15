(() => {
  "use strict";

  const offlineMessage =
    "目前離線：只能開啟已快取的系統外殼；登入、查帳、儲存及附件功能都需要網路。請恢復連線後再操作。";

  function updateNetworkNotice() {
    const existing = document.getElementById("pwa-network-status");
    if (navigator.onLine) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;

    const notice = document.createElement("div");
    notice.id = "pwa-network-status";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    notice.textContent = offlineMessage;
    notice.style.cssText = [
      "box-sizing:border-box",
      "margin:0 auto 12px",
      "padding:12px 16px",
      "border:1px solid #b98536",
      "border-radius:12px",
      "background:#fff4d8",
      "color:#49320e",
      "font-size:14px",
      "font-weight:700",
      "line-height:1.6"
    ].join(";");
    const container = document.querySelector(".shell") || document.body;
    container.prepend(notice);
  }

  function initializeNetworkNotice() {
    updateNetworkNotice();
    window.addEventListener("online", updateNetworkNotice);
    window.addEventListener("offline", updateNetworkNotice);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeNetworkNotice, { once: true });
  } else {
    initializeNetworkNotice();
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch(() => {
      // PWA installation is optional; the regular web app remains usable.
    });
  }

  let deferredInstallPrompt = null;
  const installButton = document.getElementById("pwa-install-button");

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (installButton) installButton.classList.remove("hidden");
  });

  if (installButton) {
    installButton.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } finally {
        deferredInstallPrompt = null;
        installButton.classList.add("hidden");
      }
    });
  }

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (installButton) installButton.classList.add("hidden");
  });
})();
