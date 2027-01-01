let tracks = [];
let currentId = null;
let queue = []; // ordered track ids for prev/next
let manualQueue = []; // track ids added by "Play next" / "Add to queue"
let shuffleOn = false;
let likedOnly = false;
let seeking = false;
let rows = [];
let playStatTrackId = null; // counts one play when a track first starts playing

const $ = (id) => document.getElementById(id);
const audio = $("audio");
const trackList = $("trackList");
const trackListMsg = $("trackListMsg");
const trackCount = $("trackCount");
const playAllBtn = $("playAll");
const playBtn = $("playBtn");
const prevBtn = $("prevBtn");
const nextBtn = $("nextBtn");
const copyLinkBtn = $("copyLinkBtn");
const muteBtn = $("muteBtn");
const progress = $("progress");
const volume = $("volume");
const curTime = $("curTime");
const durTime = $("durTime");
const playerCover = $("playerCover");
const playerTitle = $("playerTitle");
const playerArtist = $("playerArtist");
const searchInput = $("searchInput");
const sortSelect = $("sortSelect");
const likedBtn = $("likedBtn");
const shuffleBtn = $("shuffleBtn");
const recentSection = $("recent");
const recentRow = $("recentRow");
const recentPlayedSection = $("recentPlayed");
const recentPlayedRow = $("recentPlayedRow");
const playlistBanner = $("playlistBanner");
const lyricsBtn = $("lyricsBtn");
const playerNext = $("playerNext");
const queueListBtn = $("queueListBtn");
const queuePop = $("queuePop");
const queueList = $("queueList");
const lyricsPop = $("lyricsPop");
const lyricsPopCover = $("lyricsPopCover");
const lyricsPopTitle = $("lyricsPopTitle");
const lyricsPopArtist = $("lyricsPopArtist");
const lyricsPopBody = $("lyricsPopBody");
const lyricsPopNote = $("lyricsPopNote");
const lyricsPopText = $("lyricsPopText");
const lyricsPopClose = $("lyricsPopClose");
const lyricsCache = new Map(); // track id -> track data with lyrics

const playIcon = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
const pauseIcon = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
const heartIcon = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M12 20.3 4.5 13a4.7 4.7 0 0 1 0-6.7 4.7 4.7 0 0 1 6.7 0l.8.8.8-.8a4.7 4.7 0 0 1 6.7 6.7z"/></svg>';

function sitePrefs() {
  try {
    const p = JSON.parse(localStorage.getItem("jcarlos_prefs") || "{}");
    return { rememberTrack: p.rememberTrack !== false, autoplayNext: p.autoplayNext !== false };
  } catch (err) {
    return { rememberTrack: true, autoplayNext: true };
  }
}

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ":" + String(s).padStart(2, "0");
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

function trackById(id) {
  return tracks.find((t) => t.id === id);
}

function visibleTracks() {
  let list = tracks.slice();
  if (likedOnly) list = list.filter((t) => t.liked);
  const q = searchInput.value.trim().toLowerCase();
  if (q) {
    list = list.filter((t) =>
      [t.title, t.artistName, t.artist, t.genre]
        .concat((t.artists || []).map((a) => a.name))
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }
  const sort = sortSelect.value;
  if (sort === "new") list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  else if (sort === "old") list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  else if (sort === "az") list.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === "za") list.sort((a, b) => b.title.localeCompare(a.title));
  else if (sort === "plays") list.sort((a, b) => (b.plays || 0) - (a.plays || 0));
  return list;
}

