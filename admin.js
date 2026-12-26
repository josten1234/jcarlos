const $ = (id) => document.getElementById(id);
const createForm = $("createForm");
const newUsername = $("newUsername");
const newPassword = $("newPassword");
const newRole = $("newRole");
const createBtn = $("createBtn");
const createMsg = $("createMsg");
const userRows = $("userRows");
const listMsg = $("listMsg");
const adminTracks = $("adminTracks");
const adminTracksMsg = $("adminTracksMsg");
const gateStatus = $("gateStatus");
const gatePassword = $("gatePassword");
const gateSaveBtn = $("gateSaveBtn");
const gateRemoveBtn = $("gateRemoveBtn");
const gateMsg = $("gateMsg");

const ROLE_LABELS = { user: "User", artist: "Artist", admin: "Admin" };
let me = null;
let allUsers = [];

function fmtDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function flash(el, text, kind) {
  el.hidden = false;
  el.textContent = text;
  el.className = "form-msg" + (kind ? " " + kind : "");
}

function coverStyle(track) {
  if (track.coverUrl) return `background:center/cover no-repeat url('${track.coverUrl}')`;
  return `background:${track.cover}`;
}

async function init() {
  const user = await NW.ready;
  if (!user) return;
  if (user.role !== "admin") {
    location.href = "/index.html";
    return;
  }
  me = user;
  const studioNav = $("studioNav");
  if (studioNav) studioNav.hidden = false;
  await loadUsers();
  await loadTracks();
  loadGate();
}

async function loadUsers() {
  try {
    const res = await fetch("/api/admin/users");
    if (res.status === 401) return (location.href = "/login.html");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(listMsg, data.error || "Could not load accounts.", "error");
      return;
    }
    renderUsers(data.users || []);
  } catch (err) {
    flash(listMsg, "Cannot reach the server.", "error");
  }
}

function renderUsers(users) {
  allUsers = users;
  userRows.innerHTML = "";
  users.forEach((u) => {
    const tr = document.createElement("tr");

    const nameTd = document.createElement("td");
    nameTd.textContent = u.username;
    if (u.verified) nameTd.insertAdjacentHTML("beforeend", NW.verifiedBadgeHtml());

    const roleTd = document.createElement("td");
    roleTd.className = "role-cell";
    const badge = document.createElement("span");
    badge.className =
      "badge" + (u.role === "admin" ? " badge-admin" : u.role === "artist" ? " badge-artist" : "");
    badge.textContent = ROLE_LABELS[u.role] || "User";
    roleTd.appendChild(badge);
    if (u.banned) {
      const paused = document.createElement("span");
      paused.className = "badge badge-paused";
      paused.textContent = "Paused";
      roleTd.appendChild(paused);
    }

    const dateTd = document.createElement("td");
    dateTd.textContent = fmtDate(u.created_at);

    const actTd = document.createElement("td");
    actTd.className = "cell-action";

    const actions = document.createElement("div");
    actions.className = "row-actions";

    const select = document.createElement("select");
    select.className = "role-select";
    select.setAttribute("aria-label", "Role for " + u.username);
    ["user", "artist", "admin"].forEach((role) => {
      const opt = document.createElement("option");
      opt.value = role;
      opt.textContent = ROLE_LABELS[role];
      if (role === u.role) opt.selected = true;
      select.appendChild(opt);
    });
    if (u.id === me.id) {
      select.disabled = true;
      select.title = "You cannot change your own role";
    } else {
      select.addEventListener("change", () => changeRole(u, select));
    }
    actions.appendChild(select);

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn-secondary";
    edit.textContent = "Edit profile";
    edit.addEventListener("click", () => editProfile(u));
    actions.appendChild(edit);

    // Admins can verify any account, including their own.
    const verify = document.createElement("button");
    verify.type = "button";
    verify.className = "btn-secondary";
    verify.textContent = u.verified ? "Remove verified" : "Give verified";
    verify.addEventListener("click", () => setVerified(u, !u.verified));
    actions.appendChild(verify);

    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "btn-secondary";
    reset.textContent = "New password";
    reset.addEventListener("click", () => resetPassword(u));
    actions.appendChild(reset);

    if (u.id !== me.id && u.role !== "admin") {
      const pause = document.createElement("button");
      pause.type = "button";
      pause.className = "btn-secondary";
      pause.textContent = u.banned ? "Resume" : "Pause";
      pause.addEventListener("click", () => setPaused(u, !u.banned));
      actions.appendChild(pause);
    }

    if (u.role !== "admin" && u.id !== me.id) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-small";
      del.textContent = "Delete";
      del.addEventListener("click", () => deleteUser(u));
      actions.appendChild(del);
    }

    actTd.appendChild(actions);
    tr.append(nameTd, roleTd, dateTd, actTd);
    userRows.appendChild(tr);
  });
}

async function patchUser(u, payload, okText) {
  flash(listMsg, "", "");
  try {
    const res = await fetch("/api/admin/users/" + u.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(listMsg, data.error || "Could not update the account.", "error");
      return false;
    }
    await loadUsers();
    flash(listMsg, okText, "success");
    return true;
  } catch (err) {
    flash(listMsg, "Cannot reach the server.", "error");
    return false;
  }
}

