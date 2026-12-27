const $ = (id) => document.getElementById(id);

function artistText(track) {
  if (track.artists && track.artists.length) return track.artists.map((a) => a.name).join(", ");
  return track.artistName || track.artist || "";
}
const createForm = $("createForm");
const newName = $("newName");
const createBtn = $("createBtn");
const createMsg = $("createMsg");
const playlistsEl = $("playlists");

let allTracks = [];
let playlists = [];

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function flash(el, text, kind) {
  el.textContent = text;
  el.className = "form-msg" + (kind ? " " + kind : "");
}

function coverStyle(track) {
  if (track.coverUrl) return `background:center/cover no-repeat url('${track.coverUrl}')`;
  return `background:${track.cover}`;
}

async function loadAll() {
  try {
    const [tracksRes, plRes] = await Promise.all([fetch("/api/tracks"), fetch("/api/playlists")]);
    if (tracksRes.status === 401 || plRes.status === 401) {
      location.href = "/login.html";
      return;
    }
    const tracksData = await tracksRes.json().catch(() => ({}));
    const plData = await plRes.json().catch(() => ({}));
    if (!tracksRes.ok || !plRes.ok) {
      flash(createMsg, tracksData.error || plData.error || "Could not load playlists.", "error");
      return;
    }
    allTracks = tracksData.tracks || [];
    playlists = plData.playlists || [];
    render();
  } catch (err) {
    flash(createMsg, "Cannot reach the server.", "error");
  }
}