function shuffled(ids) {
  const copy = ids.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

let toastTimer = null;
function showToast(text) {
  let el = $("jcToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "jcToast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function closeRowMenus() {
  document.querySelectorAll(".row-menu").forEach((m) => (m.hidden = true));
  document.querySelectorAll(".queue-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
}

function playNext(id) {
  const track = trackById(id);
  if (!track) return;
  if (id === currentId) {
    showToast("This track is playing now.");
    return;
  }
  manualQueue = manualQueue.filter((x) => x !== id);
  manualQueue.unshift(id);
  if (currentId === null) {
    loadTrack(id, false, false);
  } else {
    queue = buildQueue();
    updateNextUp();
  }
  showToast("Play next: " + track.title);
}

function addToQueue(id) {
  const track = trackById(id);
  if (!track) return;
  if (id === currentId) {
    showToast("This track is playing now.");
    return;
  }
  manualQueue = manualQueue.filter((x) => x !== id);
  manualQueue.push(id);
  if (currentId === null) {
    loadTrack(id, false, false);
  } else {
    queue = buildQueue();
    updateNextUp();
  }
  showToast("Added to queue: " + track.title);
}

function buildQueue() {
  let ids = visibleTracks().map((t) => t.id);
  if (shuffleOn) {
    const rest = shuffled(ids.filter((id) => id !== currentId));
    ids = currentId && ids.includes(currentId) ? [currentId].concat(rest) : rest;
  }
  const manual = manualQueue.filter((id) => id !== currentId && trackById(id));
  if (manual.length) {
    ids = ids.filter((id) => !manual.includes(id));
    if (currentId && ids.includes(currentId)) {
      ids.splice(ids.indexOf(currentId) + 1, 0, ...manual);
    } else {
      ids = manual.concat(ids);
    }
  }
  return ids;
}

function nextUpTrack() {
  if (!currentId) return null;
  if (queue.length === 0) queue = buildQueue();
  if (queue.length === 0) return null;
  let idx = queue.indexOf(currentId);
  if (idx === -1) idx = -1;
  const nextId = queue[(idx + 1) % queue.length];
  if (nextId === currentId) return null;
  return trackById(nextId) || null;
}

function updateNextUp() {
  if (playerNext) {
    const next = nextUpTrack();
    if (!currentId) {
      playerNext.textContent = "";
    } else if (next) {
      playerNext.textContent = "Next: " + next.title;
    } else {
      playerNext.textContent = "Nothing up next";
    }
  }
  if (queuePop && !queuePop.hidden) renderQueuePop();
}

function queueOrder() {
  if (!currentId) return [];
  if (queue.length === 0) queue = buildQueue();
  const seen = new Set();
  const ordered = [];
  const start = queue.indexOf(currentId);
  const ids = start === -1 ? queue : queue.slice(start).concat(queue.slice(0, start));
  ids.forEach((id) => {
    const track = trackById(id);
    if (!track || seen.has(id)) return;
    seen.add(id);
    ordered.push(track);
  });
  return ordered;
}

const gripIcon = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M9 5h2v2H9zm4 0h2v2h-2zM9 9h2v2H9zm4 0h2v2h-2zm-4 4h2v2H9zm4 0h2v2h-2zm-4 4h2v2H9zm4 0h2v2h-2z"/></svg>';
const playSmallIcon = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
const closeSmallIcon = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z"/></svg>';

function applyQueueOrder(upcomingIds) {
  // Make the shown order the queue order, so drag and remove keep working.
  manualQueue = upcomingIds.slice();
  queue = (currentId ? [currentId] : []).concat(upcomingIds);
  updateNextUp();
}

function playFromQueue(id) {
  manualQueue = manualQueue.filter((x) => x !== id);
  closeQueuePop();
  if (id === currentId) {
    if (audio.paused) audio.play().catch(() => {});
  } else {
    loadTrack(id, true);
  }
}

function removeFromQueue(id) {
  if (!currentId || id === currentId) return;
  const upcoming = queueOrder()
    .map((t) => t.id)
    .filter((x) => x !== currentId && x !== id);
  applyQueueOrder(upcoming);
}

let queueDragEnd = 0; // time when the last queue drag ended

function enableQueueDrag(handle, item) {
  const startDrag = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    let moved = false;
    const rowsNow = () => Array.from(queueList.querySelectorAll(".queue-item"));
    const onMove = (ev) => {
      if (!moved && Math.abs(ev.clientY - startY) < 4) return;
      if (!moved) {
        moved = true;
        item.classList.add("dragging");
      }
      // Scroll the list when the pointer is near its top or bottom edge.
      const box = queueList.getBoundingClientRect();
      if (ev.clientY < box.top + 24) queueList.scrollTop -= 8;
      else if (ev.clientY > box.bottom - 24) queueList.scrollTop += 8;
      // Find the first other row whose middle is below the pointer.
      let ref = null;
      for (const el of rowsNow()) {
        if (el === item) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) {
          ref = el;
          break;
        }
      }
      if (ref && ref.classList.contains("active")) {
        if (item.previousElementSibling !== ref) queueList.insertBefore(item, ref.nextSibling);
      } else if (ref) {
        if (item.nextElementSibling !== ref) queueList.insertBefore(item, ref);
      } else if (item.nextElementSibling !== null) {
        queueList.appendChild(item);
      }
    };
    const onUp = () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      item.classList.remove("dragging");
      if (!moved) return;
      queueDragEnd = Date.now();
      item._justDragged = true;
      setTimeout(() => {
        item._justDragged = false;
      }, 0);
      const ids = rowsNow().map((el) => el.dataset.id);
      applyQueueOrder(ids.filter((x) => x !== currentId));
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  };
  handle.addEventListener("pointerdown", startDrag);
  handle.addEventListener("click", (e) => e.stopPropagation());
  // With a mouse, the whole row works as a grip too. Touch uses the handle.
  item.addEventListener("pointerdown", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    if (e.target.closest("button")) return;
    startDrag(e);
  });
}

function renderQueuePop() {
  if (!queueList) return;
  queueList.innerHTML = "";
  const list = queueOrder();
  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "queue-empty";
    empty.textContent = "The queue is empty. Play a track to start a queue.";
    queueList.appendChild(empty);
    return;
  }
  list.forEach((track) => {
    const isCurrent = track.id === currentId;
    const item = document.createElement("div");
    item.className = "queue-item" + (isCurrent ? " active" : "");
    item.dataset.id = track.id;
    item.setAttribute("role", "button");
    item.setAttribute("tabindex", "0");
    item.title = isCurrent ? "Now playing: " + track.title : "Play " + track.title;
    item.innerHTML = `
      ${
        isCurrent
          ? '<span class="queue-drag-spacer" aria-hidden="true"></span>'
          : `<span class="queue-drag" title="Drag to move">${gripIcon}</span>`
      }
      <span class="queue-item-cover" style="${coverStyle(track)}"></span>
      <span class="queue-item-main">
        <span class="queue-item-title">${escapeHtml(track.title)}</span>
        <span class="queue-item-artist">${escapeHtml(artistNames(track))}</span>
      </span>
      ${
        isCurrent
          ? '<span class="queue-item-tag">Now playing</span>'
          : `<button class="queue-play" type="button" tabindex="-1" aria-label="Play ${escapeHtml(track.title)}" title="Play">${playSmallIcon}</button>
             <button class="queue-remove" type="button" tabindex="-1" aria-label="Remove ${escapeHtml(track.title)} from queue" title="Remove">${closeSmallIcon}</button>`
      }
    `;
    item.addEventListener("click", () => {
      if (item._justDragged) return;
      playFromQueue(track.id);
    });
    item.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        playFromQueue(track.id);
      }
    });
    const removeBtn = item.querySelector(".queue-remove");
    if (removeBtn) {
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeFromQueue(track.id);
      });
    }
    const handle = item.querySelector(".queue-drag");
    if (handle) enableQueueDrag(handle, item);
    queueList.appendChild(item);
  });
}

