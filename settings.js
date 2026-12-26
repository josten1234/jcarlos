// Website Settings page: playback options (stored in this browser) and app downloads.
(function () {
  const PREF_KEY = "jcarlos_prefs";
  const remember = document.getElementById("rememberTrack");
  const autoplay = document.getElementById("autoplayNext");
  const msg = document.getElementById("prefsMsg");

  // Desktop app detection (Windows WebView2, Mac WebKit)
  const inWinApp = !!(window.chrome && window.chrome.webview);
  const inMacApp = !!(
    window.webkit &&
    window.webkit.messageHandlers &&
    window.webkit.messageHandlers.player
  );
  const inApp = inWinApp || inMacApp;

  function sendToApp(message) {
    try {
      if (inWinApp) window.chrome.webview.postMessage(message);
      else if (inMacApp) window.webkit.messageHandlers.player.postMessage(message);
    } catch (err) {}
  }

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
      return { rememberTrack: p.rememberTrack !== false, autoplayNext: p.autoplayNext !== false };
    } catch (err) {
      return { rememberTrack: true, autoplayNext: true };
    }
  }

  function savePrefs() {
    if (inApp) sendToApp({ action: "setRememberTrack", value: remember.checked });
    try {
      localStorage.setItem(
        PREF_KEY,
        JSON.stringify({ rememberTrack: remember.checked, autoplayNext: autoplay.checked })
      );
      if (msg) msg.textContent = "Saved.";
    } catch (err) {
      if (msg) msg.textContent = "This browser blocked saving your choice.";
    }
  }

  function fmtSize(bytes) {
    if (!bytes) return "";
    return Math.round((bytes / 1048576) * 10) / 10 + " MB";
  }

  function fillApp(prefix, info) {
    const link = document.getElementById(prefix + "Link");
    const infoEl = document.getElementById(prefix + "Info");
    if (!info || !info.url) {
      if (infoEl) infoEl.textContent = "No download is ready yet.";
      return;
    }
    if (infoEl) {
      infoEl.textContent = "Version " + info.version + (info.size ? " · " + fmtSize(info.size) : "");
    }
    if (link) {
      link.href = info.url;
      link.hidden = false;
    }
  }

  async function loadApps() {
    try {
      const res = await fetch("/api/apps");
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      const apps = data.apps || {};
      fillApp("win", apps.win);
      fillApp("mac", apps.mac);
    } catch (err) {
      const winInfo = document.getElementById("winInfo");
      const macInfo = document.getElementById("macInfo");
      if (winInfo) winInfo.textContent = "Could not load. Try again later.";
      if (macInfo) macInfo.textContent = "Could not load. Try again later.";
    }
  }

  // ---- Themes ----
  const THEME_KEY = "jcarlos_theme";
  const THEMES = ["night", "ocean", "rose", "forest", "apple"];
  const grid = document.getElementById("themeGrid");

  function applyTheme(t) {
    if (THEMES.indexOf(t) === -1) t = "night";
    if (t === "night") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    if (!grid) return;
    grid.querySelectorAll(".theme-option").forEach((b) => {
      const on = b.dataset.themeValue === t;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-checked", String(on));
    });
  }

  let savedTheme = "night";
  try {
    savedTheme = localStorage.getItem(THEME_KEY) || "night";
  } catch (err) {}
  applyTheme(savedTheme);
  if (grid) {
    grid.addEventListener("click", (e) => {
      const btn = e.target.closest(".theme-option");
      if (!btn) return;
      const t = btn.dataset.themeValue;
      try {
        localStorage.setItem(THEME_KEY, t);
      } catch (err) {}
      applyTheme(t);
    });
  }

  const prefs = loadPrefs();
  remember.checked = prefs.rememberTrack;
  autoplay.checked = prefs.autoplayNext;
  remember.addEventListener("change", savePrefs);
  autoplay.addEventListener("change", savePrefs);

  // ---- Desktop app: update settings live on this page ----
  if (inApp) {
    const appPanel = document.getElementById("appPanel");
    const appsPanel = document.getElementById("appsPanel");
    const appVersion = document.getElementById("appVersion");
    const appAuto = document.getElementById("appAutoUpdate");
    const appCheckBtn = document.getElementById("appCheckBtn");
    const appUpdateBtn = document.getElementById("appUpdateBtn");
    const appUpdateMsg = document.getElementById("appUpdateMsg");
    if (appPanel) appPanel.hidden = false;
    if (appsPanel) appsPanel.hidden = true;

    window.__jcApp = {
      onMessage: function (m) {
        if (!m) return;
        if (m.type === "info") {
          if (appVersion) appVersion.textContent = "JCarlos app version " + m.version;
          if (appAuto) appAuto.checked = !!m.autoUpdate;
        } else if (m.type === "updateStatus") {
          if (appUpdateMsg) appUpdateMsg.textContent = m.text || "";
          if (appCheckBtn) appCheckBtn.disabled = !!m.busy;
          if (appUpdateBtn) {
            if (m.available) appUpdateBtn.hidden = false;
            appUpdateBtn.disabled = !!m.busy;
          }
        }
      },
    };

    if (appAuto) {
      appAuto.addEventListener("change", () => {
        sendToApp({ action: "setAutoUpdate", value: appAuto.checked });
      });
    }
    const forgetLoginBtn = document.getElementById("forgetLoginBtn");
    const savedLoginMsg = document.getElementById("savedLoginMsg");
    if (forgetLoginBtn) {
      forgetLoginBtn.addEventListener("click", () => {
        sendToApp({ action: "forgetLogin" });
        if (savedLoginMsg) savedLoginMsg.textContent = "Saved login removed from this computer.";
      });
    }
    if (appCheckBtn) {
      appCheckBtn.addEventListener("click", () => {
        if (appUpdateBtn) appUpdateBtn.hidden = true;
        if (appUpdateMsg) appUpdateMsg.textContent = "Checking for updates…";
        appCheckBtn.disabled = true;
        sendToApp({ action: "checkUpdate" });
      });
    }
    if (appUpdateBtn) {
      appUpdateBtn.addEventListener("click", () => {
        appUpdateBtn.disabled = true;
        appUpdateBtn.hidden = true;
        if (appUpdateMsg) appUpdateMsg.textContent = "Downloading and installing the update…";
        sendToApp({ action: "installUpdate" });
      });
    }
    sendToApp({ action: "getInfo" });
  }

  if (window.NW && NW.ready) {
    NW.ready.then((user) => {
      if (!user) return;
      // Show Studio and Admin links for the roles that can use them, like the other pages do.
      const studioNav = document.getElementById("studioNav");
      const adminNav = document.getElementById("adminNav");
      if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
      if (adminNav) adminNav.hidden = user.role !== "admin";
      loadApps();
    });
  }
})();
