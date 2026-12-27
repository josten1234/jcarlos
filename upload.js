const $ = (id) => document.getElementById(id);
const uploadForm = $("uploadForm");
const trackTitle = $("trackTitle");
const trackGenre = $("trackGenre");
const trackAudio = $("trackAudio");
const trackCover = $("trackCover");
const trackLyrics = $("trackLyrics");
const albumSelect = $("albumSelect");
const newAlbumName = $("newAlbumName");
const uploadBtn = $("uploadBtn");
const uploadMsg = $("uploadMsg");
const myTracks = $("myTracks");
const myTracksMsg = $("myTracksMsg");
const albumForm = $("albumForm");
const albumName = $("albumName");
const albumCreateBtn = $("albumCreateBtn");
const albumMsg = $("albumMsg");
const albumList = $("albumList");

const EXT_AUDIO_TYPES = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  webm: "audio/webm",
  flac: "audio/flac",
};
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_AUDIO = 50 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const COVER_MAX_SIDE = 800;

let me = null;
let myAlbums = [];
let myTracksList = [];

function flash(el, text, kind) {
  el.textContent = text;
  el.className = "form-msg" + (kind ? " " + kind : "");
}

function fileType(file, map) {
  if (file.type && file.type.startsWith("audio/")) return file.type;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  return map[ext] || "";
}

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function coverStyle(track) {
  if (track.coverUrl) return `background:center/cover no-repeat url('${track.coverUrl}')`;
  return `background:${track.cover}`;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

// Shrink covers to at most 800px per side as JPEG so pages load faster and uploads stay small.
function processCover(file) {
  return new Promise((resolve) => {
    if (!IMAGE_TYPES.includes(file.type)) {
      resolve({ error: "Cover must be a PNG, JPEG, WebP or GIF image." });
      return;
    }
    if (file.size > MAX_IMAGE) {
      resolve({ error: "Cover image must be 2 MB or smaller." });
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const scale = Math.min(1, COVER_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#14121d";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        resolve({ base64: dataUrl.slice(dataUrl.indexOf(",") + 1), type: "image/jpeg" });
      } catch (err) {
        readBase64(file).then(
          (b64) => resolve({ base64: b64, type: file.type }),
          () => resolve({ error: "Could not read the cover image." })
        );
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ error: "Could not read the cover image." });
    };
    img.src = url;
  });
}

async function init() {
  const user = await NW.ready;
  if (!user) return;
  if (user.role !== "artist" && user.role !== "admin") {
    location.href = "/index.html";
    return;
  }
  me = user;
  const adminNav = $("adminNav");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  await loadAlbums();
  await loadMyTracks();
}

// ---------- Albums ----------

async function loadAlbums() {
  try {
    const res = await fetch("/api/albums");
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const all = Array.isArray(data.albums) ? data.albums : [];
    myAlbums = all.filter((a) => a.artist === me.username);
    renderAlbums();
    fillAlbumSelect(albumSelect ? albumSelect.value : "");
  } catch (err) {}
}

function fillAlbumSelect(selected) {
  if (!albumSelect) return;
  albumSelect.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "No album";
  albumSelect.appendChild(none);
  myAlbums.forEach((a) => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.name;
    if (a.id === selected) opt.selected = true;
    albumSelect.appendChild(opt);
  });
}