function closeQueuePop() {
  if (!queuePop) return;
  queuePop.hidden = true;
  if (queueListBtn) queueListBtn.setAttribute("aria-expanded", "false");
}

function showLyricsNote(text) {
  lyricsPopText.hidden = true;
  lyricsPopNote.hidden = false;
  lyricsPopNote.textContent = text;
}

function renderLyricsPop(track) {
  lyricsPopCover.style.cssText = coverStyle(track);
  lyricsPopTitle.textContent = track.title;
  lyricsPopArtist.textContent = artistNames(track);
  const lyrics = (track.lyrics || "").trim();
  if (lyrics) {
    lyricsPopText.textContent = lyrics;
    lyricsPopText.hidden = false;
    lyricsPopNote.hidden = true;
    lyricsPopBody.scrollTop = 0;
  } else {
    showLyricsNote("No lyrics added for this track yet.");
  }
}

async function openLyricsPop(id) {
  if (!lyricsPop || !id) return;
  const track = trackById(id);
  if (!track) return;
  closeQueuePop();
  lyricsPop.hidden = false;
  if (lyricsBtn) {
    lyricsBtn.setAttribute("aria-expanded", "true");
    if (currentId === id) lyricsBtn.title = "Lyrics";
  }
  lyricsPopCover.style.cssText = coverStyle(track);
  lyricsPopTitle.textContent = track.title;
  lyricsPopArtist.textContent = artistNames(track);
  if (lyricsCache.has(id)) {
    renderLyricsPop(Object.assign({}, track, lyricsCache.get(id)));
    return;
  }
  showLyricsNote("Loading lyrics…");
  try {
    const res = await fetch("/api/tracks/" + encodeURIComponent(id));
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.track) {
      if (lyricsPop.hidden) return;
      showLyricsNote(data.error || "Could not load the lyrics.");
      return;
    }
    lyricsCache.set(id, { lyrics: data.track.lyrics || "" });
    if (lyricsPop.hidden || currentLyricsId !== id) return;
    renderLyricsPop(Object.assign({}, track, data.track));
  } catch (err) {
    if (lyricsPop.hidden) return;
    showLyricsNote("Cannot reach the server.");
  }
}

