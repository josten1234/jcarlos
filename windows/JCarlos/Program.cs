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
            })();
            """;

        WebView2 web;
        NotifyIcon tray;
        SettingsForm settingsForm;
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
            SetupMenuBar();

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

        void SetupMenuBar()
        {
            var strip = new MenuStrip();

            var appItem = new ToolStripMenuItem("JCarlos");
            var settingsItem = new ToolStripMenuItem("Settings…");
            settingsItem.ShortcutKeys = Keys.Control | Keys.Oemcomma;
            settingsItem.Click += (s, e) => OpenSettings();
            appItem.DropDownItems.Add(settingsItem);
            appItem.DropDownItems.Add(new ToolStripSeparator());
            appItem.DropDownItems.Add("Exit", null, (s, e) => { exiting = true; tray.Visible = false; Close(); });

            var playbackItem = new ToolStripMenuItem("Playback");
            var pp = new ToolStripMenuItem("Play / Pause", null, (s, e) => TogglePlayPause());
            pp.ShortcutKeys = Keys.Control | Keys.Space;
            var nx = new ToolStripMenuItem("Next Track", null, (s, e) => NextTrack());
            nx.ShortcutKeys = Keys.Control | Keys.Right;
            var pv = new ToolStripMenuItem("Previous Track", null, (s, e) => PreviousTrack());
            pv.ShortcutKeys = Keys.Control | Keys.Left;
            playbackItem.DropDownItems.AddRange(new ToolStripItem[] { pp, nx, pv });

            var viewItem = new ToolStripMenuItem("View");
            var reload = new ToolStripMenuItem("Reload", null, (s, e) => ReloadPage());
            reload.ShortcutKeys = Keys.Control | Keys.R;
            var back = new ToolStripMenuItem("Back", null, (s, e) => GoBack());
            back.ShortcutKeys = Keys.Alt | Keys.Left;
            var fwd = new ToolStripMenuItem("Forward", null, (s, e) => GoForward());
            fwd.ShortcutKeys = Keys.Alt | Keys.Right;
            viewItem.DropDownItems.AddRange(new ToolStripItem[] { reload, back, fwd });

            strip.Items.AddRange(new ToolStripItem[] { appItem, playbackItem, viewItem });
            MainMenuStrip = strip;
            Controls.Add(strip);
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

        // ---------- Settings ----------

        public void OpenSettings()
        {
            if (settingsForm == null || settingsForm.IsDisposed)
                settingsForm = new SettingsForm(this);
            settingsForm.Show();
            settingsForm.Activate();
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

        async void AutoCheckUpdates()
        {
            if (!AppSettings.Data.AutoUpdateCheck) return;
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (now - AppSettings.Data.LastUpdateCheckUnix < 24 * 3600) return;
            AppSettings.Data.LastUpdateCheckUnix = now;
            AppSettings.Save();
            var r = await FetchLatestAsync();
            if (!r.Ok || !r.Available) return;
            if (AppSettings.Data.SkippedVersion == r.Version) return;
            var ans = MessageBox.Show(this,
                "JCarlos " + r.Version + " is available. You have version " + Program.CurrentVersion +
                ". Update now and the app will restart by itself.",
                "JCarlos", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (ans == DialogResult.Yes)
            {
                var err = await InstallUpdateAsync(r.Url, null);
                if (err != null) MessageBox.Show(this, err, "JCarlos");
            }
            else
            {
                AppSettings.Data.SkippedVersion = r.Version;
                AppSettings.Save();
            }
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
                var targetExe = Process.GetCurrentProcess().MainModule.FileName;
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
                var scriptText =
                    "@echo off\r\n" +
                    "ping -n 3 127.0.0.1 >nul\r\n" +
                    "copy /y \"" + newExe + "\" \"" + targetExe + "\" >nul 2>&1\r\n" +
                    "start \"\" \"" + targetExe + "\"\r\n";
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

    public class SettingsForm : Form
    {
        readonly MainForm owner;
        Label statusLabel;
        CheckBox autoBox;
        CheckBox rememberBox;
        Button checkBtn;
        Button updateBtn;

        public SettingsForm(MainForm owner)
        {
            this.owner = owner;
            Text = "Settings";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size(430, 320);
            Font = new Font("Segoe UI", 9F);

            var verLabel = new Label { Left = 20, Top = 18, AutoSize = true, Text = "JCarlos version " + Program.CurrentVersion };
            var h1 = new Label { Left = 20, Top = 48, AutoSize = true, Text = "Updates", Font = new Font("Segoe UI", 9F, FontStyle.Bold) };
            autoBox = new CheckBox
            {
                Left = 20,
                Top = 74,
                AutoSize = true,
                Text = "Check for updates automatically",
                Checked = AppSettings.Data.AutoUpdateCheck,
            };
            autoBox.CheckedChanged += (s, e) =>
            {
                AppSettings.Data.AutoUpdateCheck = autoBox.Checked;
                AppSettings.Save();
            };
            checkBtn = new Button { Left = 20, Top = 106, Size = new Size(150, 28), Text = "Check for Updates" };
            checkBtn.Click += async (s, e) => await CheckAsync();
            statusLabel = new Label { Left = 20, Top = 144, Size = new Size(390, 42), Text = "", ForeColor = SystemColors.GrayText };
            updateBtn = new Button { Left = 20, Top = 190, Size = new Size(120, 28), Text = "Update Now", Visible = false };
            updateBtn.Click += async (s, e) => await UpdateNowAsync();
            var sep = new Label { Left = 20, Top = 230, Size = new Size(390, 2), BorderStyle = BorderStyle.Fixed3D };
            var h2 = new Label { Left = 20, Top = 244, AutoSize = true, Text = "Playback", Font = new Font("Segoe UI", 9F, FontStyle.Bold) };
            rememberBox = new CheckBox
            {
                Left = 20,
                Top = 272,
                AutoSize = true,
                Text = "Remember the last played track",
                Checked = AppSettings.Data.RememberTrack,
            };
            rememberBox.CheckedChanged += (s, e) =>
            {
                AppSettings.Data.RememberTrack = rememberBox.Checked;
                AppSettings.Save();
            };

            Controls.AddRange(new Control[] { verLabel, h1, autoBox, checkBtn, statusLabel, updateBtn, sep, h2, rememberBox });
        }

        async Task CheckAsync()
        {
            statusLabel.Text = "Checking for updates…";
            updateBtn.Visible = false;
            checkBtn.Enabled = false;
            var r = await owner.FetchLatestAsync();
            checkBtn.Enabled = true;
            if (!r.Ok)
            {
                statusLabel.Text = "Could not check for updates. Check your internet and try again.";
                return;
            }
            if (r.Available)
            {
                statusLabel.Text = "JCarlos " + r.Version + " is available. You have version " + Program.CurrentVersion + ".";
                updateBtn.Visible = true;
                updateBtn.Enabled = true;
            }
            else
            {
                statusLabel.Text = "JCarlos is up to date. You have version " + Program.CurrentVersion + ".";
            }
        }

        async Task UpdateNowAsync()
        {
            if (string.IsNullOrEmpty(owner.LatestDownloadUrl)) return;
            updateBtn.Enabled = false;
            statusLabel.Text = "Downloading and installing the update…";
            var err = await owner.InstallUpdateAsync(owner.LatestDownloadUrl, msg => statusLabel.Text = msg);
            if (err != null)
            {
                statusLabel.Text = err;
                updateBtn.Enabled = true;
            }
        }
    }
}