function renderAlbums() {
  if (!albumList) return;
  albumList.innerHTML = "";
  if (myAlbums.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-note";
    li.style.border = "0";
    li.style.background = "transparent";
    li.textContent = "You have no albums yet. Make one above or type a new album name when you upload.";
    albumList.appendChild(li);
    return;
  }
  myAlbums.forEach((album) => {
    const li = document.createElement("li");
    li.className = "studio-item";
    const cover = document.createElement("div");
    cover.className = "studio-cover";
    const first = myTracksList.find((t) => t.albumId === album.id);
    cover.style.cssText = first ? coverStyle(first) : "background: linear-gradient(135deg, #3a1f66, #1b1830)";
    const meta = document.createElement("div");
    meta.className = "studio-meta";
    const name = document.createElement("p");
    name.className = "studio-title";
    name.textContent = album.name;
    const count = document.createElement("p");
    count.className = "studio-sub";
    const n = myTracksList.filter((t) => t.albumId === album.id).length;
    count.textContent = n + (n === 1 ? " track" : " tracks");
    meta.append(name, count);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-small";
    del.textContent = "Delete album";
    del.addEventListener("click", () => deleteAlbum(album));
    li.append(cover, meta, del);
    albumList.appendChild(li);
  });
}

async function deleteAlbum(album) {
  if (!(await NW.confirmDialog(`Delete the album "${album.name}"? Its tracks stay on the site, but they leave the album.`, "Delete album")))
    return;
  flash(albumMsg, "", "");
  try {
    const res = await fetch("/api/albums/" + album.id, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(albumMsg, data.error || "Could not delete the album.", "error");
      return;
    }
    await loadAlbums();
    await loadMyTracks();
    flash(albumMsg, `Deleted the album "${album.name}".`, "success");
  } catch (err) {
    flash(albumMsg, "Cannot reach the server.", "error");
  }
}

if (albumForm) {
  albumForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    flash(albumMsg, "", "");
    const name = albumName.value.trim();
    if (!name) {
      flash(albumMsg, "Enter an album name.", "error");
      return;
    }
    albumCreateBtn.disabled = true;
    albumCreateBtn.textContent = "Creating…";
    try {
      const res = await fetch("/api/albums", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(albumMsg, data.error || "Could not create the album.", "error");
        return;
      }
      albumForm.reset();
      await loadAlbums();
      fillAlbumSelect(data.album.id);
      flash(albumMsg, `Album "${data.album.name}" created and picked in the upload form.`, "success");
    } catch (err) {
      flash(albumMsg, "Cannot reach the server.", "error");
    } finally {
      albumCreateBtn.disabled = false;
      albumCreateBtn.textContent = "Create album";
    }
  });
}

// ---------- My tracks ----------

async function loadMyTracks() {
  flash(myTracksMsg, "", "");
  try {
    const res = await fetch("/api/tracks");
    if (res.status === 401) return (location.href = "/login.html");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(myTracksMsg, data.error || "Could not load your tracks.", "error");
      return;
    }
    myTracksList = (data.tracks || []).filter((t) => t.mine);
    renderMyTracks(myTracksList);
    renderAlbums();
  } catch (err) {
    flash(myTracksMsg, "Cannot reach the server.", "error");
  }
}

function renderMyTracks(tracks) {
  myTracks.innerHTML = "";
  if (tracks.length === 0) {
    myTracksMsg.textContent = "You have not uploaded any tracks yet.";
    myTracksMsg.className = "form-msg";
    myTracksMsg.hidden = false;
    return;
  }
  myTracksMsg.hidden = true;
  tracks.forEach((track) => {
    myTracks.appendChild(buildTrackItem(track));
  });
}

function buildTrackItem(track) {
  const li = document.createElement("li");
  li.className = "studio-item studio-item-edit";
  li.dataset.id = track.id;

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
    (track.albumName ? track.albumName + " · " : "") +
    (track.genre || "Music") +
    " · " +
    (track.plays || 0) + (track.plays === 1 ? " play" : " plays") +
    " · " +
    (track.completes || 0) + " finished" +
    " · uploaded " + new Date(track.createdAt).toLocaleDateString();
  meta.append(title, sub);

  const actions = document.createElement("div");
  actions.className = "row-actions";
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "btn-secondary";
  edit.textContent = "Edit";
  edit.addEventListener("click", () => openEditor(li, track));
  const del = document.createElement("button");
  del.type = "button";
  del.className = "btn-small";
  del.textContent = "Delete";
  del.addEventListener("click", () => deleteTrack(track));
  actions.append(edit, del);

  li.append(cover, meta, actions);
  return li;
}