let currentLyricsId = null;

function closeLyricsPop() {
  if (!lyricsPop) return;
  lyricsPop.hidden = true;
  currentLyricsId = null;
  if (lyricsBtn) lyricsBtn.setAttribute("aria-expanded", "false");
}

function toggleLyricsPop(id) {
  if (!lyricsPop || !id) return;
  if (!lyricsPop.hidden && currentLyricsId === id) {
    closeLyricsPop();
    return;
  }
  currentLyricsId = id;
  openLyricsPop(id);
}

function toggleQueuePop() {
  if (!queuePop) return;
  if (queuePop.hidden) {
    closeLyricsPop();
    if (currentId && queue.length === 0) queue = buildQueue();
    renderQueuePop();
    queuePop.hidden = false;
    if (queueListBtn) queueListBtn.setAttribute("aria-expanded", "true");
  } else {
    closeQueuePop();
  }
}

function updateCounts() {
  if (trackCount) {
    trackCount.textContent = tracks.length === 1 ? "New playlist · 1 track" : `New playlist · ${tracks.length} tracks`;
  }
}

function renderRecentPlayed(list) {
  if (!recentPlayedSection || !recentPlayedRow) return;
  recentPlayedRow.innerHTML = "";
  if (!list || list.length === 0) {
    recentPlayedSection.hidden = true;
    return;
  }
  recentPlayedSection.hidden = false;
  list.forEach((track) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "recent-card";
    card.setAttribute("aria-label", "Play " + track.title);
    card.innerHTML = `
      <span class="recent-cover" style="${coverStyle(track)}"></span>
      <span class="recent-title">${escapeHtml(track.title)}</span>
      <span class="recent-artist">${escapeHtml(artistNames(track))}${track.verified ? NW.verifiedBadgeHtml() : ""}</span>
    `;
    card.addEventListener("click", () => loadTrack(track.id));
    recentPlayedRow.appendChild(card);
  });
}

async function loadRecentPlayed() {
  if (!recentPlayedSection) return;
  try {
    const res = await fetch("/api/recent");
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    renderRecentPlayed(data.tracks || []);
  } catch (err) {}
}

async function recordRecent(id) {
  try {
    await fetch("/api/recent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackId: id }),
    });
  } catch (err) {}
  loadRecentPlayed();
}

function buildRecent() {
  const recent = tracks
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 4);
  recentRow.innerHTML = "";
  if (recent.length === 0) {
    recentSection.hidden = true;
    return;
  }
  recentSection.hidden = false;
  recent.forEach((track) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "recent-card";
    card.setAttribute("aria-label", "Play " + track.title);
    card.innerHTML = `
      <span class="recent-cover" style="${coverStyle(track)}"></span>
      <span class="recent-title">${escapeHtml(track.title)}</span>
      <span class="recent-artist">${escapeHtml(artistNames(track))}${track.verified ? NW.verifiedBadgeHtml() : ""}</span>
    `;
    card.addEventListener("click", () => loadTrack(track.id));
    recentRow.appendChild(card);
  });
}

