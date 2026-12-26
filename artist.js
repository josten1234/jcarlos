const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const artistUsername = params.get("name") || "";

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

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ":" + String(s).padStart(2, "0");
}

function render(data) {
  const artist = data.artist || {};
  const tracks = data.tracks || [];
  const name = artist.display_name || artist.username || artistUsername;
  document.title = name + " — JCarlos";
  $("artistName").textContent = name;
  if (artist.verified) $("artistName").insertAdjacentHTML("beforeend", NW.verifiedBadgeHtml());
  $("artistHandle").textContent = "@" + (artist.username || artistUsername);
  $("artistBio").textContent = artist.bio || "No bio yet.";
  const img = $("artistAvatar");
  const fallback = $("artistFallback");
  if (artist.avatar_url) {
    img.src = artist.avatar_url;
    img.hidden = false;
    fallback.hidden = true;
  } else {
    img.hidden = true;
    fallback.hidden = false;
    fallback.textContent = name.trim().charAt(0).toUpperCase();
  }

  // Albums made by this artist, with a cover from the first song in each album.
  const albumsSection = $("albumsSection");
  const albumsEl = $("artistAlbums");
  const albums = data.albums || [];
  if (albumsSection && albumsEl) {
    albumsEl.innerHTML = "";
    if (albums.length === 0) {
      albumsSection.hidden = true;
    } else {
      albumsSection.hidden = false;
      albums.forEach((album) => {
        const albumTracks = tracks.filter((t) => t.albumId === album.id);
        const card = document.createElement("div");
        card.className = "album-card";
        const cover = document.createElement("div");
        cover.className = "album-cover";
        cover.style.cssText = albumTracks.length
          ? coverStyle(albumTracks[0])
          : "background: linear-gradient(135deg, #3a1f66, #1b1830)";
        const name = document.createElement("p");
        name.className = "album-name";
        name.textContent = album.name;
        const count = document.createElement("p");
        count.className = "album-count";
        count.textContent = albumTracks.length + (albumTracks.length === 1 ? " track" : " tracks");
        card.append(cover, name, count);
        albumsEl.appendChild(card);
      });
    }
  }

  const list = $("artistTracks");
  const msg = $("artistMsg");
  list.innerHTML = "";
  if (tracks.length === 0) {
    msg.textContent = "This artist has no tracks yet.";
    msg.hidden = false;
    $("artistPlayAll").style.display = "none";
    return;
  }
  $("artistPlayAll").href = "/index.html?track=" + encodeURIComponent(tracks[0].id);
  const playIcon = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
  tracks.forEach((track, i) => {
    const li = document.createElement("li");
    li.className = "track";
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-label", "Play " + track.title);
    const tag = track.coverUrl ? "" : String(i + 1).padStart(2, "0");
    li.innerHTML = `
      <div class="track-cover" style="${coverStyle(track)}">${tag}</div>
      <div class="track-main">
        <p class="track-title">${escapeHtml(track.title)}</p>
        <p class="track-meta">${escapeHtml(track.genre || "Music")} · ${track.plays || 0} play${track.plays === 1 ? "" : "s"} · ♥ ${track.likes || 0}</p>
      </div>
      <span class="track-dur">${track.duration > 0 ? fmt(track.duration) : "0:00"}</span>
      <button class="track-play" type="button" aria-label="Play ${escapeHtml(track.title)}">${playIcon}</button>
    `;
    li.addEventListener("click", () => {
      location.href = "/index.html?track=" + encodeURIComponent(track.id);
    });
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        location.href = "/index.html?track=" + encodeURIComponent(track.id);
      }
    });
    list.appendChild(li);
  });
}

async function init() {
  const user = await NW.ready;
  if (!user) return;
  const studioNav = $("studioNav");
  const adminNav = $("adminNav");
  if (studioNav) studioNav.hidden = !(user.role === "artist" || user.role === "admin");
  if (adminNav) adminNav.hidden = user.role !== "admin";
  const msg = $("artistMsg");
  if (!artistUsername) {
    msg.textContent = "No artist given.";
    msg.hidden = false;
    return;
  }
  try {
    const res = await fetch("/api/artists/" + encodeURIComponent(artistUsername));
    if (res.status === 401) return (location.href = "/login.html");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      msg.textContent = data.error || "Could not load this artist.";
      msg.hidden = false;
      return;
    }
    render(data);
  } catch (err) {
    msg.textContent = "Cannot reach the server.";
    msg.hidden = false;
  }
}

init();
