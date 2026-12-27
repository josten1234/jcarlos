// Shared header account area for every logged-in page.
(function () {
  const state = { user: null };

  function saveRole(role) {
    try {
      localStorage.setItem("jcarlos_role", role || "user");
    } catch (e) {}
    if (role === "artist" || role === "admin") document.documentElement.dataset.role = role;
    else delete document.documentElement.dataset.role;
  }

  function bind(user) {
    state.user = user;
    saveRole(user.role);
    const el = (id) => document.getElementById(id);
    // Show Studio and Admin straight away, on every page.
    const studioNav = el("studioNav");
    if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
    const adminNav = el("adminNav");
    if (adminNav) adminNav.hidden = user.role !== "admin";
    const avatar = el("accountAvatar");
    const fallback = el("accountAvatarFallback");
    const name = el("accountUser");
    if (avatar) {
      if (user.avatar_url) {
        avatar.src = user.avatar_url;
        avatar.hidden = false;
        if (fallback) fallback.hidden = true;
      } else {
        avatar.hidden = true;
        if (fallback) {
          fallback.hidden = false;
          fallback.textContent = (user.display_name || user.username || "?").trim().charAt(0).toUpperCase();
        }
      }
    }
    if (name) {
      name.textContent = user.display_name || user.username;
      if (user.verified) name.insertAdjacentHTML("beforeend", verifiedBadgeHtml());
    }
  }

  async function refresh() {
    const res = await fetch("/api/me");
    if (!res.ok) {
      location.href = "/login.html?next=" + encodeURIComponent(location.pathname + location.search);
      throw new Error("not logged in");
    }
    const data = await res.json();
    bind(data.user);
    return data.user;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const out = document.getElementById("logoutBtn");
    if (out) {
      out.addEventListener("click", async () => {
        try {
          await fetch("/api/logout", { method: "POST" });
        } catch (err) {}
        try {
          localStorage.removeItem("jcarlos_role");
        } catch (err) {}
        location.href = "/login.html";
      });
    }

    // Account popup card: click the profile to open a small menu.
    const account = document.getElementById("account");
    const profile = account ? account.querySelector(".account-profile") : null;
    if (account && profile) {
      const closeMenu = () => {
        const m = account.querySelector(".account-menu");
        if (m) m.hidden = true;
      };
      profile.addEventListener("click", (e) => {
        // Only the Apple theme uses the popup card. Other themes go to the profile page as before.
        if (!isAppleTheme()) return;
        e.preventDefault();
        let menu = account.querySelector(".account-menu");
        if (menu) {
          menu.hidden = !menu.hidden;
          return;
        }
        menu = document.createElement("div");
        menu.className = "account-menu";
        menu.setAttribute("role", "menu");
        const u = state.user || {};
        const displayName = u.display_name || u.username || "Account";
        const initial = displayName.trim().charAt(0).toUpperCase() || "?";
        const head = document.createElement("div");
        head.className = "account-menu-head";
        const gear = document.createElement("a");
        gear.className = "account-menu-gear";
        gear.href = "/settings.html";
        gear.title = "Settings";
        gear.setAttribute("aria-label", "Settings");
        gear.innerHTML =
          '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.8 7.8 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3h-4l-.3 2.6a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.8 7.8 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.7 7.7 0 0 0 1.7 1L11 21h4l.3-2.6a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.4zM13 15.5A3.5 3.5 0 1 1 13 8.5a3.5 3.5 0 0 1 0 7z"/></svg>';
        let av;
        if (u.avatar_url) {
          av = document.createElement("img");
          av.className = "account-menu-avatar";
          av.src = u.avatar_url;
          av.alt = "";
        } else {
          av = document.createElement("span");
          av.className = "account-menu-avatar avatar-fallback";
          av.textContent = initial;
        }
        const name = document.createElement("p");
        name.className = "account-menu-name";
        name.textContent = displayName;
        head.append(gear, av, name);
        menu.appendChild(head);
        const link = (href, label) => {
          const a = document.createElement("a");
          a.href = href;
          a.textContent = label;
          a.setAttribute("role", "menuitem");
          menu.appendChild(a);
        };
        link("/profile.html", "View Profile");
        link("/settings.html", "Settings");
        if (u.role === "admin") link("/admin.html", "Admin");
        const logout = document.createElement("button");
        logout.type = "button";
        logout.textContent = "Log out";
        logout.setAttribute("role", "menuitem");
        logout.addEventListener("click", async () => {
          try {
            await fetch("/api/logout", { method: "POST" });
          } catch (err) {}
          try {
            localStorage.removeItem("jcarlos_role");
          } catch (err) {}
          location.href = "/login.html";
        });
        menu.appendChild(logout);
        account.appendChild(menu);
      });
      document.addEventListener("click", (e) => {
        const m = account.querySelector(".account-menu");
        if (m && !m.hidden && !account.contains(e.target)) closeMenu();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeMenu();
      });
    }
  });

  function isAppleTheme() {
    if (document.documentElement.dataset.theme === "apple") return true;
    try {
      return localStorage.getItem("jcarlos_theme") === "apple";
    } catch (e) {
      return false;
    }
  }

  // In-page dialog, because the Preview browser blocks window.prompt() and window.confirm().
  function dialog(opts) {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "modal-backdrop";
      const modal = document.createElement("div");
      modal.className = "modal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");

      const title = document.createElement("h3");
      title.textContent = opts.title || "Are you sure?";
      modal.appendChild(title);
      if (opts.text) {
        const p = document.createElement("p");
        p.className = "modal-text";
        p.textContent = opts.text;
        modal.appendChild(p);
      }

      const form = document.createElement("form");
      form.noValidate = true;
      const inputs = [];
      (opts.fields || []).forEach((f) => {
        const label = document.createElement("label");
        label.className = "field";
        const span = document.createElement("span");
        span.textContent = f.label;
        label.appendChild(span);
        const input = document.createElement(f.type === "textarea" ? "textarea" : "input");
        if (f.type && f.type !== "textarea") input.type = f.type;
        if (f.maxlength) input.maxLength = f.maxlength;
        if (f.placeholder) input.placeholder = f.placeholder;
        input.value = f.value || "";
        label.appendChild(input);
        form.appendChild(label);
        inputs.push({ name: f.name, input });
      });

      const error = document.createElement("p");
      error.className = "form-msg error";
      form.appendChild(error);

      const actions = document.createElement("div");
      actions.className = "modal-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn-secondary";
      cancel.textContent = opts.cancelText || "Cancel";
      const ok = document.createElement("button");
      ok.type = "submit";
      ok.className = opts.danger ? "btn-small modal-danger" : "btn-primary";
      ok.textContent = opts.okText || "Save";
      actions.append(cancel, ok);
      form.appendChild(actions);
      modal.appendChild(form);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      (inputs[0] ? inputs[0].input : ok).focus();

      function close(result) {
        document.removeEventListener("keydown", onKey);
        backdrop.remove();
        resolve(result);
      }
      function onKey(e) {
        if (e.key === "Escape") close(null);
      }
      document.addEventListener("keydown", onKey);
      cancel.addEventListener("click", () => close(null));
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) close(null);
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (inputs.length === 0) {
          close({});
          return;
        }
        const values = {};
        for (const { name, input } of inputs) {
          values[name] = input.value.trim();
          if (opts.required && !values[name]) {
            error.textContent = "Fill in all fields.";
            input.focus();
            return;
          }
        }
        close(values);
      });
    });
  }

  async function confirmDialog(text, okText) {
    const result = await dialog({ title: text, okText: okText || "Delete", danger: true });
    return result !== null;
  }

  // Service worker for the installable app version (works on https or localhost).
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  const VERIFIED_SVG =
    '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 2l2.4 1.8 3 .1.9 2.9 2.4 1.8-1 2.8 1 2.8-2.4 1.8-.9 2.9-3 .1L12 22l-2.4-1.8-3-.1-.9-2.9L3.3 15.4l1-2.8-1-2.8 2.4-1.8.9-2.9 3-.1z"/><path fill="#fff" d="M10.6 15.4l-3-3 1.3-1.3 1.7 1.7 4.5-4.5 1.3 1.3z"/></svg>';

  function verifiedBadgeHtml() {
    return '<span class="verified-badge" title="Verified" aria-label="Verified">' + VERIFIED_SVG + "</span>";
  }

  window.NW = {
    get user() {
      return state.user;
    },
    refresh,
    dialog,
    confirmDialog,
    verifiedBadgeHtml,
    ready: refresh().catch(() => null),
  };
})();