function buildList() {
  rows = [];
  trackList.innerHTML = "";
  trackListMsg.hidden = true;
  updateCounts();
  buildRecent();
  updateNextUp();
  const list = visibleTracks();
  if (tracks.length === 0) {
    trackListMsg.textContent = "No tracks yet.";
    trackListMsg.hidden = false;
    return;
  }
  if (list.length === 0) {
    trackListMsg.textContent = "No tracks match your search or filter.";
    trackListMsg.hidden = false;
    return;
  }
  list.forEach((track, i) => {
    const li = document.createElement("li");
    li.className = "track";
    li.dataset.id = track.id;
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-label", "Play " + track.title);
    if (track.id === currentId) li.classList.add("active");
    const tag = track.coverUrl ? "" : String(i + 1).padStart(2, "0");
    const artistLinks = trackArtists(track)
      .map(
        (a) =>
          `<a class="artist-link" href="/artist.html?name=${encodeURIComponent(a.username)}">${escapeHtml(a.name)}</a>${a.verified ? NW.verifiedBadgeHtml() : ""}`
      )
      .join(", ");
    li.innerHTML = `
      <div class="track-cover" style="${coverStyle(track)}">${tag}</div>
      <div class="track-main">
        <p class="track-title">${escapeHtml(track.title)}</p>
        <p class="track-meta">
          ${artistLinks}
          · ${escapeHtml(track.genre || "Music")}
          · ${track.plays || 0} play${track.plays === 1 ? "" : "s"}
          · ♥ ${track.likes || 0}
        </p>
      </div>
      <span class="track-bars" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="track-dur">0:00</span>
      <button class="like-btn${track.liked ? " liked" : ""}" type="button" aria-label="${track.liked ? "Unlike" : "Like"} ${escapeHtml(track.title)}" title="${track.liked ? "Unlike" : "Like"}">${heartIcon}</button>
      <button class="queue-btn icon-btn" type="button" aria-label="More options for ${escapeHtml(track.title)}" title="More" aria-haspopup="menu" aria-expanded="false">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>
      </button>
      <div class="row-menu" role="menu" hidden>
        <button type="button" role="menuitem" data-act="next">Play next</button>
        <button type="button" role="menuitem" data-act="queue">Add to queue</button>
        <button type="button" role="menuitem" data-act="lyrics">Lyrics</button>
      </div>
      <button class="track-play" type="button" aria-label="Play ${escapeHtml(track.title)}">${playIcon}</button>
    `;
    li.addEventListener("click", (e) => {
      if (e.target.closest(".artist-link") || e.target.closest(".like-btn") || e.target.closest(".queue-btn") || e.target.closest(".row-menu")) return;
      toggleTrack(track.id);
    });
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (e.target.closest(".artist-link") || e.target.closest(".like-btn") || e.target.closest(".queue-btn") || e.target.closest(".row-menu")) return;
        e.preventDefault();
        toggleTrack(track.id);
      }
    });
    const queueBtn = li.querySelector(".queue-btn");
    const rowMenu = li.querySelector(".row-menu");
    queueBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = rowMenu.hidden;
      closeRowMenus();
      rowMenu.hidden = !willOpen;
      queueBtn.setAttribute("aria-expanded", String(willOpen));
    });
    rowMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const act = e.target.closest("[data-act]");
      if (!act) return;
      closeRowMenus();
      if (act.dataset.act === "next") playNext(track.id);
      else if (act.dataset.act === "queue") addToQueue(track.id);
      else if (act.dataset.act === "lyrics") {
        currentLyricsId = track.id;
        openLyricsPop(track.id);
      }
    });
    li.querySelector(".artist-link").addEventListener("click", (e) => e.stopPropagation());
    li.querySelector(".like-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleLike(track);
    });
    const durEl = li.querySelector(".track-dur");
    if (track.duration > 0) {
      durEl.textContent = fmt(track.duration);
    } else {
      const probe = new Audio("/media/" + track.id);
      probe.preload = "metadata";
      probe.addEventListener("loadedmetadata", () => {
        durEl.textContent = fmt(probe.duration);
      });
    }
    trackList.appendChild(li);
    rows.push(li);
  });
  syncState();
}