function openEditor(li, track) {
  li.classList.add("editing");
  li.innerHTML = "";

  const form = document.createElement("form");
  form.className = "edit-form";
  form.noValidate = true;
  const albumOptions = ['<option value="">No album</option>']
    .concat(
      myAlbums.map(
        (a) =>
          `<option value="${escapeHtml(a.id)}"${a.id === (track.albumId || "") ? " selected" : ""}>${escapeHtml(a.name)}</option>`
      )
    )
    .join("");
  form.innerHTML = `
    <div class="upload-row">
      <label class="field">
        <span>Title</span>
        <input name="title" type="text" maxlength="100" value="${escapeHtml(track.title)}" required />
      </label>
      <label class="field">
        <span>Genre</span>
        <input name="genre" type="text" maxlength="40" value="${escapeHtml(track.genre || "")}" />
      </label>
    </div>
    <div class="upload-row">
      <label class="field">
        <span>Album</span>
        <select name="album" class="role-select">${albumOptions}</select>
      </label>
    </div>
    <label class="field">
      <span>Replace cover image (optional)</span>
      <input name="cover" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
    </label>
    <label class="field">
      <span>Lyrics (optional)</span>
      <textarea name="lyrics" maxlength="10000" rows="6" placeholder="Paste the song lyrics here">${escapeHtml(track.lyrics || "")}</textarea>
    </label>
    <p class="form-msg edit-msg" role="status"></p>
    <div class="row-actions edit-actions">
      <button class="btn-primary" type="submit">Save changes</button>
      <button class="btn-secondary" type="button" data-cancel>Cancel</button>
    </div>
  `;
  li.appendChild(form);

  const msg = form.querySelector(".edit-msg");
  form.querySelector("[data-cancel]").addEventListener("click", () => {
    const fresh = buildTrackItem(track);
    li.replaceWith(fresh);
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    flash(msg, "", "");
    const title = form.elements.title.value.trim();
    const genre = form.elements.genre.value.trim();
    if (!title) {
      flash(msg, "Enter a track title.", "error");
      return;
    }
    const payload = { title, genre, albumId: form.elements.album.value, lyrics: form.elements.lyrics.value.trim() };
    const coverFile = form.elements.cover.files[0];
    if (coverFile) {
      const cover = await processCover(coverFile);
      if (cover.error) {
        flash(msg, cover.error, "error");
        return;
      }
      payload.coverBase64 = cover.base64;
      payload.coverType = cover.type;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      const res = await fetch("/api/tracks/" + track.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(msg, data.error || "Could not save the track.", "error");
        btn.disabled = false;
        btn.textContent = "Save changes";
        return;
      }
      const fresh = buildTrackItem(data.track);
      li.replaceWith(fresh);
      renderAlbums();
      flash(myTracksMsg, `"${data.track.title}" updated.`, "success");
    } catch (err) {
      flash(msg, "Cannot reach the server.", "error");
      btn.disabled = false;
      btn.textContent = "Save changes";
    }
  });
}

async function deleteTrack(track) {
  if (!(await NW.confirmDialog(`Delete "${track.title}"? It will be removed from the site for everyone.`, "Delete track"))) return;
  flash(myTracksMsg, "", "");
  try {
    const res = await fetch("/api/tracks/" + track.id, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(myTracksMsg, data.error || "Could not delete the track.", "error");
      return;
    }
    await loadMyTracks();
    flash(myTracksMsg, `Deleted "${track.title}".`, "success");
  } catch (err) {
    flash(myTracksMsg, "Cannot reach the server.", "error");
  }
}