function render() {
  playlistsEl.innerHTML = "";
  if (playlists.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-note";
    p.textContent = "You have no playlists yet. Make one above.";
    playlistsEl.appendChild(p);
    return;
  }
  playlists.forEach((pl) => {
    const panel = document.createElement("section");
    panel.className = "admin-panel";

    const head = document.createElement("div");
    head.className = "playlist-head";
    const left = document.createElement("div");
    left.className = "playlist-left";
    const cover = document.createElement("div");
    cover.className = "playlist-cover";
    cover.setAttribute("aria-hidden", "true");
    cover.style.cssText = pl.tracks.length
      ? coverStyle(pl.tracks[0])
      : "background: linear-gradient(135deg, #3a1f66, #1b1830)";
    const titleWrap = document.createElement("div");
    titleWrap.className = "playlist-title";
    const title = document.createElement("h2");
    title.textContent = pl.name;
    const count = document.createElement("p");
    count.className = "studio-sub";
    count.textContent = pl.tracks.length + (pl.tracks.length === 1 ? " track" : " tracks");
    titleWrap.append(title, count);
    left.append(cover, titleWrap);
    const headActions = document.createElement("div");
    headActions.className = "row-actions";
    const play = document.createElement("a");
    play.className = "btn-primary btn-small-primary";
    play.href = "/index.html?playlist=" + encodeURIComponent(pl.id);
    play.innerHTML = '<span class="icon-play" aria-hidden="true"></span> Play';
    play.addEventListener("click", (e) => {
      if (pl.tracks.length === 0) {
        e.preventDefault();
        flash(msg, "Add a track first.", "error");
      }
    });
    const share = document.createElement("button");
    share.type = "button";
    share.className = "btn-secondary";
    share.textContent = "Share";
    share.title = "Copy a link to this playlist";
    share.addEventListener("click", async () => {
      const url = location.origin + "/index.html?playlist=" + encodeURIComponent(pl.id);
      try {
        await navigator.clipboard.writeText(url);
        flash(msg, "Link copied. Send it to someone with a JCarlos account.", "success");
      } catch (err) {
        flash(msg, "Could not copy the link. Open this link yourself: " + url, "error");
      }
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-small";
    del.textContent = "Delete playlist";
    del.addEventListener("click", () => deletePlaylist(pl));
    headActions.append(play, share, del);
    head.append(left, headActions);

    const msg = document.createElement("p");
    msg.className = "form-msg";
    msg.setAttribute("role", "status");

    const list = document.createElement("ul");
    list.className = "studio-list";
    if (pl.tracks.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-note";
      empty.textContent = "No tracks in this playlist yet.";
      list.appendChild(empty);
    }
    pl.tracks.forEach((track) => {
      const li = document.createElement("li");
      li.className = "studio-item";
      const cover = document.createElement("div");
      cover.className = "studio-cover";
      cover.style.cssText = coverStyle(track);
      const meta = document.createElement("div");
      meta.className = "studio-meta";
      const t = document.createElement("p");
      t.className = "studio-title";
      t.textContent = track.title;
      const s = document.createElement("p");
      s.className = "studio-sub";
      s.textContent = artistText(track) + " · " + (track.genre || "Music");
      meta.append(t, s);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn-secondary";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => updatePlaylist(pl, { removeTrackId: track.id }, msg, "Removed from playlist."));
      li.append(cover, meta, remove);
      list.appendChild(li);
    });

    const addRow = document.createElement("form");
    addRow.className = "playlist-add";
    addRow.noValidate = true;
    const select = document.createElement("select");
    select.className = "role-select";
    select.setAttribute("aria-label", "Choose a track to add");
    const inList = new Set(pl.trackIds || []);
    const options = allTracks.filter((t) => !inList.has(t.id));
    if (options.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = allTracks.length === 0 ? "No tracks on the site yet" : "All tracks are already in this playlist";
      select.appendChild(opt);
      select.disabled = true;
    } else {
      options.forEach((t) => {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = t.title + " — " + artistText(t);
        select.appendChild(opt);
      });
    }
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn-secondary";
    addBtn.textContent = "Add track";
    addBtn.disabled = options.length === 0;
    addBtn.addEventListener("click", () => {
      if (!select.value) return;
      updatePlaylist(pl, { addTrackId: select.value }, msg, "Track added.");
    });
    addRow.append(select, addBtn);

    panel.append(head, msg, list, addRow);
    playlistsEl.appendChild(panel);
  });
}

async function updatePlaylist(pl, payload, msgEl, okText) {
  flash(msgEl, "", "");
  try {
    const res = await fetch("/api/playlists/" + pl.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(msgEl, data.error || "Could not change the playlist.", "error");
      return;
    }
    await loadAll();
    const panels = playlistsEl.querySelectorAll(".admin-panel");
    const idx = playlists.findIndex((p) => p.id === pl.id);
    if (idx >= 0 && panels[idx]) {
      const m = panels[idx].querySelector(".form-msg");
      if (m) flash(m, okText, "success");
    }
  } catch (err) {
    flash(msgEl, "Cannot reach the server.", "error");
  }
}

async function deletePlaylist(pl) {
  if (!(await NW.confirmDialog(`Delete the playlist "${pl.name}"? The tracks stay on the site.`, "Delete playlist"))) return;
  flash(createMsg, "", "");
  try {
    const res = await fetch("/api/playlists/" + pl.id, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(createMsg, data.error || "Could not delete the playlist.", "error");
      return;
    }
    await loadAll();
    flash(createMsg, `Deleted "${pl.name}".`, "success");
  } catch (err) {
    flash(createMsg, "Cannot reach the server.", "error");
  }
}

createForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(createMsg, "", "");
  const name = newName.value.trim();
  createBtn.disabled = true;
  createBtn.textContent = "Creating…";
  try {
    const res = await fetch("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(createMsg, data.error || "Could not create the playlist.", "error");
      return;
    }
    createForm.reset();
    await loadAll();
    flash(createMsg, `Playlist "${data.playlist.name}" created.`, "success");
  } catch (err) {
    flash(createMsg, "Cannot reach the server.", "error");
  } finally {
    createBtn.disabled = false;
    createBtn.textContent = "Create playlist";
  }
});

async function init() {
  const user = await NW.ready;
  if (!user) return;
  const studioNav = $("studioNav");
  const adminNav = $("adminNav");
  if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  await loadAll();
}

init();