function trackArtists(track) {
  if (track.artists && track.artists.length) return track.artists;
  return [{ username: track.artist || "", name: track.artistName || track.artist || "" }];
}

function artistNames(track) {
  return trackArtists(track).map((a) => a.name).join(", ");
}

async function toggleLike(track) {
  try {
    const res = await fetch("/api/likes/" + track.id, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return;
    track.liked = data.liked;
    if (likedOnly) {
      buildList();
      return;
    }
    const row = rows.find((r) => r.dataset.id === track.id);
    if (row) {
      const btn = row.querySelector(".like-btn");
      btn.classList.toggle("liked", track.liked);
      btn.setAttribute("aria-label", (track.liked ? "Unlike " : "Like ") + track.title);
      btn.title = track.liked ? "Unlike" : "Like";
    }
  } catch (err) {}
}

function sendStat(id, event) {
  try {
    fetch("/api/tracks/" + id + "/stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
      keepalive: true,
    }).catch(() => {});
  } catch (err) {}
}

function updateRowStates() {
  const playing = !audio.paused;
  rows.forEach((row) => {
    const active = row.dataset.id === currentId;
    row.classList.toggle("active", active);
    row.classList.toggle("playing", active && playing);
    row.querySelector(".track-play").innerHTML = active && playing ? pauseIcon : playIcon;
  });
}

function loadTrack(id, keepQueue, autoplay) {
  const track = trackById(id);
  if (!track) return;
  if (!keepQueue) queue = buildQueue();
  if (!lyricsPop.hidden) closeLyricsPop();
  currentId = id;
  playStatTrackId = id;
  try { localStorage.setItem("jcarlos_last_track", id); } catch (err) {}
  audio.src = "/media/" + id;
  playerTitle.textContent = track.title;
  playerArtist.innerHTML =
    escapeHtml(artistNames(track)) +
    (track.verified ? NW.verifiedBadgeHtml() : "") +
    escapeHtml(" · " + (track.genre || "Music"));
  updateMediaSession(track);
  playerCover.style.cssText = coverStyle(track);
  playerCover.textContent = "";
  curTime.textContent = "0:00";
  durTime.textContent = "0:00";
  progress.value = 0;
  updateRowStates();
  updateNextUp();
  const url = new URL(location.href);
  url.searchParams.delete("playlist");
  url.searchParams.set("track", id);
  history.replaceState(null, "", url);
  if (autoplay === false) {
    // Load the track ready in the player, but wait for the user to press play.
    syncState();
  } else {
    audio.play().catch(() => {});
  }
}

function toggleTrack(id) {
  if (currentId === id) {
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  } else {
    loadTrack(id);
  }
}

function step(dir) {
  if (queue.length === 0) queue = buildQueue();
  if (queue.length === 0) return;
  let idx = queue.indexOf(currentId);
  if (idx === -1) idx = dir > 0 ? -1 : 0;
  const nextId = queue[(idx + dir + queue.length) % queue.length];
  if (dir > 0) manualQueue = manualQueue.filter((x) => x !== nextId);
  loadTrack(nextId, true);
}

function syncState() {
  const playing = !audio.paused;
  playBtn.classList.toggle("playing", playing);
  playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    } catch (err) {}
  }
  updateRowStates();
}

// ---- Lock screen and Control Center controls (iPhone, Android, Mac) ----

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const handlers = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    previoustrack: () => step(-1),
    nexttrack: () => step(1),
    seekto: (d) => {
      if (d && typeof d.seekTime === "number" && isFinite(d.seekTime)) audio.currentTime = d.seekTime;
    },
  };
  Object.keys(handlers).forEach((key) => {
    try {
      ms.setActionHandler(key, handlers[key]);
    } catch (err) {}
  });
}

