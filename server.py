#!/usr/bin/env python3
"""JCarlos server: static files, Supabase Auth accounts and Supabase Storage for music.

Accounts: Supabase Authentication. Users are username@ACCOUNT_EMAIL_DOMAIN.
Roles: user (listen), artist (upload music), admin (everything + manage accounts).
Music files and tracks.json live in the private Supabase Storage bucket "music".
Avatars live in the private bucket "avatars".
The service role key stays on this server and is never sent to the browser.
"""
import base64
import binascii
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import socket
import threading
import time
import urllib.error
import urllib.request
import wave
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))


def valid_port(raw):
    try:
        value = int((raw or "").strip())
    except ValueError:
        return 0
    return value if 0 < value < 65536 else 0


PORT = valid_port(os.environ.get("NW_PORT")) or valid_port(os.environ.get("PORT")) or 5173
# Hosting services give a PORT and expect the app on all network interfaces.
HOST = os.environ.get("NW_HOST") or ("0.0.0.0" if valid_port(os.environ.get("PORT")) else "127.0.0.1")
COOKIE_SESSION = "nw_session"
COOKIE_REFRESH = "nw_refresh"
REFRESH_AGE = 30 * 24 * 3600
PUBLIC_PATHS = {
    "/login.html",
    "/login.js",
    "/style.css",
    "/api/login",
    "/api/register",
    "/api/register/check",
    "/manifest.webmanifest",
    "/logo.svg",
    "/sw.js",
    "/icon-192.png",
    "/icon-512.png",
}
MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".wav": "audio/wav",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}
USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,24}$")
# 2-letter usernames are allowed only when the admin changes their own username.
ADMIN_USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{2,24}$")
ROLES = ("user", "artist", "admin")
AUDIO_TYPES = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/ogg": ".ogg",
    "audio/webm": ".webm",
    "audio/flac": ".flac",
}
IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
GRADIENTS = [
    "linear-gradient(135deg, #7b4dff, #ff7ab6)",
    "linear-gradient(135deg, #2bb6d6, #3a4bd8)",
    "linear-gradient(135deg, #ffb347, #ff5e62)",
    "linear-gradient(135deg, #1f9d8b, #25436b)",
    "linear-gradient(135deg, #d455ff, #5a3bff)",
    "linear-gradient(135deg, #ff7a59, #9c27b0)",
]
MUSIC_BUCKET = "music"
AVATAR_BUCKET = "avatars"
TRACKS_KEY = "data/tracks.json"
LIKES_KEY = "data/likes.json"
PLAYLISTS_KEY = "data/playlists.json"
ALBUMS_KEY = "data/albums.json"
SIGNUP_KEY = "data/signup.json"
RECENT_KEY = "data/recent.json"
MAX_LYRICS = 10_000
MAX_JSON = 10_000
MAX_UPLOAD_JSON = 75_000_000
MAX_AUDIO_BYTES = 50 * 1024 * 1024
MAX_IMAGE_BYTES = 2_000_000
_tracks_lock = threading.Lock()
_cookie_fix = None  # set by request handler instance


def load_env():
    """Read simple KEY=VALUE lines from .env next to this file."""
    path = os.path.join(ROOT, ".env")
    if not os.path.isfile(path):
        return
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


load_env()

SB_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SB_ANON = os.environ.get("SUPABASE_ANON_KEY", "")
SB_SERVICE = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
EMAIL_DOMAIN = os.environ.get("ACCOUNT_EMAIL_DOMAIN", "nightwave.local")
ADMIN_USERNAME = (os.environ.get("ADMIN_USERNAME") or "").strip()
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD") or ""
SIGNUP_ENV_PASSWORD = (os.environ.get("SIGNUP_PASSWORD") or "").strip()

CONFIG_ERROR = (
    "The server is not connected to Supabase yet. Add SUPABASE_URL, "
    "SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY to .env, then restart the server."
)


def is_configured():
    return bool(SB_URL and SB_ANON and SB_SERVICE)


def username_to_email(username):
    return f"{username}@{EMAIL_DOMAIN}"