async function changeRole(u, select) {
  const role = select.value;
  const ok = await patchUser(u, { role }, `Role for "${u.username}" is now ${ROLE_LABELS[role]}.`);
  if (!ok) await loadUsers();
}

async function setVerified(u, verified) {
  await patchUser(
    u,
    { verified },
    verified ? `"${u.username}" now has the verified mark.` : `Removed the verified mark from "${u.username}".`
  );
}

async function setPaused(u, paused) {
  await patchUser(
    u,
    { banned: paused },
    paused ? `"${u.username}" is paused and cannot log in.` : `"${u.username}" can log in again.`
  );
}

async function editProfile(u) {
  const values = await NW.dialog({
    title: `Edit profile: ${u.username}`,
    okText: "Save",
    fields: [
      { name: "display_name", label: "Display name", value: u.display_name || u.username, maxlength: 50 },
      { name: "bio", label: "Bio (up to 300 characters)", type: "textarea", value: u.bio || "", maxlength: 300 },
    ],
  });
  if (!values) return;
  await patchUser(
    u,
    { display_name: values.display_name, bio: values.bio },
    `Profile for "${u.username}" updated.`
  );
}

async function resetPassword(u) {
  const values = await NW.dialog({
    title: `New password for ${u.username}`,
    text: "The password needs at least 6 characters.",
    okText: "Set password",
    required: true,
    fields: [{ name: "password", label: "New password", type: "text", placeholder: "At least 6 characters" }],
  });
  if (!values) return;
  if (values.password.length < 6) {
    flash(listMsg, "Password must have at least 6 characters.", "error");
    return;
  }
  await patchUser(u, { password: values.password }, `New password set for "${u.username}".`);
}

async function deleteUser(u) {
  if (!(await NW.confirmDialog(`Delete the account "${u.username}"? This cannot be undone.`, "Delete account"))) return;
  flash(listMsg, "", "");
  try {
    const res = await fetch("/api/admin/users/" + u.id, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(listMsg, data.error || "Could not delete the account.", "error");
      return;
    }
    await loadUsers();
    flash(listMsg, `Deleted "${u.username}".`, "success");
  } catch (err) {
    flash(listMsg, "Cannot reach the server.", "error");
  }
}

async function loadTracks() {
  try {
    const res = await fetch("/api/tracks");
    if (res.status === 401) return (location.href = "/login.html");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(adminTracksMsg, data.error || "Could not load tracks.", "error");
      return;
    }
    renderTracks(data.tracks || []);
  } catch (err) {
    flash(adminTracksMsg, "Cannot reach the server.", "error");
  }
}

function renderTracks(tracks) {
  adminTracks.innerHTML = "";
  adminTracksMsg.hidden = false;
  if (tracks.length === 0) {
    adminTracksMsg.textContent = "No tracks on the site.";
    adminTracksMsg.className = "form-msg";
    return;
  }
  adminTracksMsg.hidden = true;
  tracks
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .forEach((track) => {
      const li = document.createElement("li");
      li.className = "studio-item";
      const cover = document.createElement("div");
      cover.className = "studio-cover";
      cover.style.cssText = coverStyle(track);
      const meta = document.createElement("div");
      meta.className = "studio-meta";
      const title = document.createElement("p");
      title.className = "studio-title";
      title.textContent = track.title;
      const sub = document.createElement("p");
      sub.className = "studio-sub";
      sub.textContent =
        artistText(track) +
        " · " + (track.genre || "Music") +
        " · " + (track.plays || 0) + (track.plays === 1 ? " play" : " plays") +
        " · " + (track.completes || 0) + " finished";
      meta.append(title, sub);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-small";
      del.textContent = "Delete";
      del.addEventListener("click", () => deleteTrack(track));

      const actions = document.createElement("div");
      actions.className = "row-actions track-actions";
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "btn-secondary";
      pick.textContent = "Artists…";
      pick.setAttribute("aria-label", "Choose artists for " + track.title);
      pick.addEventListener("click", () => assignArtists(track));
      actions.append(pick, del);
      li.append(cover, meta, actions);
      adminTracks.appendChild(li);
    });
}

function artistText(track) {
  if (track.artists && track.artists.length) return track.artists.map((a) => a.name).join(", ");
  return track.artistName || track.artist || "";
}

function trackArtistUsernames(track) {
  if (track.artists && track.artists.length) return track.artists.map((a) => a.username);
  return track.artist ? [track.artist] : [];
}

