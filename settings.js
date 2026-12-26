// Website Settings page: playback options (stored in this browser) and app downloads.
(function () {
  const PREF_KEY = "jcarlos_prefs";
  const remember = document.getElementById("rememberTrack");
  const autoplay = document.getElementById("autoplayNext");
  const msg = document.getElementById("prefsMsg");

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
      return { rememberTrack: p.rememberTrack !== false, autoplayNext: p.autoplayNext !== false };
    } catch (err) {
      return { rememberTrack: true, autoplayNext: true };
    }
  }

  function savePrefs() {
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
  const THEMES = ["night", "ocean", "rose", "forest"];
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

  if (window.NW && NW.ready) {
    NW.ready.then((user) => {
      if (!user) return;
      loadApps();
    });
  }
})();
