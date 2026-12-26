const $ = (id) => document.getElementById(id);
const uploadForm = $("uploadForm");
const trackTitle = $("trackTitle");
const trackGenre = $("trackGenre");
const trackAudio = $("trackAudio");
const trackCover = $("trackCover");
const uploadBtn = $("uploadBtn");
const uploadMsg = $("uploadMsg");
const myTracks = $("myTracks");
const myTracksMsg = $("myTracksMsg");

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
  const adminNav = $("adminNav");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  await loadMyTracks();
}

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
    renderMyTracks((data.tracks || []).filter((t) => t.mine));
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
    <label class="field">
      <span>Replace cover image (optional)</span>
      <input name="cover" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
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
    const payload = { title, genre };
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

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  flash(uploadMsg, "", "");
  const title = trackTitle.value.trim();
  const audioFile = trackAudio.files[0];
  const coverFile = trackCover.files[0];
  if (!title) {
    flash(uploadMsg, "Enter a track title.", "error");
    return;
  }
  if (!audioFile) {
    flash(uploadMsg, "Choose an audio file.", "error");
    return;
  }
  const audioType = fileType(audioFile, EXT_AUDIO_TYPES);
  if (!audioType) {
    flash(uploadMsg, "Audio must be a WAV, MP3, M4A, OGG, WebM or FLAC file.", "error");
    return;
  }
  if (audioFile.size > MAX_AUDIO) {
    flash(uploadMsg, "Audio file must be 50 MB or smaller.", "error");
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
  uploadBtn.textContent = "Uploading…";
  try {
    const payload = {
      title,
      genre: trackGenre.value.trim(),
      audioBase64: await readBase64(audioFile),
      audioType,
    };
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
      flash(uploadMsg, data.error || "Could not upload the track.", "error");
      return;
    }
    uploadForm.reset();
    flash(uploadMsg, `"${data.track.title}" is now on the site.`, "success");
    await loadMyTracks();
  } catch (err) {
    flash(uploadMsg, err && err.message ? err.message : "Cannot reach the server.", "error");
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Upload track";
  }
});

init();