// ---------- Upload (one or many files, optional album / new album) ----------

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(uploadMsg, "", "");
  const files = Array.from(trackAudio.files || []);
  const coverFile = trackCover.files[0];
  if (files.length === 0) {
    flash(uploadMsg, "Choose an audio file.", "error");
    return;
  }
  for (const f of files) {
    if (!fileType(f, EXT_AUDIO_TYPES)) {
      flash(uploadMsg, `"${f.name}" is not a WAV, MP3, M4A, OGG, WebM or FLAC file.`, "error");
      return;
    }
    if (f.size > MAX_AUDIO) {
      flash(uploadMsg, `"${f.name}" is larger than 50 MB.`, "error");
      return;
    }
  }
  const titles = files.map((f, i) => {
    const fromFile = (f.name.replace(/\.[^.]+$/, "") || "Track " + (i + 1)).slice(0, 100);
    if (files.length === 1) {
      const typed = trackTitle.value.trim();
      return (typed || fromFile).slice(0, 100);
    }
    return fromFile;
  });
  if (newAlbumName.value.trim().length > 60) {
    flash(uploadMsg, "Album name must be 60 characters or fewer.", "error");
    return;
  }
  let cover = null;
  if (coverFile) {
    cover = await processCover(coverFile);
    if (cover.error) {
      flash(uploadMsg, cover.error, "error");
      return;
    }
  }

  uploadBtn.disabled = true;
  uploadBtn.textContent = files.length > 1 ? "Uploading…" : "Uploading…";
  try {
    // An album name typed in makes a new album and uses it for these tracks.
    let albumId = albumSelect.value || "";
    let albumLabel = albumId ? (myAlbums.find((a) => a.id === albumId) || {}).name || "" : "";
    const newName = newAlbumName.value.trim();
    if (newName) {
      const res = await fetch("/api/albums", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(uploadMsg, data.error || "Could not create the album.", "error");
        return;
      }
      albumId = data.album.id;
      albumLabel = data.album.name;
      myAlbums.push(data.album);
      newAlbumName.value = "";
      renderAlbums();
      fillAlbumSelect(albumId);
    }

    const created = [];
    const failed = [];
    for (let i = 0; i < files.length; i++) {
      uploadBtn.textContent = `Uploading ${i + 1} of ${files.length}…`;
      flash(
        uploadMsg,
        files.length > 1 ? `Uploading ${i + 1} of ${files.length}: "${titles[i]}"…` : `Uploading "${titles[i]}"…`,
        ""
      );
      try {
        const payload = {
          title: titles[i],
          genre: trackGenre.value.trim(),
          audioBase64: await readBase64(files[i]),
          audioType: fileType(files[i], EXT_AUDIO_TYPES),
        };
        if (files.length === 1 && trackLyrics) payload.lyrics = trackLyrics.value.trim();
        if (albumId) payload.albumId = albumId;
        if (cover) {
          payload.coverBase64 = cover.base64;
          payload.coverType = cover.type;
        }
        const res = await fetch("/api/tracks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failed.push(`"${titles[i]}": ${data.error || "upload failed"}`);
        } else {
          created.push(data.track);
        }
      } catch (err) {
        failed.push(`"${titles[i]}": cannot reach the server`);
      }
    }
    uploadForm.reset();
    await loadAlbums();
    await loadMyTracks();
    if (created.length && !failed.length) {
      flash(
        uploadMsg,
        created.length === 1
          ? `"${created[0].title}" is now on the site${albumLabel ? " in " + albumLabel : ""}.`
          : `${created.length} tracks are now on the site${albumLabel ? " in " + albumLabel : ""}.`,
        "success"
      );
    } else if (created.length) {
      flash(uploadMsg, `${created.length} uploaded, ${failed.length} failed: ` + failed.join("; "), "error");
    } else {
      flash(uploadMsg, "Upload failed: " + failed.join("; "), "error");
    }
  } catch (err) {
    flash(uploadMsg, err && err.message ? err.message : "Cannot reach the server.", "error");
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Upload tracks";
  }
});

init();