function updateMediaSession(track) {
  if (!("mediaSession" in navigator)) return;
  try {
    const artwork = track.coverUrl
      ? [{ src: track.coverUrl, sizes: "512x512" }]
      : [{ src: "/icon-512.png", sizes: "512x512" }];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: artistNames(track),
      album: "JCarlos",
      artwork: artwork,
    });
  } catch (err) {}
}

function updateMediaPosition() {
  if (!("mediaSession" in navigator)) return;
  if (!navigator.mediaSession.setPositionState) return;
  if (!audio.duration || !isFinite(audio.duration)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.min(audio.currentTime, audio.duration),
    });
  } catch (err) {}
}

audio.addEventListener("play", () => {
  syncState();
  if (playStatTrackId && playStatTrackId === currentId) {
    playStatTrackId = null;
    sendStat(currentId, "play");
    recordRecent(currentId);
  }
});
audio.addEventListener("pause", syncState);
audio.addEventListener("ended", () => {
  if (currentId) sendStat(currentId, "complete");
  if (repeatMode === "one") {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } else if (repeatMode === "all" || sitePrefs().autoplayNext) {
    step(1);
  } else {
    syncState();
  }
});
audio.addEventListener("loadedmetadata", () => {
  durTime.textContent = fmt(audio.duration);
});
audio.addEventListener("timeupdate", () => {
  if (seeking) return;
  curTime.textContent = fmt(audio.currentTime);
  if (audio.duration) progress.value = (audio.currentTime / audio.duration) * 100;
  updateMediaPosition();
});

progress.addEventListener("input", () => {
  seeking = true;
  if (audio.duration) curTime.textContent = fmt((progress.value / 100) * audio.duration);
});
progress.addEventListener("change", () => {
  if (audio.duration) audio.currentTime = (progress.value / 100) * audio.duration;
  seeking = false;
});

volume.addEventListener("input", () => {
  audio.volume = Number(volume.value);
  audio.muted = audio.volume === 0;
  updateMuteIcon();
});
muteBtn.addEventListener("click", () => {
  audio.muted = !audio.muted;
  updateMuteIcon();
});
function updateMuteIcon() {
  const muted = audio.muted || audio.volume === 0;
  muteBtn.style.color = muted ? "var(--accent)" : "";
  muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
}

playBtn.addEventListener("click", () => {
  if (currentId === null) {
    const list = visibleTracks();
    if (list.length) loadTrack(list[0].id);
  } else if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
});

prevBtn.addEventListener("click", () => step(-1));
nextBtn.addEventListener("click", () => step(1));

if (lyricsBtn) {
  lyricsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (currentId) toggleLyricsPop(currentId);
  });
}
if (lyricsPop) {
  lyricsPop.addEventListener("click", (e) => e.stopPropagation());
}
if (lyricsPopClose) {
  lyricsPopClose.addEventListener("click", (e) => {
    e.stopPropagation();
    closeLyricsPop();
  });
}

if (queueListBtn) {
  queueListBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleQueuePop();
  });
}
if (queuePop) {
  queuePop.addEventListener("click", (e) => e.stopPropagation());
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".queue-btn") && !e.target.closest(".row-menu")) closeRowMenus();
  if (!e.target.closest("#queuePop") && !e.target.closest("#queueListBtn") && Date.now() - queueDragEnd > 300) closeQueuePop();
  if (!e.target.closest("#lyricsPop") && !e.target.closest("#lyricsBtn")) closeLyricsPop();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeRowMenus();
    closeQueuePop();
    closeLyricsPop();
  }
});

playAllBtn.addEventListener("click", () => {
  const list = visibleTracks();
  if (list.length) loadTrack(list[0].id);
});

copyLinkBtn.addEventListener("click", async () => {
  if (!currentId) return;
  const url = new URL(location.href);
  url.search = "?track=" + encodeURIComponent(currentId);
  try {
    await navigator.clipboard.writeText(url.toString());
    copyLinkBtn.title = "Link copied!";
    copyLinkBtn.style.color = "var(--accent)";
    setTimeout(() => {
      copyLinkBtn.title = "Copy link";
      copyLinkBtn.style.color = "";
    }, 1500);
  } catch (err) {}
});