function pickArtists(track) {
  return new Promise((resolve) => {
    const current = trackArtistUsernames(track);
    const accounts = allUsers.filter((u) => u.role === "artist" || u.role === "admin");
    current.forEach((name) => {
      if (!accounts.some((u) => u.username === name)) {
        const known = (track.artists || []).find((a) => a.username === name);
        accounts.push({ username: name, display_name: (known && known.name) || name });
      }
    });

    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const title = document.createElement("h3");
    title.textContent = "Artists for " + track.title;
    const text = document.createElement("p");
    text.className = "modal-text";
    text.textContent = "Tick every artist who should be credited on this track.";
    const list = document.createElement("div");
    list.className = "artist-pick-list";
    const boxes = [];
    accounts.forEach((u) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = u.username;
      box.checked = current.includes(u.username);
      const span = document.createElement("span");
      span.textContent =
        u.display_name && u.display_name !== u.username
          ? u.display_name + " (@" + u.username + ")"
          : u.username;
      label.append(box, span);
      list.appendChild(label);
      boxes.push(box);
    });
    const error = document.createElement("p");
    error.className = "form-msg error";
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn-secondary";
    cancel.textContent = "Cancel";
    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn-primary";
    save.textContent = "Save";
    actions.append(cancel, save);
    modal.append(title, text, list, error, actions);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    (boxes.find((b) => b.checked) || boxes[0] || save).focus();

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
    save.addEventListener("click", () => {
      const chosen = boxes.filter((b) => b.checked).map((b) => b.value);
      if (chosen.length === 0) {
        error.textContent = "Choose at least one artist.";
        return;
      }
      close(chosen);
    });
  });
}

async function assignArtists(track) {
  const chosen = await pickArtists(track);
  if (!chosen) return;
  flash(adminTracksMsg, "", "");
  try {
    const res = await fetch("/api/tracks/" + track.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artists: chosen }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(adminTracksMsg, data.error || "Could not save the artists.", "error");
      await loadTracks();
      return;
    }
    const names =
      data.track && data.track.artists
        ? data.track.artists.map((a) => a.name).join(", ")
        : chosen.join(", ");
    await loadTracks();
    flash(adminTracksMsg, `"${track.title}" is now by ${names}.`, "success");
  } catch (err) {
    flash(adminTracksMsg, "Cannot reach the server.", "error");
    await loadTracks();
  }
}

async function deleteTrack(track) {
  if (!confirm(`Delete "${track.title}" by ${artistText(track)}? It is removed for everyone.`)) return;
  flash(adminTracksMsg, "", "");
  try {
    const res = await fetch("/api/tracks/" + track.id, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(adminTracksMsg, data.error || "Could not delete the track.", "error");
      return;
    }
    await loadTracks();
    flash(adminTracksMsg, `Deleted "${track.title}".`, "success");
  } catch (err) {
    flash(adminTracksMsg, "Cannot reach the server.", "error");
  }
}

// ---- Create account password (gate for the login page button) ----

function renderGate(data) {
  const set = !!(data && data.createAccountPasswordSet);
  const source = data && data.source;
  if (gateStatus) {
    if (!set) {
      gateStatus.textContent = "Status: off. The Create an account button says account creation is turned off.";
    } else if (source === "env") {
      gateStatus.textContent = "Status: on, set by the SIGNUP_PASSWORD server setting.";
    } else {
      gateStatus.textContent = "Status: on. The Create an account button asks for this password.";
    }
  }
  if (gateRemoveBtn) gateRemoveBtn.hidden = source !== "admin";
}

async function loadGate() {
  try {
    const res = await fetch("/api/admin/settings");
    if (!res.ok) return;
    renderGate(await res.json());
  } catch (err) {}
}

gateSaveBtn.addEventListener("click", async () => {
  const value = gatePassword.value;
  if (value.length < 6) {
    flash(gateMsg, "The password needs at least 6 characters.", "error");
    return;
  }
  gateSaveBtn.disabled = true;
  try {
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ createAccountPassword: value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(gateMsg, data.error || "Could not save the password.", "error");
      return;
    }
    gatePassword.value = "";
    renderGate(data);
    flash(gateMsg, "Create-account password saved.", "success");
  } catch (err) {
    flash(gateMsg, "Cannot reach the server.", "error");
  } finally {
    gateSaveBtn.disabled = false;
  }
});

gateRemoveBtn.addEventListener("click", async () => {
  gateRemoveBtn.disabled = true;
  try {
    const res = await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ removeCreateAccountPassword: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(gateMsg, data.error || "Could not turn it off.", "error");
      return;
    }
    renderGate(data);
    flash(gateMsg, "Create-account password turned off.", "success");
  } catch (err) {
    flash(gateMsg, "Cannot reach the server.", "error");
  } finally {
    gateRemoveBtn.disabled = false;
  }
});

createForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(createMsg, "", "");
  const username = newUsername.value.trim();
  const password = newPassword.value;
  createBtn.disabled = true;
  createBtn.textContent = "Creating…";
  try {
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, role: newRole.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(createMsg, data.error || "Could not create the account.", "error");
      return;
    }
    createForm.reset();
    flash(createMsg, `Account "${data.user.username}" created as ${ROLE_LABELS[data.user.role] || "User"}.`, "success");
    await loadUsers();
  } catch (err) {
    flash(createMsg, "Cannot reach the server.", "error");
  } finally {
    createBtn.disabled = false;
    createBtn.textContent = "Create account";
  }
});

init();