def http_json(method, url, headers, body=None, timeout=20):
    """Call a JSON API. Returns (status, data); status 0 means network error."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw.decode("utf-8")) if raw else {})
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            parsed = {}
        return exc.code, parsed if isinstance(parsed, dict) else {}
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, {}


def sb_request(method, path, body=None, token=None, apikey=None, timeout=20):
    url = SB_URL + path
    headers = {"Content-Type": "application/json"}
    key = apikey or SB_ANON
    if key:
        headers["apikey"] = key
    if token:
        headers["Authorization"] = "Bearer " + token
    return http_json(method, url, headers, body, timeout)


def sb_storage(method, path, data=None, content_type=None, extra_headers=None, timeout=60):
    """Call the Supabase Storage API with the service role key. Returns (status, raw, headers)."""
    url = SB_URL + "/storage/v1" + path
    headers = {"apikey": SB_SERVICE, "Authorization": "Bearer " + SB_SERVICE}
    if content_type:
        headers["Content-Type"] = content_type
    for key, value in (extra_headers or {}).items():
        headers[key] = value
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(), dict(resp.headers)
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), {}
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, b"", {}


def ensure_bucket(name):
    status, _, _ = sb_storage("GET", f"/bucket/{name}")
    if status == 200:
        return True
    status, raw, _ = sb_storage(
        "POST", "/bucket", data=json.dumps({"id": name, "name": name, "public": False}).encode(),
        content_type="application/json",
    )
    if status in (200, 201):
        print(f"Created Supabase Storage bucket: {name}", flush=True)
        return True
    print(f"Could not create bucket {name}:", status, raw[:200], flush=True)
    return False


def storage_upload(bucket, path, data, content_type):
    status, raw, _ = sb_storage(
        "POST", f"/object/{bucket}/{path}", data=data, content_type=content_type,
        extra_headers={"x-upsert": "true"},
    )
    return status in (200, 201)


def storage_download(bucket, path):
    status, raw, headers = sb_storage("GET", f"/object/authenticated/{bucket}/{path}")
    return status, raw


def storage_delete(bucket, path):
    sb_storage("DELETE", f"/object/{bucket}/{path}")


def sb_message(data, fallback):
    msg = data.get("msg") or data.get("error_description") or data.get("message") or data.get("error")
    return msg if isinstance(msg, str) and msg else fallback


def user_from_sb(u):
    meta = u.get("app_metadata") or {}
    umeta = u.get("user_metadata") or {}
    username = umeta.get("username") or meta.get("username") or (u.get("email") or "").split("@")[0]
    avatar_updated = umeta.get("avatar_updated") or 0
    return {
        "id": u.get("id"),
        "username": username,
        "role": meta.get("role") or "user",
        "created_at": u.get("created_at"),
        "display_name": umeta.get("display_name") or username,
        "bio": umeta.get("bio") or "",
        "banned": bool(meta.get("banned")),
        "verified": bool(meta.get("verified")),
        "avatar_url": f"/avatar/{u.get('id')}?v={avatar_updated}" if avatar_updated else None,
    }


def active_user(u):
    return None if (u and u.get("banned")) else u


def session_cookies(access_token, refresh_token, expires_in, secure=False):
    max_age = int(expires_in or 3600)
    s = "; Secure" if secure else ""
    return [
        f"{COOKIE_SESSION}={access_token}; Path=/; HttpOnly; SameSite=Lax{s}; Max-Age={max_age}",
        f"{COOKIE_REFRESH}={refresh_token}; Path=/; HttpOnly; SameSite=Lax{s}; Max-Age={REFRESH_AGE}",
    ]


def clear_cookies(secure=False):
    s = "; Secure" if secure else ""
    return [
        f"{COOKIE_SESSION}=; Path=/; HttpOnly; SameSite=Lax{s}; Max-Age=0",
        f"{COOKIE_REFRESH}=; Path=/; HttpOnly; SameSite=Lax{s}; Max-Age=0",
    ]


# ---------- login rate limit (stop password guessing) ----------

LOGIN_WINDOW = 600  # seconds (10 minutes)
LOGIN_MAX_USER = 8  # wrong tries per username and address
LOGIN_MAX_IP = 40  # wrong tries per address in total
_login_fails = {}
_login_lock = threading.Lock()


def _recent_fails(key, now):
    return [t for t in (_login_fails.get(key) or []) if now - t < LOGIN_WINDOW]


def login_blocked(key, limit):
    now = time.time()
    with _login_lock:
        fails = _recent_fails(key, now)
        if fails:
            _login_fails[key] = fails
        else:
            _login_fails.pop(key, None)
        return len(fails) >= limit


def login_failed(key):
    now = time.time()
    with _login_lock:
        fails = _recent_fails(key, now)
        fails.append(now)
        _login_fails[key] = fails
        if len(_login_fails) > 5000:
            stale = [k for k, v in _login_fails.items() if not [t for t in v if now - t < LOGIN_WINDOW]]
            for k in stale[:2000]:
                _login_fails.pop(k, None)


def login_cleared(key):
    with _login_lock:
        _login_fails.pop(key, None)


def login_keys(ip, username):
    return f"u:{username.lower()}|{ip}", f"ip:{ip}"


# ---------- audio helpers ----------

def wav_duration(data):
    try:
        with wave.open(io.BytesIO(data), "rb") as w:
            rate = w.getframerate()
            return round(w.getnframes() / rate, 2) if rate else 0
    except Exception:
        return 0


# ---------- tracks (stored in Supabase Storage as data/tracks.json) ----------

def read_tracks():
    status, raw = storage_download(MUSIC_BUCKET, TRACKS_KEY)
    if status == 200:
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, list) else []
        except (ValueError, UnicodeDecodeError):
            return []
    return None


def write_tracks(tracks):
    return storage_upload(MUSIC_BUCKET, TRACKS_KEY, json.dumps(tracks).encode("utf-8"), "application/json")


def read_albums():
    data = read_doc(ALBUMS_KEY, [])
    return data if isinstance(data, list) else []


def write_albums(albums):
    return write_doc(ALBUMS_KEY, albums)


def read_doc(key, default):
    status, raw = storage_download(MUSIC_BUCKET, key)
    if status != 200:
        return default
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return default


def write_doc(key, obj):
    return storage_upload(MUSIC_BUCKET, key, json.dumps(obj).encode("utf-8"), "application/json")


# ---------- create-account password (gate for the login page button) ----------

def hash_gate_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 120000).hex()
    return {"salt": salt, "hash": digest}


def read_signup_gate():
    data = read_doc(SIGNUP_KEY, {})
    if isinstance(data, dict) and data.get("hash") and data.get("salt"):
        return data
    return None


def signup_gate_configured():
    return bool(SIGNUP_ENV_PASSWORD or read_signup_gate())


def check_signup_gate(password):
    """True when the given create-account password is right. An admin-set password wins over the env one."""
    if not password:
        return False
    stored = read_signup_gate()
    if stored:
        try:
            calc = hashlib.pbkdf2_hmac(
                "sha256", password.encode("utf-8"), bytes.fromhex(stored["salt"]), 120000
            ).hex()
        except (ValueError, KeyError):
            return False
        return hmac.compare_digest(calc, stored.get("hash") or "")
    if SIGNUP_ENV_PASSWORD:
        return hmac.compare_digest(password, SIGNUP_ENV_PASSWORD)
    return False


def read_likes():
    data = read_doc(LIKES_KEY, {})
    return data if isinstance(data, dict) else {}


def read_playlists():
    data = read_doc(PLAYLISTS_KEY, [])
    return data if isinstance(data, list) else []


def track_artists(track):
    """All credited artists on a track as [{"username", "name"}]. Old tracks have only artist/artistName."""
    raw = track.get("artists")
    out = []
    if isinstance(raw, list):
        for a in raw:
            if isinstance(a, dict) and a.get("username"):
                out.append({"username": a["username"], "name": a.get("name") or a["username"]})
    if not out and track.get("artist"):
        out.append({"username": track["artist"], "name": track.get("artistName") or track["artist"]})
    return out


def is_track_artist(track, username):
    if not username:
        return False
    return any(a["username"].lower() == username.lower() for a in track_artists(track))


def sync_artist_name(track, username, new_name):
    """Keep the artist name on a track in sync with the account display name. Returns True if changed."""
    changed = False
    raw = track.get("artists")
    if isinstance(raw, list) and raw:
        for a in raw:
            if isinstance(a, dict) and a.get("username") == username and a.get("name") != new_name:
                a["name"] = new_name
                changed = True
    if track.get("artist") == username and track.get("artistName") != new_name:
        track["artistName"] = new_name
        changed = True
    return changed


_verified_cache = {"at": 0.0, "map": {}}


def verified_usernames():
    """Lower-case usernames of accounts with the verified mark. Cached for 30 seconds."""
    now = time.time()
    if now - _verified_cache["at"] < 30:
        return _verified_cache["map"]
    status, data = sb_request(
        "GET", "/auth/v1/admin/users?per_page=1000", token=SB_SERVICE, apikey=SB_SERVICE
    )
    result = {}
    if status == 200:
        for u in data.get("users") or []:
            info = user_from_sb(u)
            if info.get("verified"):
                result[info["username"].lower()] = True
        _verified_cache["at"] = now
        _verified_cache["map"] = result
    return result


def like_counts_of(likes):
    counts = {}
    for ids in (likes or {}).values():
        for tid in ids or []:
            counts[tid] = counts.get(tid, 0) + 1
    return counts


def public_track(track, viewer, liked_ids=frozenset(), verified=None, like_counts=None):
    artists = []
    for a in track_artists(track):
        entry = dict(a)
        entry["verified"] = bool(verified and verified.get(a["username"].lower()))
        artists.append(entry)
    primary = artists[0] if artists else None
    return {
        "id": track["id"],
        "title": track["title"],
        "artist": track.get("artist") or (primary["username"] if primary else ""),
        "artistName": track.get("artistName") or (primary["name"] if primary else ""),
        "verified": bool(primary and primary["verified"]),
        "artists": artists,
        "likes": int((like_counts or {}).get(track["id"], 0)),
        "albumId": track.get("albumId") or "",
        "albumName": track.get("albumName") or "",
        "genre": track.get("genre") or "",
        "lyrics": (track.get("lyrics") or "") if viewer and is_track_artist(track, viewer["username"]) else "",
        "cover": track.get("cover") or GRADIENTS[0],
        "coverUrl": f"/cover/{track['id']}" if track.get("coverPath") else None,
        "duration": track.get("duration") or 0,
        "createdAt": track.get("createdAt") or "",
        "plays": int(track.get("plays") or 0),
        "completes": int(track.get("completes") or 0),
        "liked": track["id"] in liked_ids,
        "mine": bool(viewer and is_track_artist(track, viewer["username"])),
    }


def bootstrap():
    """Prepare buckets and check the admin account. Safe to run on every start."""
    ensure_bucket(MUSIC_BUCKET)
    ensure_bucket(AVATAR_BUCKET)
    bootstrap_admin()


def bootstrap_admin():
    status, data = sb_request(
        "GET", "/auth/v1/admin/users?per_page=1000", token=SB_SERVICE, apikey=SB_SERVICE
    )
    if status != 200:
        print("Supabase admin check failed:", status, sb_message(data, "unknown error"), flush=True)
        return
    users = data.get("users") or []
    # Any account with the admin role counts, even after the admin renamed their username.
    admins = [u for u in users if (u.get("app_metadata") or {}).get("role") == "admin"]
    if admins:
        print("Admin account ready:", user_from_sb(admins[0])["username"], flush=True)
        return
    # No admin yet. There is no default password: only act when ADMIN_USERNAME is set on purpose.
    if not ADMIN_USERNAME:
        print(
            "No admin account found. Create one in the Supabase dashboard (Authentication > Users, "
            "app_metadata role=admin), or set ADMIN_USERNAME and ADMIN_PASSWORD and restart.",
            flush=True,
        )
        return
    email = username_to_email(ADMIN_USERNAME)
    for u in users:
        if (u.get("email") or "").lower() == email.lower():
            meta = dict(u.get("app_metadata") or {})
            meta["role"] = "admin"
            sb_request(
                "PUT",
                f"/auth/v1/admin/users/{u['id']}",
                body={"app_metadata": meta},
                token=SB_SERVICE,
                apikey=SB_SERVICE,
            )
            print(f"Promoted {ADMIN_USERNAME} to admin.", flush=True)
            return
    if len(ADMIN_PASSWORD) < 8 or ADMIN_PASSWORD == "admin123":
        print(
            "No admin account found. Set ADMIN_PASSWORD to a strong password (8+ characters) "
            "to create ADMIN_USERNAME, then restart.",
            flush=True,
        )
        return
    status, data = sb_request(
        "POST",
        "/auth/v1/admin/users",
        body={
            "email": email,
            "password": ADMIN_PASSWORD,
            "email_confirm": True,
            "user_metadata": {"username": ADMIN_USERNAME},
            "app_metadata": {"role": "admin", "username": ADMIN_USERNAME},
        },
        token=SB_SERVICE,
        apikey=SB_SERVICE,
    )
    if status in (200, 201):
        print(f"Created admin account in Supabase: {ADMIN_USERNAME}", flush=True)
    else:
        print("Could not create admin account:", status, sb_message(data, "unknown error"), flush=True)


_apps_cache = {"time": 0.0, "data": {}}


def latest_app_assets():
    """Latest Mac and Windows app download links from GitHub releases (cached 10 minutes)."""
    now = time.time()
    if _apps_cache["data"] and now - _apps_cache["time"] < 600:
        return _apps_cache["data"]
    url = "https://api.github.com/repos/josten1234/jcarlos/releases?per_page=20"
    req = urllib.request.Request(
        url, headers={"User-Agent": "JCarlosSite", "Accept": "application/vnd.github+json"}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            releases = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return _apps_cache["data"]
    found = {}
    for rel in releases if isinstance(releases, list) else []:
        tag = rel.get("tag_name") or ""
        version = tag[1:] if tag.startswith("v") else tag
        for asset in rel.get("assets") or []:
            name = asset.get("name") or ""
            if name == "JCarlos-mac.zip":
                key = "mac"
            elif name == "JCarlos-win-setup.exe":
                key = "win"
            elif name == "JCarlos-win.zip":
                key = "winzip"
            else:
                key = ""
            if key and key not in found:
                found[key] = {
                    "version": version,
                    "url": asset.get("browser_download_url") or "",
                    "size": asset.get("size") or 0,
                }
        if "mac" in found and "win" in found:
            break
    # Prefer the installer for Windows; fall back to the plain exe zip.
    if "win" not in found and "winzip" in found:
        found["win"] = found["winzip"]
    found.pop("winzip", None)
    if found:
        _apps_cache["time"] = now
        _apps_cache["data"] = found
    return found or _apps_cache["data"]


def expand_playlist(p, tracks, viewer, liked_ids, verified=None, like_counts=None):
    by_id = {t["id"]: t for t in tracks}
    items = [
        public_track(by_id[tid], viewer, liked_ids, verified, like_counts)
        for tid in (p.get("trackIds") or [])
        if tid in by_id
    ]
    return {
        "id": p["id"],
        "name": p.get("name") or "Playlist",
        "trackIds": [t["id"] for t in items],
        "tracks": items,
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def handle_one_request(self):
        self._body_done = False
        super().handle_one_request()

    # ---------- helpers ----------

    def drain_body(self):
        """Read any request body that was not read, so keep-alive stays in sync."""
        if getattr(self, "_body_done", False):
            return
        self._body_done = True
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        remaining = length
        while remaining > 0:
            try:
                chunk = self.rfile.read(min(remaining, 65536))
            except Exception:
                break
            if not chunk:
                break
            remaining -= len(chunk)

    def remember_cookies(self, cookies):
        self._cookies.extend(cookies)

    def is_https(self):
        """True when the site is reached over HTTPS (directly or behind a hosting proxy)."""
        if (os.environ.get("NW_HTTPS") or "").strip().lower() in ("1", "true", "yes"):
            return True
        proto = (self.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
        return proto == "https"

    def client_ip(self):
        """Caller address. Behind a hosting proxy, use the last X-Forwarded-For entry."""
        fwd = self.headers.get("X-Forwarded-For") or ""
        parts = [p.strip() for p in fwd.split(",") if p.strip()]
        if parts:
            return parts[-1]
        return self.client_address[0] if self.client_address else "unknown"

    def send_bytes(self, code, body, ctype="text/plain; charset=utf-8", headers=None):
        # Always consume an unread request body first. If we reply without it,
        # the next request on this connection is parsed from the leftover bytes.
        self.drain_body()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (headers or []):
            self.send_header(key, value)
        for cookie in getattr(self, "_cookies", []):
            self.send_header("Set-Cookie", cookie)
        self._cookies = []
        self.end_headers()
        if body:
            self.wfile.write(body)

    def send_json(self, code, data, headers=None):
        self.send_bytes(code, json.dumps(data).encode("utf-8"), "application/json", headers)

    def redirect(self, location):
        self.send_bytes(302, b"", headers=[("Location", location)])

    def read_json(self, limit=MAX_JSON):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > limit:
            return {}
        self._body_done = True
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}
        return data if isinstance(data, dict) else {}

    def cookies(self):
        raw = self.headers.get("Cookie")
        if not raw:
            return {}
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            return {}
        return {name: morsel.value for name, morsel in jar.items()}

    def current_user(self):
        """Return the logged-in user from Supabase, refreshing the token when needed."""
        if not is_configured():
            return None
        cookies = self.cookies()
        access = cookies.get(COOKIE_SESSION)
        refresh = cookies.get(COOKIE_REFRESH)
        if access:
            status, data = sb_request("GET", "/auth/v1/user", token=access)
            if status == 200 and data.get("id"):
                return active_user(user_from_sb(data))
            if status != 401:
                return None
        if refresh:
            status, data = sb_request(
                "POST", "/auth/v1/token?grant_type=refresh_token", body={"refresh_token": refresh}
            )
            if status == 200 and data.get("access_token"):
                self.remember_cookies(
                    session_cookies(
                        data["access_token"],
                        data.get("refresh_token", refresh),
                        data.get("expires_in"),
                        secure=self.is_https(),
                    )
                )
                user = data.get("user")
                if user and user.get("id"):
                    return active_user(user_from_sb(user))
                status, check = sb_request("GET", "/auth/v1/user", token=data["access_token"])
                if status == 200 and check.get("id"):
                    return active_user(user_from_sb(check))
        return None

    def serve_static(self, path):
        rel = path.lstrip("/")
        file_path = os.path.normpath(os.path.join(ROOT, rel))
        if not (file_path == ROOT or file_path.startswith(ROOT + os.sep)):
            return self.send_bytes(403, b"Forbidden")
        if not os.path.isfile(file_path):
            return self.send_bytes(404, b"Not found")
        ext = os.path.splitext(file_path)[1].lower()
        ctype = MIME.get(ext, "application/octet-stream")
        size = os.path.getsize(file_path)
        start, end, code = 0, size - 1, 200
        range_header = self.headers.get("Range")
        if range_header and range_header.startswith("bytes="):
            spec = range_header[6:].split(",")[0].strip()
            a, _, b = spec.partition("-")
            try:
                if a:
                    start = int(a)
                    end = int(b) if b else size - 1
                elif b:
                    start = max(0, size - int(b))
                    end = size - 1
            except ValueError:
                start, end = 0, size - 1
            if start > end or start >= size:
                return self.send_bytes(
                    416, b"Range not satisfiable", headers=[("Content-Range", f"bytes */{size}")]
                )
            end = min(end, size - 1)
            code = 206
        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        for cookie in getattr(self, "_cookies", []):
            self.send_header("Set-Cookie", cookie)
        self._cookies = []
        self.end_headers()
        with open(file_path, "rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remaining -= len(chunk)

    def stream_object(self, bucket, path):
        """Send a private Supabase Storage object to the logged-in browser, with Range support."""
        url = SB_URL + f"/storage/v1/object/authenticated/{bucket}/{path}"
        headers = {"apikey": SB_SERVICE, "Authorization": "Bearer " + SB_SERVICE}
        rng = self.headers.get("Range")
        if rng:
            headers["Range"] = rng
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            resp = urllib.request.urlopen(req, timeout=40)
        except urllib.error.HTTPError as exc:
            code = exc.code if exc.code in (404, 416) else 502
            return self.send_bytes(code, b"Media not available")
        except (urllib.error.URLError, TimeoutError, OSError):
            return self.send_bytes(502, b"Media not available")
        with resp:
            self.send_response(resp.status)
            self.send_header("Content-Type", resp.headers.get("Content-Type") or "application/octet-stream")
            for name in ("Content-Length", "Content-Range"):
                value = resp.headers.get(name)
                if value:
                    self.send_header(name, value)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-store")
            for cookie in getattr(self, "_cookies", []):
                self.send_header("Set-Cookie", cookie)
            self._cookies = []
            self.end_headers()
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break

    # ---------- GET ----------

    def do_GET(self):
        self._cookies = []
        path = urlparse(self.path).path

        if path == "/api/me":
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            return self.send_json(200, {"user": user})

        if path == "/api/apps":
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            return self.send_json(200, {"apps": latest_app_assets()})

        if path in ("/", ""):
            return self.redirect("/index.html" if self.current_user() else "/login.html")

        if path == "/api/tracks":
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks()
                likes = read_likes()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            liked_ids = set(likes.get(user["id"]) or [])
            verified = verified_usernames()
            counts = like_counts_of(likes)
            return self.send_json(200, {"tracks": [public_track(t, user, liked_ids, verified, counts) for t in tracks]})

        artist_match = re.fullmatch(r"/api/artists/([A-Za-z0-9_]{2,24})", path)
        if artist_match:
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            return self.api_get_artist(user, artist_match.group(1))

        if path == "/api/albums":
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                albums = read_albums()
            return self.send_json(200, {"albums": albums})

        if path == "/api/playlists":
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks()
                playlists = read_playlists()
                likes = read_likes()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            liked_ids = set(likes.get(user["id"]) or [])
            verified = verified_usernames()
            counts = like_counts_of(likes)
            mine = [p for p in playlists if p.get("ownerId") == user["id"]]
            return self.send_json(
                200, {"playlists": [expand_playlist(p, tracks, user, liked_ids, verified, counts) for p in mine]}
            )

        shared_playlist = re.fullmatch(r"/api/playlists/([A-Za-z0-9_-]+)", path)
        if shared_playlist:
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks()
                playlists = read_playlists()
                likes = read_likes()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            playlist = next((p for p in playlists if p.get("id") == shared_playlist.group(1)), None)
            if not playlist:
                return self.send_json(404, {"error": "Playlist not found."})
            liked_ids = set(likes.get(user["id"]) or [])
            expanded = expand_playlist(
                playlist, tracks, user, liked_ids, verified_usernames(), like_counts_of(likes)
            )
            expanded["ownerUsername"] = playlist.get("ownerUsername") or ""
            return self.send_json(200, {"playlist": expanded})

        if path == "/api/recent":
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks()
                likes = read_likes()
                recent = read_doc(RECENT_KEY, {})
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            ids = recent.get(user["id"]) if isinstance(recent, dict) else []
            by_id = {t["id"]: t for t in tracks}
            liked_ids = set(likes.get(user["id"]) or [])
            verified = verified_usernames()
            counts = like_counts_of(likes)
            played = [
                public_track(by_id[tid], user, liked_ids, verified, counts)
                for tid in (ids or [])[:12]
                if tid in by_id
            ]
            return self.send_json(200, {"tracks": played})

        track_match = re.fullmatch(r"/api/tracks/([A-Za-z0-9_-]+)", path)
        if track_match:
            user = self.current_user()
            if not user:
                return self.send_json(401, {"error": "Not logged in"})
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks()
                likes = read_likes()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            track = next((t for t in tracks if t["id"] == track_match.group(1)), None)
            if not track:
                return self.send_json(404, {"error": "Track not found."})
            liked_ids = set(likes.get(user["id"]) or [])
            data = public_track(track, user, liked_ids, verified_usernames(), like_counts_of(likes))
            data["lyrics"] = track.get("lyrics") or ""
            return self.send_json(200, {"track": data})

        if path == "/api/admin/users":
            admin = self.current_user()
            if not admin:
                return self.send_json(401, {"error": "Not logged in"})
            if admin["role"] != "admin":
                return self.send_json(403, {"error": "Admin only"})
            status, data = sb_request(
                "GET", "/auth/v1/admin/users?per_page=200", token=SB_SERVICE, apikey=SB_SERVICE
            )
            if status != 200:
                return self.send_json(502, {"error": sb_message(data, "Supabase request failed.")})
            users = [user_from_sb(u) for u in (data.get("users") or [])]
            users.sort(key=lambda u: u.get("created_at") or "")
            return self.send_json(200, {"users": users})

        if path == "/api/admin/settings":
            admin = self.current_user()
            if not admin:
                return self.send_json(401, {"error": "Not logged in"})
            if admin["role"] != "admin":
                return self.send_json(403, {"error": "Admin only"})
            stored = read_signup_gate()
            return self.send_json(200, {
                "createAccountPasswordSet": bool(stored or SIGNUP_ENV_PASSWORD),
                "source": "admin" if stored else ("env" if SIGNUP_ENV_PASSWORD else "none"),
            })

        if path in PUBLIC_PATHS:
            if path.startswith("/api/"):
                return self.send_json(405, {"error": "Method not allowed"})
            return self.serve_static(path)

        user = self.current_user()
        if not user:
            if path.startswith("/api/"):
                return self.send_json(401, {"error": "Not logged in"})
            return self.redirect("/login.html?next=" + quote(self.path, safe=""))

        media = re.fullmatch(r"/media/([A-Za-z0-9_-]+)", path)
        if media:
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks() or []
            track = next((t for t in tracks if t["id"] == media.group(1)), None)
            if not track:
                return self.send_bytes(404, b"Track not found")
            return self.stream_object(MUSIC_BUCKET, track["audioPath"])

        cover = re.fullmatch(r"/cover/([A-Za-z0-9_-]+)", path)
        if cover:
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            with _tracks_lock:
                tracks = read_tracks() or []
            track = next((t for t in tracks if t["id"] == cover.group(1)), None)
            if not track or not track.get("coverPath"):
                return self.send_bytes(404, b"Cover not found")
            return self.stream_object(MUSIC_BUCKET, track["coverPath"])

        avatar = re.fullmatch(r"/avatar/([A-Za-z0-9-]+)", path)
        if avatar:
            if not is_configured():
                return self.send_json(503, {"error": CONFIG_ERROR})
            return self.stream_object(AVATAR_BUCKET, avatar.group(1))

        if path == "/admin.html" and user["role"] != "admin":
            return self.redirect("/index.html")
        if path == "/upload.html" and user["role"] not in ("artist", "admin"):
            return self.redirect("/index.html")

        return self.serve_static(path)

    # ---------- POST ----------

    def do_POST(self):
        self._cookies = []
        path = urlparse(self.path).path

        if path == "/api/login":
            return self.api_login()

        if path == "/api/register/check":
            return self.api_register_check()

        if path == "/api/register":
            return self.api_register()

        user = self.current_user()
        if path == "/api/logout":
            cookies = self.cookies()
            access = cookies.get(COOKIE_SESSION)
            if access and is_configured():
                sb_request("POST", "/auth/v1/logout", token=access)
            return self.send_json(
                200, {"ok": True}, headers=[("Set-Cookie", c) for c in clear_cookies(self.is_https())]
            )

        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})

        if path == "/api/admin/users":
            if user["role"] != "admin":
                return self.send_json(403, {"error": "Admin only"})
            return self.api_admin_create_user()

        if path == "/api/admin/settings":
            if user["role"] != "admin":
                return self.send_json(403, {"error": "Admin only"})
            return self.api_admin_update_settings()

        if path == "/api/tracks":
            if user["role"] not in ("artist", "admin"):
                return self.send_json(403, {"error": "Only artists can upload music."})
            return self.api_create_track(user)

        if path == "/api/albums":
            if user["role"] not in ("artist", "admin"):
                return self.send_json(403, {"error": "Only artists can make albums."})
            return self.api_create_album(user)

        if path == "/api/playlists":
            return self.api_create_playlist(user)

        like_match = re.fullmatch(r"/api/likes/([A-Za-z0-9_-]+)", path)
        if like_match:
            return self.api_toggle_like(user, like_match.group(1))

        stats_match = re.fullmatch(r"/api/tracks/([A-Za-z0-9_-]+)/stats", path)
        if stats_match:
            return self.api_track_stats(stats_match.group(1))

        if path == "/api/recent":
            return self.api_add_recent(user)

        if path == "/api/profile":
            return self.api_update_profile(user)

        if path == "/api/profile/username":
            return self.api_change_username(user)

        if path == "/api/profile/password":
            return self.api_change_password(user)

        return self.send_json(404, {"error": "Not found"})

    # ---------- PATCH ----------

    def do_PATCH(self):
        self._cookies = []
        path = urlparse(self.path).path
        user = self.current_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})
        match = re.fullmatch(r"/api/tracks/([A-Za-z0-9_-]+)", path)
        if match:
            return self.api_update_track(user, match.group(1))
        match = re.fullmatch(r"/api/playlists/([A-Za-z0-9_-]+)", path)
        if match:
            return self.api_update_playlist(user, match.group(1))
        if user["role"] != "admin":
            return self.send_json(403, {"error": "Admin only"})
        match = re.fullmatch(r"/api/admin/users/([A-Za-z0-9-]+)", path)
        if match:
            return self.api_admin_update_user(user, match.group(1))
        return self.send_json(404, {"error": "Not found"})

    # ---------- DELETE ----------

    def do_DELETE(self):
        self._cookies = []
        path = urlparse(self.path).path
        user = self.current_user()
        if not user:
            return self.send_json(401, {"error": "Not logged in"})
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})

        track_match = re.fullmatch(r"/api/tracks/([A-Za-z0-9_-]+)", path)
        if track_match:
            return self.api_delete_track(user, track_match.group(1))

        album_match = re.fullmatch(r"/api/albums/([A-Za-z0-9_-]+)", path)
        if album_match:
            return self.api_delete_album(user, album_match.group(1))

        playlist_match = re.fullmatch(r"/api/playlists/([A-Za-z0-9_-]+)", path)
        if playlist_match:
            return self.api_delete_playlist(user, playlist_match.group(1))

        if user["role"] != "admin":
            return self.send_json(403, {"error": "Admin only"})
        match = re.fullmatch(r"/api/admin/users/([A-Za-z0-9-]+)", path)
        if not match:
            return self.send_json(404, {"error": "Not found"})
        target_id = match.group(1)
        if target_id == user["id"]:
            return self.send_json(400, {"error": "You cannot delete your own account."})
        status, data = sb_request(
            "GET", f"/auth/v1/admin/users/{target_id}", token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status == 404:
            return self.send_json(404, {"error": "Account not found"})
        if status != 200:
            return self.send_json(502, {"error": sb_message(data, "Supabase request failed.")})
        if user_from_sb(data)["role"] == "admin":
            return self.send_json(400, {"error": "You cannot delete an admin account."})
        status, data = sb_request(
            "DELETE", f"/auth/v1/admin/users/{target_id}", token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status not in (200, 204):
            return self.send_json(502, {"error": sb_message(data, "Could not delete the account.")})
        return self.send_json(200, {"ok": True})

    # ---------- API: accounts ----------

    def api_login(self):
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})
        data = self.read_json()
        username = str(data.get("username") or "").strip()
        password = str(data.get("password") or "")
        if not username or not password:
            return self.send_json(400, {"error": "Enter a username and password."})
        ip = self.client_ip()
        user_key, ip_key = login_keys(ip, username)
        if login_blocked(user_key, LOGIN_MAX_USER) or login_blocked(ip_key, LOGIN_MAX_IP):
            return self.send_json(429, {"error": "Too many wrong tries. Wait 10 minutes and try again."})
        status, result = sb_request(
            "POST",
            "/auth/v1/token?grant_type=password",
            body={"email": username_to_email(username), "password": password},
        )
        if status != 200 or not result.get("access_token"):
            if status == 0:
                return self.send_json(502, {"error": "Cannot reach Supabase."})
            msg = sb_message(result, "").lower()
            if status in (400, 401) or "invalid" in msg or "credentials" in msg:
                login_failed(user_key)
                login_failed(ip_key)
                return self.send_json(401, {"error": "Wrong username or password."})
            return self.send_json(502, {"error": sb_message(result, "Supabase login failed.")})
        cookies = session_cookies(
            result["access_token"],
            result.get("refresh_token", ""),
            result.get("expires_in"),
            secure=self.is_https(),
        )
        user = user_from_sb(result.get("user") or {})
        if user["banned"]:
            sb_request("POST", "/auth/v1/logout", token=result["access_token"])
            return self.send_json(403, {"error": "This account is paused. Ask the admin."})
        login_cleared(user_key)
        return self.send_json(200, {"user": user}, headers=[("Set-Cookie", c) for c in cookies])

    # ---------- public create-account (gated by the create-account password) ----------

    def api_register_check(self):
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})
        data = self.read_json()
        gate = str(data.get("accountPassword") or "")
        gate_key = f"reg:{self.client_ip()}"
        if login_blocked(gate_key, LOGIN_MAX_USER):
            return self.send_json(429, {"error": "Too many wrong tries. Wait 10 minutes and try again."})
        if not signup_gate_configured():
            return self.send_json(403, {"error": "Account creation is turned off. Ask the admin."})
        if not check_signup_gate(gate):
            login_failed(gate_key)
            return self.send_json(401, {"error": "Wrong create-account password."})
        login_cleared(gate_key)
        return self.send_json(200, {"ok": True})

    def api_register(self):
        if not is_configured():
            return self.send_json(503, {"error": CONFIG_ERROR})
        data = self.read_json()
        gate = str(data.get("accountPassword") or "")
        username = str(data.get("username") or "").strip()
        password = str(data.get("password") or "")
        gate_key = f"reg:{self.client_ip()}"
        if login_blocked(gate_key, LOGIN_MAX_USER):
            return self.send_json(429, {"error": "Too many wrong tries. Wait 10 minutes and try again."})
        if not signup_gate_configured():
            return self.send_json(403, {"error": "Account creation is turned off. Ask the admin."})
        if not check_signup_gate(gate):
            login_failed(gate_key)
            return self.send_json(401, {"error": "Wrong create-account password."})
        login_cleared(gate_key)
        if not USERNAME_RE.fullmatch(username):
            return self.send_json(400, {"error": "Username must be 3 to 24 letters, numbers or _."})
        if len(password) < 6:
            return self.send_json(400, {"error": "Password must have at least 6 characters."})
        if len(password) > 100:
            return self.send_json(400, {"error": "Password is too long."})
        status, result = sb_request(
            "POST",
            "/auth/v1/admin/users",
            body={
                "email": username_to_email(username),
                "password": password,
                "email_confirm": True,
                "user_metadata": {"username": username},
                "app_metadata": {"role": "user", "username": username},
            },
            token=SB_SERVICE,
            apikey=SB_SERVICE,
        )
        if status not in (200, 201):
            if status == 0:
                return self.send_json(502, {"error": "Cannot reach Supabase."})
            msg = sb_message(result, "").lower()
            if status == 422 or "already" in msg or "registered" in msg or "exists" in msg:
                return self.send_json(400, {"error": "That username is taken."})
            return self.send_json(502, {"error": sb_message(result, "Could not create the account.")})
        return self.send_json(201, {"user": user_from_sb(result)})

    def api_admin_update_settings(self):
        data = self.read_json()
        if data.get("removeCreateAccountPassword"):
            if not write_doc(SIGNUP_KEY, {}):
                return self.send_json(502, {"error": "Could not save the setting. Try again."})
        elif "createAccountPassword" in data:
            gate = str(data.get("createAccountPassword") or "")
            if len(gate) < 6:
                return self.send_json(400, {"error": "The create-account password must have at least 6 characters."})
            if len(gate) > 100:
                return self.send_json(400, {"error": "That password is too long."})
            if not write_doc(SIGNUP_KEY, hash_gate_password(gate)):
                return self.send_json(502, {"error": "Could not save the setting. Try again."})
        else:
            return self.send_json(400, {"error": "Nothing to change."})
        stored = read_signup_gate()
        return self.send_json(200, {
            "createAccountPasswordSet": bool(stored or SIGNUP_ENV_PASSWORD),
            "source": "admin" if stored else ("env" if SIGNUP_ENV_PASSWORD else "none"),
        })

    def api_admin_create_user(self):
        data = self.read_json()
        username = str(data.get("username") or "").strip()
        password = str(data.get("password") or "")
        role = str(data.get("role") or "user")
        # Only the admin reaches this endpoint, so 2-letter usernames are allowed here.
        if not ADMIN_USERNAME_RE.fullmatch(username):
            return self.send_json(400, {"error": "Username must be 2 to 24 letters, numbers or _."})
        if len(password) < 6:
            return self.send_json(400, {"error": "Password must have at least 6 characters."})
        if len(password) > 100:
            return self.send_json(400, {"error": "Password is too long."})
        if role not in ("user", "artist"):
            role = "user"
        status, result = sb_request(
            "POST",
            "/auth/v1/admin/users",
            body={
                "email": username_to_email(username),
                "password": password,
                "email_confirm": True,
                "user_metadata": {"username": username},
                "app_metadata": {"role": role, "username": username},
            },
            token=SB_SERVICE,
            apikey=SB_SERVICE,
        )
        if status not in (200, 201):
            if status == 0:
                return self.send_json(502, {"error": "Cannot reach Supabase."})
            msg = sb_message(result, "").lower()
            if status == 422 or "already" in msg or "registered" in msg or "exists" in msg:
                return self.send_json(400, {"error": "That username is taken."})
            return self.send_json(502, {"error": sb_message(result, "Could not create the account.")})
        return self.send_json(201, {"user": user_from_sb(result)})

    def get_target_user(self, target_id):
        status, data = sb_request(
            "GET", f"/auth/v1/admin/users/{target_id}", token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status == 404:
            return 404, None, None
        if status != 200:
            return 502, sb_message(data, "Supabase request failed."), None
        return 200, None, data

    def api_admin_update_user(self, admin, target_id):
        data = self.read_json()
        status, err, target = self.get_target_user(target_id)
        if status != 200:
            return self.send_json(status, {"error": err or "Account not found"})
        body = {}
        if "role" in data:
            role = str(data.get("role") or "")
            if role not in ROLES:
                return self.send_json(400, {"error": "Role must be user, artist or admin."})
            if target_id == admin["id"]:
                return self.send_json(400, {"error": "You cannot change your own role."})
            new_meta = dict(target.get("app_metadata") or {})
            new_meta["role"] = role
            body["app_metadata"] = new_meta
        if data.get("password"):
            password = str(data["password"])
            if len(password) < 6:
                return self.send_json(400, {"error": "Password must have at least 6 characters."})
            if len(password) > 100:
                return self.send_json(400, {"error": "Password is too long."})
            body["password"] = password
        if "banned" in data:
            banned = bool(data.get("banned"))
            if target_id == admin["id"]:
                return self.send_json(400, {"error": "You cannot pause your own account."})
            if banned and user_from_sb(target)["role"] == "admin":
                return self.send_json(400, {"error": "You cannot pause an admin account."})
            new_meta = dict(body.get("app_metadata") or target.get("app_metadata") or {})
            new_meta["banned"] = banned
            body["app_metadata"] = new_meta
        if "verified" in data:
            new_meta = dict(body.get("app_metadata") or target.get("app_metadata") or {})
            new_meta["verified"] = bool(data.get("verified"))
            body["app_metadata"] = new_meta
        if "display_name" in data or "bio" in data:
            display_name = str(data.get("display_name") or "").strip()
            bio = str(data.get("bio") or "").strip()
            if len(display_name) > 50:
                return self.send_json(400, {"error": "Display name must be 50 characters or fewer."})
            if len(bio) > 300:
                return self.send_json(400, {"error": "Bio must be 300 characters or fewer."})
            umeta = dict(target.get("user_metadata") or {})
            umeta["display_name"] = display_name or user_from_sb(target)["username"]
            umeta["bio"] = bio
            body["user_metadata"] = umeta
        if not body:
            return self.send_json(400, {"error": "Nothing to change."})
        status, result = sb_request(
            "PUT", f"/auth/v1/admin/users/{target_id}", body=body, token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status != 200:
            return self.send_json(502, {"error": sb_message(result, "Could not update the account.")})
        updated = user_from_sb(result)
        _verified_cache["at"] = 0.0
        if "display_name" in data or "bio" in data:
            with _tracks_lock:
                tracks = read_tracks()
                if tracks is not None:
                    changed = False
                    for t in tracks:
                        if sync_artist_name(t, updated["username"], updated["display_name"]):
                            changed = True
                    if changed:
                        write_tracks(tracks)
        return self.send_json(200, {"user": updated})

    # ---------- API: profile ----------

    def api_update_profile(self, user):
        data = self.read_json(limit=MAX_UPLOAD_JSON)
        display_name = str(data.get("displayName") or "").strip()
        bio = str(data.get("bio") or "").strip()
        if len(display_name) > 50:
            return self.send_json(400, {"error": "Display name must be 50 characters or fewer."})
        if len(bio) > 300:
            return self.send_json(400, {"error": "Bio must be 300 characters or fewer."})
        # Fetch the fresh record so we keep fields we do not touch.
        status, err, fresh = self.get_target_user(user["id"])
        if status != 200:
            return self.send_json(502, {"error": err or "Could not load your account."})
        meta = dict(fresh.get("app_metadata") or {})
        umeta = dict(fresh.get("user_metadata") or {})
        umeta["display_name"] = display_name or user["username"]
        umeta["bio"] = bio
        avatar_base64 = data.get("avatarBase64")
        avatar_type = str(data.get("avatarType") or "")
        if avatar_base64:
            if avatar_type not in IMAGE_TYPES:
                return self.send_json(400, {"error": "Avatar must be a PNG, JPEG, WebP or GIF image."})
            try:
                raw = base64.b64decode(str(avatar_base64), validate=True)
            except (binascii.Error, ValueError):
                return self.send_json(400, {"error": "Avatar file is not valid."})
            if len(raw) > MAX_IMAGE_BYTES:
                return self.send_json(400, {"error": "Avatar must be 2 MB or smaller."})
            if not storage_upload(AVATAR_BUCKET, user["id"], raw, avatar_type):
                return self.send_json(502, {"error": "Could not save your avatar in Supabase Storage."})
            umeta["avatar_updated"] = int(time.time())
        elif data.get("removeAvatar"):
            storage_delete(AVATAR_BUCKET, user["id"])
            umeta["avatar_updated"] = 0
        status, result = sb_request(
            "PUT",
            f"/auth/v1/admin/users/{user['id']}",
            body={"user_metadata": umeta, "app_metadata": meta},
            token=SB_SERVICE,
            apikey=SB_SERVICE,
        )
        if status != 200:
            return self.send_json(502, {"error": sb_message(result, "Could not save your profile.")})
        updated = user_from_sb(result)
        # Keep the artist name on existing tracks in sync with the display name.
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is not None:
                changed = False
                for t in tracks:
                    if sync_artist_name(t, user["username"], updated["display_name"]):
                        changed = True
                if changed:
                    write_tracks(tracks)
        return self.send_json(200, {"user": updated})

    def api_change_username(self, user):
        data = self.read_json()
        new_username = str(data.get("username") or "").strip()
        if user["role"] == "admin":
            if not ADMIN_USERNAME_RE.fullmatch(new_username):
                return self.send_json(400, {"error": "Username must be 2 to 24 letters, numbers or _."})
        elif not USERNAME_RE.fullmatch(new_username):
            return self.send_json(400, {"error": "Username must be 3 to 24 letters, numbers or _."})
        if new_username.lower() == user["username"].lower():
            return self.send_json(200, {"user": user})
        status, err, fresh = self.get_target_user(user["id"])
        if status != 200:
            return self.send_json(502, {"error": err or "Could not load your account."})
        status, listing = sb_request(
            "GET", "/auth/v1/admin/users?per_page=1000", token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status != 200:
            return self.send_json(502, {"error": "Could not check the username."})
        for u in listing.get("users") or []:
            if u.get("id") == user["id"]:
                continue
            info = user_from_sb(u)
            if info["username"].lower() == new_username.lower():
                return self.send_json(400, {"error": "That username is taken."})
        umeta = dict(fresh.get("user_metadata") or {})
        meta = dict(fresh.get("app_metadata") or {})
        old_username = user["username"]
        umeta["username"] = new_username
        meta["username"] = new_username
        body = {"user_metadata": umeta, "app_metadata": meta}
        existing_email = (fresh.get("email") or "").lower()
        if existing_email.endswith("@" + EMAIL_DOMAIN.lower()):
            # Normal accounts log in with username@nightwave.local; keep that in step.
            body["email"] = username_to_email(new_username)
        status, result = sb_request(
            "PUT",
            f"/auth/v1/admin/users/{user['id']}",
            body=body,
            token=SB_SERVICE,
            apikey=SB_SERVICE,
        )
        if status != 200:
            if status == 0:
                return self.send_json(502, {"error": "Cannot reach Supabase."})
            msg = sb_message(result, "").lower()
            if "already" in msg or "registered" in msg or "exists" in msg:
                return self.send_json(400, {"error": "That username is taken."})
            return self.send_json(502, {"error": sb_message(result, "Could not change the username.")})
        # Tracks follow the account: update the artist name on the tracks and playlists.
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is not None:
                changed = False
                for t in tracks:
                    t_changed = False
                    if t.get("artist") == old_username:
                        t["artist"] = new_username
                        t_changed = True
                    for a in t.get("artists") or []:
                        if isinstance(a, dict) and a.get("username") == old_username:
                            a["username"] = new_username
                            t_changed = True
                    if t_changed:
                        changed = True
                if changed:
                    write_tracks(tracks)
            playlists = read_playlists()
            pl_changed = False
            for p in playlists:
                if p.get("ownerUsername") == old_username:
                    p["ownerUsername"] = new_username
                    pl_changed = True
            if pl_changed:
                write_doc(PLAYLISTS_KEY, playlists)
        return self.send_json(200, {"user": user_from_sb(result)})

    def api_change_password(self, user):
        data = self.read_json()
        current = str(data.get("currentPassword") or "")
        new = str(data.get("newPassword") or "")
        if not current or not new:
            return self.send_json(400, {"error": "Enter your current password and a new password."})
        if len(new) < 6:
            return self.send_json(400, {"error": "New password must have at least 6 characters."})
        if len(new) > 100:
            return self.send_json(400, {"error": "New password is too long."})
        status, result = sb_request(
            "POST",
            "/auth/v1/token?grant_type=password",
            body={"email": username_to_email(user["username"]), "password": current},
        )
        if status != 200 or not result.get("access_token"):
            return self.send_json(401, {"error": "Current password is wrong."})
        status, result = sb_request(
            "PUT", "/auth/v1/user", body={"password": new}, token=result["access_token"]
        )
        if status != 200:
            return self.send_json(502, {"error": sb_message(result, "Could not change the password.")})
        return self.send_json(200, {"ok": True})

    # ---------- API: tracks ----------

    def api_create_track(self, user):
        data = self.read_json(limit=MAX_UPLOAD_JSON)
        title = str(data.get("title") or "").strip()
        genre = str(data.get("genre") or "").strip() or "Other"
        lyrics = str(data.get("lyrics") or "").strip()
        audio_base64 = data.get("audioBase64")
        audio_type = str(data.get("audioType") or "")
        if not title:
            return self.send_json(400, {"error": "Enter a track title."})
        if len(title) > 100:
            return self.send_json(400, {"error": "Title must be 100 characters or fewer."})
        if len(genre) > 40:
            return self.send_json(400, {"error": "Genre must be 40 characters or fewer."})
        if len(lyrics) > MAX_LYRICS:
            return self.send_json(400, {"error": "Lyrics must be 10,000 characters or fewer."})
        if audio_type not in AUDIO_TYPES:
            return self.send_json(
                400, {"error": "Audio must be a WAV, MP3, M4A, OGG, WebM or FLAC file."}
            )
        if not audio_base64:
            return self.send_json(400, {"error": "Choose an audio file to upload."})
        try:
            audio = base64.b64decode(str(audio_base64), validate=True)
        except (binascii.Error, ValueError):
            return self.send_json(400, {"error": "Audio file is not valid."})
        if len(audio) > MAX_AUDIO_BYTES:
            return self.send_json(400, {"error": "Audio file must be 50 MB or smaller."})
        cover_type = str(data.get("coverType") or "")
        cover = b""
        if data.get("coverBase64"):
            if cover_type not in IMAGE_TYPES:
                return self.send_json(400, {"error": "Cover must be a PNG, JPEG, WebP or GIF image."})
            try:
                cover = base64.b64decode(str(data["coverBase64"]), validate=True)
            except (binascii.Error, ValueError):
                return self.send_json(400, {"error": "Cover image is not valid."})
            if len(cover) > MAX_IMAGE_BYTES:
                return self.send_json(400, {"error": "Cover image must be 2 MB or smaller."})

        album = None
        album_id = str(data.get("albumId") or "").strip()
        if album_id:
            album = next((a for a in read_albums() if a.get("id") == album_id), None)
            if not album:
                return self.send_json(400, {"error": "That album was not found."})
            if album.get("artist") != user["username"] and user["role"] != "admin":
                return self.send_json(403, {"error": "You can only add tracks to your own albums."})

        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            track_id = secrets.token_hex(6)
            ext = AUDIO_TYPES[audio_type]
            audio_path = f"tracks/{track_id}{ext}"
            if not storage_upload(MUSIC_BUCKET, audio_path, audio, audio_type):
                return self.send_json(502, {"error": "Could not upload the audio to Supabase Storage."})
            cover_path = None
            if cover:
                cover_path = f"covers/{track_id}{IMAGE_TYPES[cover_type]}"
                if not storage_upload(MUSIC_BUCKET, cover_path, cover, cover_type):
                    storage_delete(MUSIC_BUCKET, audio_path)
                    return self.send_json(502, {"error": "Could not upload the cover to Supabase Storage."})
            track = {
                "id": track_id,
                "title": title,
                "artist": user["username"],
                "artistName": user.get("display_name") or user["username"],
                "artists": [{"username": user["username"], "name": user.get("display_name") or user["username"]}],
                "albumId": album["id"] if album else "",
                "albumName": (album.get("name") or "") if album else "",
                "genre": genre,
                "lyrics": lyrics,
                "cover": GRADIENTS[secrets.randbelow(len(GRADIENTS))],
                "coverPath": cover_path,
                "audioPath": audio_path,
                "audioType": audio_type,
                "duration": wav_duration(audio) if audio_type.endswith("wav") else 0,
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            tracks.append(track)
            if not write_tracks(tracks):
                storage_delete(MUSIC_BUCKET, audio_path)
                if cover_path:
                    storage_delete(MUSIC_BUCKET, cover_path)
                return self.send_json(502, {"error": "Could not save the track list in Supabase Storage."})
        return self.send_json(201, {"track": public_track(track, user)})

    def api_delete_track(self, user, track_id):
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            track = next((t for t in tracks if t["id"] == track_id), None)
            if not track:
                return self.send_json(404, {"error": "Track not found."})
            if not is_track_artist(track, user["username"]) and user["role"] != "admin":
                return self.send_json(403, {"error": "You can only delete your own tracks."})
            tracks = [t for t in tracks if t["id"] != track_id]
            if not write_tracks(tracks):
                return self.send_json(502, {"error": "Could not save the track list in Supabase Storage."})
            likes = read_likes()
            likes_changed = False
            for uid, ids in list(likes.items()):
                if track_id in ids:
                    likes[uid] = [i for i in ids if i != track_id]
                    if not likes[uid]:
                        likes.pop(uid)
                    likes_changed = True
            if likes_changed:
                write_doc(LIKES_KEY, likes)
            playlists = read_playlists()
            pl_changed = False
            for p in playlists:
                if track_id in (p.get("trackIds") or []):
                    p["trackIds"] = [i for i in p["trackIds"] if i != track_id]
                    pl_changed = True
            if pl_changed:
                write_doc(PLAYLISTS_KEY, playlists)
        storage_delete(MUSIC_BUCKET, track["audioPath"])
        if track.get("coverPath"):
            storage_delete(MUSIC_BUCKET, track["coverPath"])
        return self.send_json(200, {"ok": True})


    # ---------- API: albums ----------

    def api_create_album(self, user):
        data = self.read_json()
        name = str(data.get("name") or "").strip()
        if not name:
            return self.send_json(400, {"error": "Enter an album name."})
        if len(name) > 60:
            return self.send_json(400, {"error": "Album name must be 60 characters or fewer."})
        with _tracks_lock:
            albums = read_albums()
            if any(
                a.get("artist") == user["username"] and (a.get("name") or "").lower() == name.lower()
                for a in albums
            ):
                return self.send_json(400, {"error": "You already have an album with that name."})
            album = {
                "id": secrets.token_hex(6),
                "name": name,
                "artist": user["username"],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            albums.append(album)
            if not write_albums(albums):
                return self.send_json(502, {"error": "Could not save the album."})
        return self.send_json(201, {"album": album})

    def api_delete_album(self, user, album_id):
        with _tracks_lock:
            albums = read_albums()
            album = next((a for a in albums if a.get("id") == album_id), None)
            if not album:
                return self.send_json(404, {"error": "Album not found."})
            if album.get("artist") != user["username"] and user["role"] != "admin":
                return self.send_json(403, {"error": "You can only delete your own albums."})
            albums = [a for a in albums if a.get("id") != album_id]
            if not write_albums(albums):
                return self.send_json(502, {"error": "Could not save the album list."})
            tracks = read_tracks()
            if tracks is not None:
                changed = False
                for t in tracks:
                    if t.get("albumId") == album_id:
                        t["albumId"] = ""
                        t["albumName"] = ""
                        changed = True
                if changed:
                    write_tracks(tracks)
        return self.send_json(200, {"ok": True})

    # ---------- API: likes, stats, artist ----------

    def api_toggle_like(self, user, track_id):
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            if not any(t["id"] == track_id for t in tracks):
                return self.send_json(404, {"error": "Track not found."})
            likes = read_likes()
            mine = list(likes.get(user["id"]) or [])
            if track_id in mine:
                mine.remove(track_id)
                liked = False
            else:
                mine.append(track_id)
                liked = True
            if mine:
                likes[user["id"]] = mine
            else:
                likes.pop(user["id"], None)
            if not write_doc(LIKES_KEY, likes):
                return self.send_json(502, {"error": "Could not save your like."})
        return self.send_json(200, {"trackId": track_id, "liked": liked})

    def api_add_recent(self, user):
        data = self.read_json()
        track_id = str(data.get("trackId") or "").strip()
        if not track_id:
            return self.send_json(400, {"error": "Track not found."})
        with _tracks_lock:
            tracks = read_tracks() or []
            if not any(t["id"] == track_id for t in tracks):
                return self.send_json(404, {"error": "Track not found."})
            recent = read_doc(RECENT_KEY, {})
            if not isinstance(recent, dict):
                recent = {}
            mine = [i for i in (recent.get(user["id"]) or []) if i != track_id]
            mine.insert(0, track_id)
            recent[user["id"]] = mine[:40]
            if not write_doc(RECENT_KEY, recent):
                return self.send_json(502, {"error": "Could not save your recently played list."})
        return self.send_json(200, {"ok": True})

    def api_track_stats(self, track_id):
        data = self.read_json()
        event = str(data.get("event") or "")
        if event not in ("play", "complete"):
            return self.send_json(400, {"error": "Unknown event."})
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            track = next((t for t in tracks if t["id"] == track_id), None)
            if not track:
                return self.send_json(404, {"error": "Track not found."})
            key = "plays" if event == "play" else "completes"
            track[key] = int(track.get(key) or 0) + 1
            if not write_tracks(tracks):
                return self.send_json(502, {"error": "Could not save track stats."})
            return self.send_json(200, {"plays": track.get("plays") or 0, "completes": track.get("completes") or 0})

    def api_get_artist(self, viewer, username):
        with _tracks_lock:
            tracks = read_tracks() or []
            likes = read_likes()
        liked_ids = set(likes.get(viewer["id"]) or [])
        profile = {"username": username, "display_name": username, "bio": "", "avatar_url": None, "verified": False}
        status, data = sb_request(
            "GET", "/auth/v1/admin/users?per_page=1000", token=SB_SERVICE, apikey=SB_SERVICE
        )
        if status == 200:
            for u in data.get("users") or []:
                info = user_from_sb(u)
                if info["username"].lower() == username.lower():
                    profile = {
                        "username": info["username"],
                        "display_name": info["display_name"],
                        "bio": info["bio"],
                        "avatar_url": info["avatar_url"],
                        "verified": info.get("verified", False),
                    }
                    break
        verified = verified_usernames()
        counts = like_counts_of(likes)
        artist_tracks = [
            public_track(t, viewer, liked_ids, verified, counts)
            for t in tracks
            if is_track_artist(t, username)
        ]
        artist_albums = [
            a for a in read_albums() if (a.get("artist") or "").lower() == username.lower()
        ]
        return self.send_json(200, {"artist": profile, "tracks": artist_tracks, "albums": artist_albums})

    # ---------- API: edit track ----------

    def api_update_track(self, user, track_id):
        data = self.read_json(limit=MAX_UPLOAD_JSON)
        cover = None
        cover_type = ""
        if data.get("coverBase64"):
            cover_type = str(data.get("coverType") or "")
            if cover_type not in IMAGE_TYPES:
                return self.send_json(400, {"error": "Cover must be a PNG, JPEG, WebP or GIF image."})
            try:
                cover = base64.b64decode(str(data["coverBase64"]), validate=True)
            except (binascii.Error, ValueError):
                return self.send_json(400, {"error": "Cover image is not valid."})
            if len(cover) > MAX_IMAGE_BYTES:
                return self.send_json(400, {"error": "Cover image must be 2 MB or smaller."})
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            track = next((t for t in tracks if t["id"] == track_id), None)
            if not track:
                return self.send_json(404, {"error": "Track not found."})
            if not is_track_artist(track, user["username"]) and user["role"] != "admin":
                return self.send_json(403, {"error": "You can only edit your own tracks."})
            if ("artists" in data or "artist" in data) and user["role"] == "admin":
                # Admins can assign a track to one or more artist or admin accounts.
                if "artists" in data:
                    raw_list = data.get("artists")
                    if not isinstance(raw_list, list):
                        return self.send_json(400, {"error": "Artists must be a list of usernames."})
                    wanted = []
                    for name in raw_list:
                        name = str(name or "").strip()
                        if name and name.lower() not in [w.lower() for w in wanted]:
                            wanted.append(name)
                else:
                    single = str(data.get("artist") or "").strip()
                    wanted = [single] if single else []
                if not wanted:
                    return self.send_json(400, {"error": "Choose at least one artist."})
                if len(wanted) > 10:
                    return self.send_json(400, {"error": "A track can have up to 10 artists."})
                status, listing = sb_request(
                    "GET", "/auth/v1/admin/users?per_page=1000", token=SB_SERVICE, apikey=SB_SERVICE
                )
                if status != 200:
                    return self.send_json(502, {"error": sb_message(listing, "Could not load the accounts.")})
                accounts = {}
                for u in listing.get("users") or []:
                    info = user_from_sb(u)
                    accounts[info["username"].lower()] = info
                resolved = []
                for name in wanted:
                    info = accounts.get(name.lower())
                    if not info:
                        return self.send_json(404, {"error": "Artist account not found: " + name})
                    if info["role"] not in ("artist", "admin"):
                        return self.send_json(400, {"error": info["username"] + " is not an artist or admin account."})
                    resolved.append({"username": info["username"], "name": info["display_name"] or info["username"]})
                track["artists"] = resolved
                track["artist"] = resolved[0]["username"]
                track["artistName"] = resolved[0]["name"]
            if "albumId" in data:
                album_id = str(data.get("albumId") or "").strip()
                if album_id:
                    album = next((a for a in read_albums() if a.get("id") == album_id), None)
                    if not album:
                        return self.send_json(400, {"error": "That album was not found."})
                    if user["role"] != "admin" and album.get("artist") != user["username"]:
                        return self.send_json(403, {"error": "You can only add tracks to your own albums."})
                    track["albumId"] = album["id"]
                    track["albumName"] = album.get("name") or "Album"
                else:
                    track["albumId"] = ""
                    track["albumName"] = ""
            if "title" in data:
                title = str(data.get("title") or "").strip()
                if not title:
                    return self.send_json(400, {"error": "Enter a track title."})
                if len(title) > 100:
                    return self.send_json(400, {"error": "Title must be 100 characters or fewer."})
                track["title"] = title
            if "genre" in data:
                genre = str(data.get("genre") or "").strip() or "Other"
                if len(genre) > 40:
                    return self.send_json(400, {"error": "Genre must be 40 characters or fewer."})
                track["genre"] = genre
            if "lyrics" in data:
                lyrics = str(data.get("lyrics") or "").strip()
                if len(lyrics) > MAX_LYRICS:
                    return self.send_json(400, {"error": "Lyrics must be 10,000 characters or fewer."})
                track["lyrics"] = lyrics
            old_cover = track.get("coverPath")
            new_cover = old_cover
            if cover is not None:
                new_cover = f"covers/{track_id}{IMAGE_TYPES[cover_type]}"
                if not storage_upload(MUSIC_BUCKET, new_cover, cover, cover_type):
                    return self.send_json(502, {"error": "Could not upload the cover to Supabase Storage."})
            elif data.get("removeCover"):
                new_cover = None
            track["coverPath"] = new_cover
            if not write_tracks(tracks):
                return self.send_json(502, {"error": "Could not save the track list in Supabase Storage."})
            if old_cover and old_cover != new_cover:
                storage_delete(MUSIC_BUCKET, old_cover)
            likes = read_likes()
            liked_ids = set(likes.get(user["id"]) or [])
        return self.send_json(200, {"track": public_track(track, user, liked_ids)})

    # ---------- API: playlists ----------

    def api_create_playlist(self, user):
        data = self.read_json()
        name = str(data.get("name") or "").strip()
        if not name:
            return self.send_json(400, {"error": "Enter a playlist name."})
        if len(name) > 60:
            return self.send_json(400, {"error": "Playlist name must be 60 characters or fewer."})
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            playlists = read_playlists()
            playlist = {
                "id": secrets.token_hex(6),
                "ownerId": user["id"],
                "ownerUsername": user["username"],
                "name": name,
                "trackIds": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            playlists.append(playlist)
            if not write_doc(PLAYLISTS_KEY, playlists):
                return self.send_json(502, {"error": "Could not save the playlist."})
            likes = read_likes()
        liked_ids = set(likes.get(user["id"]) or [])
        return self.send_json(201, {"playlist": expand_playlist(playlist, tracks, user, liked_ids, verified_usernames(), like_counts_of(likes))})

    def api_update_playlist(self, user, playlist_id):
        data = self.read_json()
        with _tracks_lock:
            tracks = read_tracks()
            if tracks is None:
                return self.send_json(502, {"error": "Could not read tracks from Supabase Storage."})
            playlists = read_playlists()
            playlist = next((p for p in playlists if p.get("id") == playlist_id), None)
            if not playlist:
                return self.send_json(404, {"error": "Playlist not found."})
            if playlist.get("ownerId") != user["id"]:
                return self.send_json(403, {"error": "You can only change your own playlists."})
            if "name" in data:
                name = str(data.get("name") or "").strip()
                if not name:
                    return self.send_json(400, {"error": "Enter a playlist name."})
                if len(name) > 60:
                    return self.send_json(400, {"error": "Playlist name must be 60 characters or fewer."})
                playlist["name"] = name
            add_id = data.get("addTrackId")
            if add_id:
                if not any(t["id"] == add_id for t in tracks):
                    return self.send_json(404, {"error": "Track not found."})
                ids = playlist.setdefault("trackIds", [])
                if add_id not in ids:
                    ids.append(add_id)
            remove_id = data.get("removeTrackId")
            if remove_id:
                playlist["trackIds"] = [i for i in (playlist.get("trackIds") or []) if i != remove_id]
            if not write_doc(PLAYLISTS_KEY, playlists):
                return self.send_json(502, {"error": "Could not save the playlist."})
            likes = read_likes()
        liked_ids = set(likes.get(user["id"]) or [])
        return self.send_json(200, {"playlist": expand_playlist(playlist, tracks, user, liked_ids, verified_usernames(), like_counts_of(likes))})

    def api_delete_playlist(self, user, playlist_id):
        with _tracks_lock:
            playlists = read_playlists()
            playlist = next((p for p in playlists if p.get("id") == playlist_id), None)
            if not playlist:
                return self.send_json(404, {"error": "Playlist not found."})
            if playlist.get("ownerId") != user["id"]:
                return self.send_json(403, {"error": "You can only delete your own playlists."})
            playlists = [p for p in playlists if p.get("id") != playlist_id]
            if not write_doc(PLAYLISTS_KEY, playlists):
                return self.send_json(502, {"error": "Could not delete the playlist."})
        return self.send_json(200, {"ok": True})


def lan_addresses():
    """This computer's Wi-Fi/LAN addresses, so a TV or phone can open the site."""
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))
            ips.add(s.getsockname()[0])
        finally:
            s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"JCarlos server on http://{HOST}:{PORT}/", flush=True)
    if HOST in ("0.0.0.0", ""):
        for ip in lan_addresses():
            print(f"Open on your TV or phone (same Wi-Fi): http://{ip}:{PORT}/login.html", flush=True)
    if is_configured():
        print(f"Supabase: {SB_URL}", flush=True)
        bootstrap()
    else:
        print("Supabase is not configured yet: " + CONFIG_ERROR, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