document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
  if ((e.code === "Space" || e.key === "MediaPlayPause") && currentId !== null) {
    e.preventDefault();
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  } else if (e.key === "MediaTrackNext") {
    step(1);
  } else if (e.key === "MediaTrackPrevious") {
    step(-1);
  }
});

// ---- filter toolbar ----
let searchTimer = null;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => buildList(), 120);
});
sortSelect.addEventListener("change", () => {
  if (currentId && queue.length) queue = buildQueue();
  buildList();
});
likedBtn.addEventListener("click", () => {
  likedOnly = !likedOnly;
  likedBtn.setAttribute("aria-pressed", String(likedOnly));
  buildList();
});
shuffleBtn.addEventListener("click", () => {
  shuffleOn = !shuffleOn;
  shuffleBtn.setAttribute("aria-pressed", String(shuffleOn));
  if (currentId !== null) queue = buildQueue();
  updateNextUp();
});

audio.volume = Number(volume.value);
updateMuteIcon();

// ---- Repeat: off -> all songs -> this song ----
const repeatBtn = $("repeatBtn");
const REPEAT_KEY = "jcarlos_repeat";
let repeatMode = "off";

function applyRepeat(mode) {
  repeatMode = mode === "all" || mode === "one" ? mode : "off";
  if (!repeatBtn) return;
  repeatBtn.classList.toggle("one", repeatMode === "one");
  repeatBtn.setAttribute("aria-pressed", String(repeatMode !== "off"));
  const label =
    repeatMode === "one" ? "Repeat: this song" : repeatMode === "all" ? "Repeat: all songs" : "Repeat: off";
  repeatBtn.setAttribute("aria-label", label);
  repeatBtn.title = label;
  updateNextUp();
}

try {
  applyRepeat(localStorage.getItem(REPEAT_KEY) || "off");
} catch (err) {
  applyRepeat("off");
}

if (repeatBtn) {
  repeatBtn.addEventListener("click", () => {
    const order = ["off", "all", "one"];
    const next = order[(order.indexOf(repeatMode) + 1) % order.length];
    applyRepeat(next);
    try {
      localStorage.setItem(REPEAT_KEY, next);
    } catch (err) {}
  });
}

async function loadTracks() {
  try {
    const res = await fetch("/api/tracks");
    if (res.status === 401) return (location.href = "/login.html");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      trackListMsg.textContent = data.error || "Could not load tracks.";
      trackListMsg.hidden = false;
      return;
    }
    tracks = data.tracks || [];
    buildList();
  } catch (err) {
    trackListMsg.textContent = "Cannot reach the server.";
    trackListMsg.hidden = false;
  }
}

async function startPlaylist(playlistId) {
  try {
    const res = await fetch("/api/playlists/" + encodeURIComponent(playlistId));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      playlistBanner.textContent = data.error || "Playlist not found.";
      playlistBanner.hidden = false;
      return;
    }
    const playlist = data.playlist || {};
    if (!playlist.tracks || playlist.tracks.length === 0) {
      playlistBanner.textContent = "This playlist has no tracks yet.";
      playlistBanner.hidden = false;
      return;
    }
    manualQueue = [];
    playlistBanner.textContent = "Playing playlist: " + playlist.name;
    playlistBanner.hidden = false;
    queue = playlist.tracks.map((t) => t.id);
    loadTrack(playlist.tracks[0].id, true);
  } catch (err) {}
}

async function init() {
  const user = await NW.ready;
  if (!user) return;
  const studioNav = $("studioNav");
  const adminNav = $("adminNav");
  if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  await loadTracks();
  loadRecentPlayed();
  const params = new URLSearchParams(location.search);
  const playlistId = params.get("playlist");
  const trackId = params.get("track");
  if (playlistId) await startPlaylist(playlistId);
  else if (trackId && trackById(trackId)) loadTrack(trackId, false, false);
  else if (sitePrefs().rememberTrack) {
    try {
      const last = localStorage.getItem("jcarlos_last_track");
      if (last && trackById(last)) loadTrack(last, false, false);
    } catch (err) {}
  }
}

init();
