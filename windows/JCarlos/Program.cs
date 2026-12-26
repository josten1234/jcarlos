using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace JCarlos
{
    // Saved login for the app: encrypted with Windows protected storage (DPAPI), per Windows user.
    static class SavedLogin
    {
        [StructLayout(LayoutKind.Sequential)]
        struct DATA_BLOB { public int cbData; public IntPtr pbData; }

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool CryptProtectData(ref DATA_BLOB pDataIn, string szDataDescr, IntPtr pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, out DATA_BLOB pDataOut);
        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool CryptUnprotectData(ref DATA_BLOB pDataIn, IntPtr ppszDataDescr, IntPtr pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, out DATA_BLOB pDataOut);
        [DllImport("kernel32.dll")]
        static extern IntPtr LocalFree(IntPtr hMem);

        static string FilePath
        {
            get
            {
                var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JCarlos");
                Directory.CreateDirectory(dir);
                return Path.Combine(dir, "saved-login.bin");
            }
        }

        public static void Save(string username, string password)
        {
            try
            {
                var bytes = System.Text.Encoding.UTF8.GetBytes(username + "\n" + password);
                var input = new DATA_BLOB { cbData = bytes.Length, pbData = Marshal.AllocHGlobal(bytes.Length) };
                Marshal.Copy(bytes, 0, input.pbData, bytes.Length);
                try
                {
                    if (!CryptProtectData(ref input, "JCarlos login", IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, out var output)) return;
                    try
                    {
                        var enc = new byte[output.cbData];
                        Marshal.Copy(output.pbData, enc, 0, output.cbData);
                        File.WriteAllBytes(FilePath, enc);
                    }
                    finally { LocalFree(output.pbData); }
                }
                finally { Marshal.FreeHGlobal(input.pbData); }
            }
            catch { }
        }

        public static void Clear()
        {
            try
            {
                if (File.Exists(FilePath)) File.Delete(FilePath);
            }
            catch { }
        }

        public static string[] Load()
        {
            try
            {
                var path = FilePath;
                if (!File.Exists(path)) return null;
                var enc = File.ReadAllBytes(path);
                if (enc.Length == 0) return null;
                var input = new DATA_BLOB { cbData = enc.Length, pbData = Marshal.AllocHGlobal(enc.Length) };
                Marshal.Copy(enc, 0, input.pbData, enc.Length);
                try
                {
                    if (!CryptUnprotectData(ref input, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, out var output)) return null;
                    try
                    {
                        var bytes = new byte[output.cbData];
                        Marshal.Copy(output.pbData, bytes, 0, output.cbData);
                        var text = System.Text.Encoding.UTF8.GetString(bytes);
                        var idx = text.IndexOf('\n');
                        if (idx <= 0) return null;
                        return new[] { text.Substring(0, idx), text.Substring(idx + 1) };
                    }
                    finally { LocalFree(output.pbData); }
                }
                finally { Marshal.FreeHGlobal(input.pbData); }
            }
            catch { return null; }
        }
    }

    static class Program
    {
        public const string SiteUrl = "https://jcarlos-i1l3.onrender.com/";
        public const string SiteHost = "jcarlos-i1l3.onrender.com";
        public const string ReleasesUrl = "https://api.github.com/repos/josten1234/jcarlos/releases?per_page=20";
        public const string UpdateAssetName = "JCarlos-win.zip";
        public static string CurrentVersion = "0.0.0";

        [STAThread]
        static void Main()
        {
            Application.SetHighDpiMode(HighDpiMode.SystemAware);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var info = Assembly.GetEntryAssembly()?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0";
            CurrentVersion = info.Split('+')[0].Trim();

            // Only one copy of the app runs. Starting it again shows the open window.
            bool createdNew;
            using (var mutex = new Mutex(true, "JCarlosAppMutex", out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        using (var ev = EventWaitHandle.OpenExisting("JCarlosShowEvent"))
                            ev.Set();
                    }
                    catch { }
                    return;
                }
                var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "JCarlosShowEvent");
                Application.Run(new MainForm(showEvent));
            }
        }

        public static bool IsNewer(string a, string b)
        {
            var x = ParseVer(a);
            var y = ParseVer(b);
            var n = Math.Max(x.Length, y.Length);
            for (var i = 0; i < n; i++)
            {
                var l = i < x.Length ? x[i] : 0;
                var r = i < y.Length ? y[i] : 0;
                if (l != r) return l > r;
            }
            return false;
        }

        static int[] ParseVer(string s)
        {
            return (s ?? "").Split('.').Select(p => int.TryParse(p, out var v) ? v : 0).ToArray();
        }
    }

    public class SettingsData
    {
        public bool AutoUpdateCheck { get; set; } = true;
        public bool RememberTrack { get; set; } = true;
        public string LastTrack { get; set; } = "";
        public string SkippedVersion { get; set; } = "";
        public long LastUpdateCheckUnix { get; set; } = 0;
    }

    public static class AppSettings
    {
        static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "JCarlos");
        static readonly string FilePath = Path.Combine(Dir, "settings.json");
        public static SettingsData Data { get; private set; } = new SettingsData();

        static AppSettings()
        {
            try
            {
                if (File.Exists(FilePath))
                    Data = JsonSerializer.Deserialize<SettingsData>(File.ReadAllText(FilePath)) ?? new SettingsData();
            }
            catch { }
        }

        public static void Save()
        {
            try
            {
                Directory.CreateDirectory(Dir);
                File.WriteAllText(FilePath, JsonSerializer.Serialize(Data, new JsonSerializerOptions { WriteIndented = true }));
            }
            catch { }
        }
    }

    public class UpdateCheckResult
    {
        public bool Ok;
        public bool Available;
        public string Version;
        public string Url;
    }

    public class MainForm : Form
    {
        [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        const int WM_HOTKEY = 0x0312;
        const uint MOD_NOREPEAT = 0x4000;
        const uint VK_MEDIA_NEXT = 0xB0, VK_MEDIA_PREV = 0xB1, VK_MEDIA_PLAY_PAUSE = 0xB3;

        const string BridgeScript = """
            (function () {
              function read() {
                try {
                  var a = document.getElementById('audio');
                  var t = document.getElementById('playerTitle');
                  var ar = document.getElementById('playerArtist');
                  var cover = document.getElementById('playerCover');
                  var hasPlayer = !!(a && t);
                  var playing = !!(hasPlayer && !a.paused && !a.ended && a.readyState > 2);
                  var title = (hasPlayer && t.textContent) ? t.textContent : '';
                  var artist = (hasPlayer && ar && ar.textContent) ? ar.textContent : '';
                  var pos = (hasPlayer && isFinite(a.currentTime)) ? a.currentTime : 0;
                  var dur = (hasPlayer && isFinite(a.duration)) ? a.duration : 0;
                  var coverUrl = '';
                  if (cover) {
                    var m = /url\(["']?([^"')]+)["']?\)/.exec(cover.style.backgroundImage || '');
                    if (m) coverUrl = m[1];
                  }
                  var id = new URLSearchParams(location.search).get('track') || '';
                  var state = { hasPlayer: hasPlayer, playing: playing, title: title, artist: artist, pos: pos, dur: dur, coverUrl: coverUrl, id: id };
                  if (window.chrome && window.chrome.webview) {
                    window.chrome.webview.postMessage(state);
                  }
                } catch (e) {}
              }
              setInterval(read, 1000);
              setTimeout(read, 400);
              window.__jc = {
                toggle: function () { var b = document.getElementById('playBtn'); if (b) b.click(); },
                next: function () { var b = document.getElementById('nextBtn'); if (b) b.click(); },
                prev: function () { var b = document.getElementById('prevBtn'); if (b) b.click(); },
                seek: function (sec) { var a = document.getElementById('audio'); if (a && isFinite(sec)) { a.currentTime = sec; } }
              };
              window.__jcUpdatePrompt = function (version, current) {
                try {
                  var old = document.getElementById('jcUpdateToast');
                  if (old) old.remove();
                  var box = document.createElement('div');
                  box.id = 'jcUpdateToast';
                  box.setAttribute('role', 'dialog');
                  box.setAttribute('aria-label', 'Update available');
                  box.style.cssText = 'position:fixed;right:16px;bottom:104px;z-index:60;width:min(340px,calc(100vw - 32px));background:var(--card,#171425);color:var(--text,#f2eefc);border:1px solid var(--line,#2e2942);border-radius:16px;padding:16px 16px 14px;box-shadow:0 18px 44px rgba(0,0,0,.45);font-family:inherit;';
                  var h = document.createElement('p');
                  h.textContent = 'Update available';
                  h.style.cssText = 'margin:0 0 4px;font-weight:700;font-size:1rem;';
                  var t = document.createElement('p');
                  t.textContent = 'JCarlos ' + version + ' is ready. You have version ' + current + '.';
                  t.style.cssText = 'margin:0 0 12px;font-size:.88rem;line-height:1.45;opacity:.8;';
                  var row = document.createElement('div');
                  row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;';
                  var later = document.createElement('button');
                  later.type = 'button';
                  later.textContent = 'Later';
                  later.style.cssText = 'border:1px solid var(--line,#2e2942);background:transparent;color:var(--text,#f2eefc);border-radius:999px;padding:8px 14px;font:inherit;font-size:.85rem;cursor:pointer;';
                  var now = document.createElement('button');
                  now.type = 'button';
                  now.textContent = 'Update now';
                  now.style.cssText = 'border:0;background:linear-gradient(120deg,var(--accent,#b388ff),var(--accent-2,#ffb86b));color:var(--ink,#140f1e);border-radius:999px;padding:8px 16px;font:inherit;font-size:.85rem;font-weight:600;cursor:pointer;';
                  function send(msg) {
                    try {
                      if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(msg);
                    } catch (e) {}
                  }
                  later.addEventListener('click', function () { box.remove(); });
                  now.addEventListener('click', function () {
                    // The app asks for confirmation before it downloads and installs.
                    now.disabled = true;
                    send({ action: 'installUpdate' });
                    setTimeout(function () { now.disabled = false; }, 1500);
                  });
                  row.appendChild(later);
                  row.appendChild(now);
                  box.appendChild(h);
                  box.appendChild(t);
                  box.appendChild(row);
                  document.body.appendChild(box);
                } catch (e) {}
              };
            })();
            """;

        WebView2 web;
        NotifyIcon tray;
        bool initialized;
        bool exiting;
        bool hasTrack;
        bool playing;
        string title = "";
        string artist = "";
        string coverUrl = "";
        string trackId = "";
        double dur;
        double pos;
        Windows.Media.Playback.MediaPlayer smtcPlayer;

        public string LatestVersion;
        public string LatestDownloadUrl;

        public MainForm(EventWaitHandle showEvent)
        {
            Text = "JCarlos";
            Width = 1220;
            Height = 820;
            MinimumSize = new Size(880, 580);
            StartPosition = FormStartPosition.CenterScreen;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            web = new WebView2 { Dock = DockStyle.Fill };
            Controls.Add(web);

            SetupTray();
            Shown += async (s, e) => await InitAsync();
            FormClosing += OnFormClosing;

            // Another launch of JCarlos asks this window to come to the front.
            var waiter = new System.Threading.Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        if (!showEvent.WaitOne()) break;
                        if (!IsDisposed) BeginInvoke(new Action(ShowApp));
                    }
                    catch { break; }
                }
            });
            waiter.IsBackground = true;
            waiter.Start();
        }

        void SetupTray()
        {
            tray = new NotifyIcon { Text = "JCarlos" };
            try { tray.Icon = Icon; } catch { tray.Icon = SystemIcons.Application; }
            var menu = new ContextMenuStrip();
            menu.Items.Add("Play / Pause", null, (s, e) => TogglePlayPause());
            menu.Items.Add("Next Track", null, (s, e) => NextTrack());
            menu.Items.Add("Previous Track", null, (s, e) => PreviousTrack());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Settings…", null, (s, e) => OpenSettings());
            menu.Items.Add("Show JCarlos", null, (s, e) => ShowApp());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, (s, e) => { exiting = true; tray.Visible = false; Close(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (s, e) => ShowApp();
            tray.Visible = true;
        }

        void ReloadPage() { if (initialized) web.CoreWebView2.Reload(); }
        void GoBack() { if (initialized && web.CoreWebView2.CanGoBack) web.CoreWebView2.GoBack(); }
        void GoForward() { if (initialized && web.CoreWebView2.CanGoForward) web.CoreWebView2.GoForward(); }

        void ShowApp()
        {
            Show();
            ShowInTaskbar = true;
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            BringToFront();
        }

        void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!exiting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                ShowInTaskbar = false;
                tray.ShowBalloonTip(2000, "JCarlos", "Still playing in the background. Double-click the tray icon to open.", ToolTipIcon.None);
            }
        }

        async Task InitAsync()
        {
            try
            {
                var dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JCarlos", "WebView2");
                var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
                await web.EnsureCoreWebView2Async(env);
            }
            catch
            {
                MessageBox.Show(
                    "JCarlos needs the Microsoft WebView2 Runtime. Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and open JCarlos again.",
                    "JCarlos", MessageBoxButtons.OK, MessageBoxIcon.Information);
                exiting = true;
                Close();
                return;
            }

            var c = web.CoreWebView2;
            await c.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript);
            c.WebMessageReceived += OnWebMessage;
            c.NewWindowRequested += (s, e) => { e.Handled = true; OpenExternal(e.Uri); };
            c.NavigationStarting += (s, e) =>
            {
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) return;
                if (u.Scheme == "about" || u.Scheme == "data" || u.Scheme == "blob") return;
                if (string.Equals(u.Host, Program.SiteHost, StringComparison.OrdinalIgnoreCase)) return;
                e.Cancel = true;
                OpenExternal(e.Uri);
            };

            var url = Program.SiteUrl;
            var s = AppSettings.Data;
            if (s.RememberTrack && !string.IsNullOrEmpty(s.LastTrack))
                url += "?track=" + Uri.EscapeDataString(s.LastTrack);
            c.Navigate(url);
            initialized = true;

            InitSmtc();
            _ = Task.Run(async () =>
            {
                await Task.Delay(4000);
                try { if (!IsDisposed) BeginInvoke(new Action(AutoCheckUpdates)); } catch { }
            });
        }

        void OpenExternal(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                var r = doc.RootElement;
                if (r.ValueKind != JsonValueKind.Object) return;
                if (r.TryGetProperty("action", out var act) && act.ValueKind == JsonValueKind.String)
                {
                    HandleAction(act.GetString(), r);
                    return;
                }
                var hasP = r.TryGetProperty("hasPlayer", out var v) && v.ValueKind == JsonValueKind.True;
                var play = r.TryGetProperty("playing", out v) && v.ValueKind == JsonValueKind.True;
                var t = r.TryGetProperty("title", out v) && v.ValueKind == JsonValueKind.String ? v.GetString() : "";
                var ar = r.TryGetProperty("artist", out v) && v.ValueKind == JsonValueKind.String ? v.GetString() : "";
                var cu = r.TryGetProperty("coverUrl", out v) && v.ValueKind == JsonValueKind.String ? v.GetString() : "";
                var id = r.TryGetProperty("id", out v) && v.ValueKind == JsonValueKind.String ? v.GetString() : "";
                double p = 0, d = 0;
                if (r.TryGetProperty("pos", out v)) v.TryGetDouble(out p);
                if (r.TryGetProperty("dur", out v)) v.TryGetDouble(out d);
                if (!IsDisposed)
                    BeginInvoke(new Action(() => ApplyState(hasP, play, t ?? "", ar ?? "", p, d, cu ?? "", id ?? "")));
            }
            catch { }
        }

        void ApplyState(bool hasPlayer, bool isPlaying, string newTitle, string newArtist, double newPos, double newDur, string newCover, string newId)
        {
            hasTrack = hasPlayer && !string.IsNullOrEmpty(newTitle) && newTitle != "No track selected";
            playing = isPlaying;
            title = newTitle;
            artist = newArtist;
            pos = newPos;
            dur = newDur;
            coverUrl = newCover;
            trackId = newId;
            if (!string.IsNullOrEmpty(newId) && AppSettings.Data.LastTrack != newId)
            {
                AppSettings.Data.LastTrack = newId;
                AppSettings.Save();
            }
            Text = hasTrack && playing ? "JCarlos — " + title : "JCarlos";
            UpdateSmtc();
        }

        // ---------- Commands from keys, tray, now-playing ----------

        public void TogglePlayPause() { RunJS("window.__jc && window.__jc.toggle()"); }
        public void NextTrack() { RunJS("window.__jc && window.__jc.next()"); }
        public void PreviousTrack() { RunJS("window.__jc && window.__jc.prev()"); }

        void RunJS(string js)
        {
            if (!initialized) return;
            try { web.CoreWebView2.ExecuteScriptAsync(js); } catch { }
        }

        void InitSmtc()
        {
            try
            {
                smtcPlayer = new Windows.Media.Playback.MediaPlayer();
                smtcPlayer.CommandManager.IsEnabled = false;
                var smtc = smtcPlayer.SystemMediaTransportControls;
                smtc.IsEnabled = true;
                smtc.IsPlayEnabled = true;
                smtc.IsPauseEnabled = true;
                smtc.IsNextEnabled = true;
                smtc.IsPreviousEnabled = true;
                smtc.ButtonPressed += (s, e) =>
                {
                    try
                    {
                        if (IsDisposed) return;
                        BeginInvoke(new Action(() =>
                        {
                            switch (e.Button)
                            {
                                case Windows.Media.SystemMediaTransportControlsButton.Play:
                                case Windows.Media.SystemMediaTransportControlsButton.Pause:
                                    TogglePlayPause();
                                    break;
                                case Windows.Media.SystemMediaTransportControlsButton.Next:
                                    NextTrack();
                                    break;
                                case Windows.Media.SystemMediaTransportControlsButton.Previous:
                                    PreviousTrack();
                                    break;
                            }
                        }));
                    }
                    catch { }
                };
            }
            catch { smtcPlayer = null; }
        }

        void UpdateSmtc()
        {
            if (smtcPlayer == null) return;
            try
            {
                var smtc = smtcPlayer.SystemMediaTransportControls;
                var up = smtc.DisplayUpdater;
                if (!hasTrack)
                {
                    up.ClearAll();
                    up.Update();
                    smtc.PlaybackStatus = Windows.Media.MediaPlaybackStatus.Stopped;
                    return;
                }
                up.Type = Windows.Media.MediaPlaybackType.Music;
                up.MusicProperties.Title = title;
                up.MusicProperties.Artist = artist;
                up.Update();
                smtc.PlaybackStatus = playing ? Windows.Media.MediaPlaybackStatus.Playing : Windows.Media.MediaPlaybackStatus.Paused;
            }
            catch { }
        }

        // ---------- Media keys ----------

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            RegisterHotKey(Handle, 1, MOD_NOREPEAT, VK_MEDIA_PLAY_PAUSE);
            RegisterHotKey(Handle, 2, MOD_NOREPEAT, VK_MEDIA_NEXT);
            RegisterHotKey(Handle, 3, MOD_NOREPEAT, VK_MEDIA_PREV);
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            UnregisterHotKey(Handle, 1);
            UnregisterHotKey(Handle, 2);
            UnregisterHotKey(Handle, 3);
            base.OnHandleDestroyed(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY)
            {
                var id = m.WParam.ToInt32();
                if (id == 1) TogglePlayPause();
                else if (id == 2) NextTrack();
                else if (id == 3) PreviousTrack();
            }
            base.WndProc(ref m);
        }

        // Keyboard shortcuts that the old menu bar had
        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == (Keys.Control | Keys.Oemcomma)) { OpenSettings(); return true; }
            if (keyData == (Keys.Control | Keys.R)) { ReloadPage(); return true; }
            if (keyData == (Keys.Alt | Keys.Left)) { GoBack(); return true; }
            if (keyData == (Keys.Alt | Keys.Right)) { GoForward(); return true; }
            if (keyData == (Keys.Control | Keys.Space)) { TogglePlayPause(); return true; }
            if (keyData == (Keys.Control | Keys.Right)) { NextTrack(); return true; }
            if (keyData == (Keys.Control | Keys.Left)) { PreviousTrack(); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        // ---------- Settings ----------

        public void OpenSettings()
        {
            ShowApp();
            if (!initialized) return;
            try { web.CoreWebView2.Navigate(Program.SiteUrl + "settings.html"); } catch { }
        }

        // ---------- Settings page bridge (app settings live on the website Settings page) ----------

        static bool TryGetBool(JsonElement r, string name, out bool value)
        {
            value = false;
            if (!r.TryGetProperty(name, out var v)) return false;
            if (v.ValueKind != JsonValueKind.True && v.ValueKind != JsonValueKind.False) return false;
            value = v.GetBoolean();
            return true;
        }

        void SendToPage(object message)
        {
            if (!initialized) return;
            try
            {
                web.CoreWebView2.ExecuteScriptAsync(
                    "window.__jcApp && window.__jcApp.onMessage(" + JsonSerializer.Serialize(message) + ")");
            }
            catch { }
        }

        void SendAppInfo()
        {
            SendToPage(new
            {
                type = "info",
                version = Program.CurrentVersion,
                autoUpdate = AppSettings.Data.AutoUpdateCheck,
            });
        }

        void SendStatus(string text, bool available = false, bool busy = false)
        {
            SendToPage(new { type = "updateStatus", text, available, busy });
        }

        void HandleAction(string action, JsonElement r)
        {
            switch (action)
            {
                case "getInfo":
                    SendAppInfo();
                    break;
                case "setAutoUpdate":
                    if (TryGetBool(r, "value", out var auto))
                    {
                        AppSettings.Data.AutoUpdateCheck = auto;
                        AppSettings.Save();
                        SendAppInfo();
                    }
                    break;
                case "setRememberTrack":
                    if (TryGetBool(r, "value", out var remember))
                    {
                        AppSettings.Data.RememberTrack = remember;
                        AppSettings.Save();
                    }
                    break;
                case "checkUpdate":
                    _ = CheckUpdateFromPageAsync();
                    break;
                case "getSavedLogin":
                    var saved = SavedLogin.Load();
                    if (saved != null)
                    {
                        try
                        {
                            web.CoreWebView2.ExecuteScriptAsync(
                                "window.__jcFillLogin && window.__jcFillLogin(" +
                                JsonSerializer.Serialize(saved[0]) + "," + JsonSerializer.Serialize(saved[1]) + ")");
                        }
                        catch { }
                    }
                    break;
                case "saveLogin":
                    var lu = r.TryGetProperty("username", out var uv) && uv.ValueKind == JsonValueKind.String ? uv.GetString() : "";
                    var lp = r.TryGetProperty("password", out var pwv) && pwv.ValueKind == JsonValueKind.String ? pwv.GetString() : "";
                    if (!string.IsNullOrEmpty(lu) && !string.IsNullOrEmpty(lp)) SavedLogin.Save(lu, lp);
                    break;
                case "forgetLogin":
                    SavedLogin.Clear();
                    break;
                case "laterUpdate":
                    break;
                case "installUpdate":
                    _ = InstallUpdateFromPageAsync();
                    break;
            }
        }

        async Task CheckUpdateFromPageAsync()
        {
            SendStatus("Checking for updates…", false, true);
            var r = await FetchLatestAsync();
            if (!r.Ok)
            {
                SendStatus("Could not check for updates. Check your internet and try again.");
                return;
            }
            if (r.Available)
                SendStatus("JCarlos " + r.Version + " is available. You have version " + Program.CurrentVersion + ".", true);
            else
                SendStatus("JCarlos is up to date. You have version " + Program.CurrentVersion + ".");
        }

        async Task InstallUpdateFromPageAsync()
        {
            // Never update on an accidental click: ask first, with No as the default.
            var ver = string.IsNullOrEmpty(LatestVersion) ? "the new version" : LatestVersion;
            var confirm = MessageBox.Show(this,
                "Update JCarlos to " + ver + " now?\n\nThe app will download the update and restart by itself.",
                "JCarlos", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
            if (confirm != DialogResult.Yes) return;
            if (string.IsNullOrEmpty(LatestDownloadUrl))
            {
                var r = await FetchLatestAsync();
                if (!r.Available)
                {
                    SendStatus("JCarlos is up to date. You have version " + Program.CurrentVersion + ".");
                    return;
                }
            }
            SendStatus("Downloading and installing the update…", false, true);
            var err = await InstallUpdateAsync(LatestDownloadUrl, msg => SendStatus(msg, false, true));
            if (err != null) SendStatus(err);
        }

        // ---------- Updates ----------

        public async Task<UpdateCheckResult> FetchLatestAsync()
        {
            try
            {
                using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
                http.DefaultRequestHeaders.UserAgent.ParseAdd("JCarlosApp");
                http.DefaultRequestHeaders.Accept.ParseAdd("application/json");
                var json = await http.GetStringAsync(Program.ReleasesUrl);
                using var doc = JsonDocument.Parse(json);
                string bestVer = null;
                string bestUrl = null;
                foreach (var rel in doc.RootElement.EnumerateArray())
                {
                    var tag = rel.TryGetProperty("tag_name", out var tv) && tv.ValueKind == JsonValueKind.String ? tv.GetString() : "";
                    var ver = tag != null && tag.StartsWith("v") ? tag.Substring(1) : tag;
                    if (!Program.IsNewer(ver, Program.CurrentVersion)) continue;
                    string url = null;
                    if (rel.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var a in assets.EnumerateArray())
                        {
                            if (a.TryGetProperty("name", out var nv) && nv.GetString() == Program.UpdateAssetName &&
                                a.TryGetProperty("browser_download_url", out var uv))
                                url = uv.GetString();
                        }
                    }
                    if (url == null) continue;
                    if (bestVer == null || Program.IsNewer(ver, bestVer))
                    {
                        bestVer = ver;
                        bestUrl = url;
                    }
                }
                LatestVersion = bestVer;
                LatestDownloadUrl = bestUrl;
                return new UpdateCheckResult
                {
                    Ok = true,
                    Available = bestVer != null,
                    Version = bestVer ?? Program.CurrentVersion,
                    Url = bestUrl,
                };
            }
            catch
            {
                return new UpdateCheckResult { Ok = false };
            }
        }

        void ShowUpdatePrompt(UpdateCheckResult r)
        {
            if (!initialized) return;
            try
            {
                web.CoreWebView2.ExecuteScriptAsync(
                    "window.__jcUpdatePrompt && window.__jcUpdatePrompt(" +
                    JsonSerializer.Serialize(r.Version ?? "") + "," +
                    JsonSerializer.Serialize(Program.CurrentVersion) + ")");
            }
            catch { }
        }

        async void AutoCheckUpdates()
        {
            if (!AppSettings.Data.AutoUpdateCheck) return;
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (now - AppSettings.Data.LastUpdateCheckUnix < 24 * 3600) return;
            AppSettings.Data.LastUpdateCheckUnix = now;
            AppSettings.Save();
            var r = await FetchLatestAsync();
            if (!r.Ok || !r.Available) return;
            // Only show a small popup. The user decides when to update.
            ShowUpdatePrompt(r);
        }

        public async Task<string> InstallUpdateAsync(string url, Action<string> progress)
        {
            try
            {
                var dir = Path.Combine(Path.GetTempPath(), "JCarlosUpdate-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(dir);
                var zipPath = Path.Combine(dir, "update.zip");
                using (var http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) })
                {
                    http.DefaultRequestHeaders.UserAgent.ParseAdd("JCarlosApp");
                    var bytes = await http.GetByteArrayAsync(url);
                    File.WriteAllBytes(zipPath, bytes);
                }
                progress?.Invoke("Installing the update…");
                var extract = Path.Combine(dir, "new");
                ZipFile.ExtractToDirectory(zipPath, extract);
                var newExe = Path.Combine(extract, "JCarlos.exe");
                if (!File.Exists(newExe)) return "The update file is not valid. Try again later.";
                var targetExe = Environment.ProcessPath;
                if (string.IsNullOrEmpty(targetExe)) targetExe = Process.GetCurrentProcess().MainModule.FileName;
                var targetDir = Path.GetDirectoryName(targetExe);
                try
                {
                    var probe = Path.Combine(targetDir, "jcarlos_write_test.tmp");
                    File.WriteAllText(probe, "x");
                    File.Delete(probe);
                }
                catch
                {
                    return "The update could not be installed. Move JCarlos.exe to a folder you can write to (for example Documents\\JCarlos) and try again.";
                }
                var script = Path.Combine(dir, "update.cmd");
                // Wait for the old app to close, retrying the copy until the file is not locked.
                var scriptText =
                    "@echo off\r\n" +
                    "setlocal\r\n" +
                    "set \"NEW=" + newExe + "\"\r\n" +
                    "set \"TARGET=" + targetExe + "\"\r\n" +
                    "for /L %%i in (1,1,60) do (\r\n" +
                    "  copy /y \"%NEW%\" \"%TARGET%\" >nul 2>&1\r\n" +
                    "  if not errorlevel 1 goto started\r\n" +
                    "  ping -n 2 127.0.0.1 >nul\r\n" +
                    ")\r\n" +
                    ":started\r\n" +
                    "start \"\" \"%TARGET%\"\r\n";
                File.WriteAllText(script, scriptText);
                Process.Start(new ProcessStartInfo("cmd.exe", "/c \"\"" + script + "\"\"")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden,
                });
                exiting = true;
                if (!IsDisposed) BeginInvoke(new Action(() =>
                {
                    tray.Visible = false;
                    Application.Exit();
                }));
                return null;
            }
            catch
            {
                return "The update download failed. Check your internet and try again.";
            }
        }
    }
}
