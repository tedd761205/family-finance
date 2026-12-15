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

  function showServiceWorkerUpdateNotice() {
    if (document.getElementById("pwa-update-notice")) return;
    const notice = document.createElement("section");
    notice.id = "pwa-update-notice";
    notice.className = "pwa-update-notice";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    const copy = document.createElement("p");
    copy.className = "pwa-update-copy";
    copy.textContent = "家庭記帳已更新。請先完成目前操作，再重新整理套用新版；系統不會自動中斷目前畫面。";
    const actions = document.createElement("div");
    actions.className = "pwa-update-actions";
    const refreshButton = document.createElement("button");
    refreshButton.type = "button";
    refreshButton.className = "pwa-update-refresh";
    refreshButton.textContent = "重新整理套用";
    refreshButton.addEventListener("click", () => window.location.reload());
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "pwa-update-dismiss";
    dismissButton.textContent = "稍後";
    dismissButton.setAttribute("aria-label", "稍後再套用更新");
    dismissButton.addEventListener("click", () => notice.remove());
    actions.append(refreshButton, dismissButton);
    notice.append(copy, actions);
    const container = document.querySelector(".shell") || document.body;
    container.prepend(notice);
  }

  if ("serviceWorker" in navigator) {
    let hadActiveController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadActiveController) {
        // Do not show an update prompt for the first-ever service worker install.
        hadActiveController = true;
        return;
      }
      showServiceWorkerUpdateNotice();
    });
    navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch(() => {
      // PWA installation is optional; the regular web app remains usable.
    });
  }

  const installButton = document.getElementById("pwa-install-button");
  const installGuide = document.getElementById("pwa-install-guide");
  const guideCopy = document.getElementById("pwa-install-guide-copy");
  const guideSteps = document.getElementById("pwa-install-guide-steps");
  const closeGuideButton = document.getElementById("pwa-install-guide-close");
  let deferredInstallPrompt = null;

  function isStandaloneMode() {
    const displayModeStandalone = window.matchMedia &&
      window.matchMedia("(display-mode: standalone)").matches;
    return Boolean(displayModeStandalone || navigator.standalone === true);
  }

  function getPlatform() {
    const userAgent = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (isIOS) return "ios";
    if (/Android/i.test(userAgent)) return "android";
    return "other";
  }

  function isMobileDevice() {
    return getPlatform() !== "other" ||
      (window.matchMedia && window.matchMedia("(max-width: 760px)").matches &&
       navigator.maxTouchPoints > 0);
  }

  function hideInstallUi() {
    if (installButton) installButton.classList.add("hidden");
    if (installGuide) installGuide.classList.add("hidden");
  }

  function showInstallButton() {
    if (!installButton || isStandaloneMode()) {
      hideInstallUi();
      return;
    }
    if (deferredInstallPrompt || isMobileDevice()) {
      installButton.textContent = getPlatform() === "ios" ? "加入主畫面" : "安裝 App";
      installButton.classList.remove("hidden");
    }
  }

  function showInstallGuide() {
    if (!installGuide || !guideCopy || !guideSteps) return;

    const platform = getPlatform();
    const instructions = platform === "ios"
      ? {
          copy: "iPhone／iPad 請使用 Safari 開啟家庭記帳網址，再依照以下步驟加入主畫面：",
          steps: [
            "點 Safari 的分享圖示（方框加向上箭頭）。",
            "在分享選單選擇「加入主畫面」。",
            "確認名稱為「家庭記帳」，再點「新增」。"
          ]
        }
      : platform === "android"
        ? {
            copy: "在 Android 手機上，可從 Chrome 選單手動安裝：",
            steps: [
              "點 Chrome 右上角的「⋮」選單。",
              "選擇「安裝應用程式」；若沒有此選項，選擇「新增至主畫面」。",
              "依照手機提示完成安裝。"
            ]
          }
        : {
            copy: "請從目前瀏覽器的選單尋找安裝選項：",
            steps: [
              "選擇「安裝應用程式」或「新增至主畫面」。",
              "依照瀏覽器提示完成安裝。"
            ]
          };

    guideCopy.textContent = instructions.copy;
    guideSteps.replaceChildren();
    instructions.steps.forEach((step) => {
      const item = document.createElement("li");
      item.textContent = step;
      guideSteps.append(item);
    });
    installGuide.classList.remove("hidden");
  }

  if (installButton && installGuide) {
    installButton.addEventListener("click", async () => {
      if (isStandaloneMode()) {
        hideInstallUi();
        return;
      }

      if (deferredInstallPrompt) {
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        promptEvent.prompt();
        try {
          const choice = await promptEvent.userChoice;
          if (choice && choice.outcome === "accepted") {
            hideInstallUi();
            return;
          }
        } catch (_) {
          // Fall back to clear manual instructions if the browser prompt fails.
        }
      }
      showInstallGuide();
    });
  }

  if (closeGuideButton && installGuide) {
    closeGuideButton.addEventListener("click", () => {
      installGuide.classList.add("hidden");
    });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showInstallButton();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    hideInstallUi();
  });

  window.addEventListener("pageshow", showInstallButton);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", showInstallButton, { once: true });
  } else {
    showInstallButton();
  }
})();
