const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const trackId = params.get("track") || "";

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

function render(track) {
  document.title = track.title + " — Lyrics — JCarlos";
  $("lyricsHead").hidden = false;
  $("lyricsCover").style.cssText = coverStyle(track);
  $("lyricsTitle").textContent = track.title;
  const artists = track.artists && track.artists.length
    ? track.artists
    : [{ username: track.artist || "", name: track.artistName || track.artist || "" }];
  const artistHtml = artists
    .map(
      (a) =>
        `<a class="artist-link" href="/artist.html?name=${encodeURIComponent(a.username)}">${escapeHtml(a.name)}</a>${a.verified ? NW.verifiedBadgeHtml() : ""}`
    )
    .join(", ");
  $("lyricsArtists").innerHTML = artistHtml + (track.genre ? escapeHtml(" · " + track.genre) : "");
  const lyrics = (track.lyrics || "").trim();
  const textEl = $("lyricsText");
  const emptyEl = $("lyricsEmpty");
  if (lyrics) {
    textEl.textContent = lyrics;
    textEl.hidden = false;
    emptyEl.hidden = true;
  } else {
    textEl.hidden = true;
    emptyEl.hidden = false;
  }
  $("lyricsPlay").href = "/index.html?track=" + encodeURIComponent(track.id);
  $("lyricsMsg").textContent = "";
}

async function init() {
  const user = await NW.ready;
  if (!user) return;
  if (!trackId) {
    $("lyricsMsg").textContent = "No track given.";
    $("lyricsMsg").className = "form-msg error";
    return;
  }
  try {
    const res = await fetch("/api/tracks/" + encodeURIComponent(trackId));
    if (res.status === 401) {
      location.href = "/login.html?next=" + encodeURIComponent(location.pathname + location.search);
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      $("lyricsMsg").textContent = data.error || "Could not load this track.";
      $("lyricsMsg").className = "form-msg error";
      return;
    }
    render(data.track);
  } catch (err) {
    $("lyricsMsg").textContent = "Cannot reach the server.";
    $("lyricsMsg").className = "form-msg error";
  }
}

init();
