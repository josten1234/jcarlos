import Cocoa
import WebKit
import MediaPlayer

let siteURL = URL(string: "https://jcarlos-i1l3.onrender.com/")!
let repoReleases = URL(string: "https://api.github.com/repos/josten1234/jcarlos/releases?per_page=20")!
let updateAssetName = "JCarlos-mac.zip"

// ---------- Version helpers ----------

func versionParts(_ s: String) -> [Int] {
    return s.split(separator: ".").map { Int($0) ?? 0 }
}

func isNewerVersion(_ a: String, than b: String) -> Bool {
    let x = versionParts(a), y = versionParts(b)
    for i in 0..<max(x.count, y.count) {
        let l = i < x.count ? x[i] : 0
        let r = i < y.count ? y[i] : 0
        if l != r { return l > r }
    }
    return false
}

func currentVersion() -> String {
    return (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "0.0.0"
}

enum UpdateOutcome {
    case upToDate(String)   // current version
    case available(String)  // new version
    case failed
}

// Script injected into every page: reads the site player and sends its state to the app.
let bridgeScript = """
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
        var m = /url\\(["']?([^"')]+)["']?\\)/.exec(cover.style.backgroundImage || '');
        if (m) coverUrl = m[1];
      }
      var id = new URLSearchParams(location.search).get('track') || '';
      var state = { hasPlayer: hasPlayer, playing: playing, title: title, artist: artist, pos: pos, dur: dur, coverUrl: coverUrl, id: id };
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.player) {
        window.webkit.messageHandlers.player.postMessage(state);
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
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.player) window.webkit.messageHandlers.player.postMessage(msg);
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
"""

struct PlayerState {
    var hasPlayer = false
    var playing = false
    var title = ""
    var artist = ""
    var pos = 0.0
    var dur = 0.0
    var coverUrl = ""
    var id = ""
}

final class MessageBridge: NSObject, WKScriptMessageHandler {
    weak var delegate: AppDelegate?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if let action = body["action"] as? String {
            DispatchQueue.main.async { [weak self] in
                self?.delegate?.handleAppAction(action, body)
            }
            return
        }
        var s = PlayerState()
        s.hasPlayer = (body["hasPlayer"] as? Bool) ?? false
        s.playing = (body["playing"] as? Bool) ?? false
        s.title = (body["title"] as? String) ?? ""
        s.artist = (body["artist"] as? String) ?? ""
        s.pos = (body["pos"] as? Double) ?? 0
        s.dur = (body["dur"] as? Double) ?? 0
        s.coverUrl = (body["coverUrl"] as? String) ?? ""
        s.id = (body["id"] as? String) ?? ""
        DispatchQueue.main.async { [weak self] in
            self?.delegate?.apply(state: s)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var bridge: MessageBridge!
    var state = PlayerState()
    var artwork: NSImage?
    var artworkURL = ""
    var latestVersion: String?
    var latestDownloadURL: URL?

    // Settings open in the site's Settings page inside the app window.

    // ---------- App start ----------

    func applicationDidFinishLaunching(_ notification: Notification) {
        UserDefaults.standard.register(defaults: [
            "autoUpdateCheck": true,
            "rememberTrack": true,
        ])

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = []
        bridge = MessageBridge()
        bridge.delegate = self
        config.userContentController.add(bridge, name: "player")
        config.userContentController.addUserScript(
            WKUserScript(source: bridgeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        )

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true

        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        window.title = "JCarlos"
        window.minSize = NSSize(width: 860, height: 560)
        window.center()
        window.setFrameAutosaveName("JCarlosMainWindow")
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)

        setupNowPlaying()
        buildMenu()
        loadSite()
        NSApp.activate(ignoringOtherApps: true)

        DispatchQueue.main.asyncAfter(deadline: .now() + 4.0) { [weak self] in
            self?.autoCheckForUpdates()
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag && window != nil { window.makeKeyAndOrderFront(nil) }
        return true
    }

    func loadSite() {
        var url = siteURL
        // Continue with the last played track, like a music app remembers your place.
        if UserDefaults.standard.bool(forKey: "rememberTrack"),
           let last = UserDefaults.standard.string(forKey: "lastTrack"), !last.isEmpty,
           var comps = URLComponents(url: siteURL, resolvingAgainstBaseURL: false) {
            comps.queryItems = [URLQueryItem(name: "track", value: last)]
            if let u = comps.url { url = u }
        }
        webView.load(URLRequest(url: url))
    }

    // ---------- Web view rules ----------

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "about" || scheme == "blob" || scheme == "data" {
            decisionHandler(.allow)
            return
        }
        let host = url.host?.lowercased() ?? ""
        if host == siteURL.host?.lowercased() {
            decisionHandler(.allow)
            return
        }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    // ---------- Player control ----------

    func runJS(_ code: String) {
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(code, completionHandler: nil)
        }
    }

    func togglePlayPause() { runJS("window.__jc && window.__jc.toggle()") }
    func nextTrack() { runJS("window.__jc && window.__jc.next()") }
    func previousTrack() { runJS("window.__jc && window.__jc.prev()") }
    func seek(to seconds: Double) {
        runJS("window.__jc && window.__jc.seek(\(seconds))")
    }

    func setupNowPlaying() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.togglePlayPause() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.togglePlayPause() }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.togglePlayPause() }
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.nextTrack() }
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.previousTrack() }
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            DispatchQueue.main.async { self?.seek(to: e.positionTime) }
            return .success
        }
    }

    func apply(state s: PlayerState) {
        state = s
        if !s.id.isEmpty {
            UserDefaults.standard.set(s.id, forKey: "lastTrack")
        }
        let hasTrack = s.hasPlayer && !s.title.isEmpty && s.title != "No track selected"
        if #available(macOS 11.0, *) {
            window.subtitle = (hasTrack && s.playing) ? s.title : ""
        }

        // Load cover art when it changes (then the now-playing info refreshes again).
        if s.coverUrl != artworkURL {
            artworkURL = s.coverUrl
            artwork = nil
            if !s.coverUrl.isEmpty, let url = URL(string: s.coverUrl) {
                URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                    guard let data = data, let img = NSImage(data: data) else { return }
                    DispatchQueue.main.async {
                        guard let self = self, self.artworkURL == s.coverUrl else { return }
                        self.artwork = img
                        self.updateNowPlayingInfo()
                    }
                }.resume()
            }
        }
        updateNowPlayingInfo()
    }

    func updateNowPlayingInfo() {
        let s = state
        let hasTrack = s.hasPlayer && !s.title.isEmpty && s.title != "No track selected"
        guard hasTrack else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .stopped
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: s.title,
            MPMediaItemPropertyArtist: s.artist,
            MPNowPlayingInfoPropertyPlaybackRate: s.playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: s.pos,
        ]
        if s.dur > 0 { info[MPMediaItemPropertyPlaybackDuration] = s.dur }
        if let art = artwork {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: art.size) { _ in art }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = s.playing ? .playing : .paused
    }

    // Dock icon right-click menu
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(withTitle: "Play / Pause", action: #selector(dockPlayPause), keyEquivalent: "")
        menu.addItem(withTitle: "Next Track", action: #selector(dockNext), keyEquivalent: "")
        menu.addItem(withTitle: "Previous Track", action: #selector(dockPrev), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Show JCarlos", action: #selector(dockShow), keyEquivalent: "")
        menu.items.forEach { $0.target = self }
        return menu
    }

    @objc func dockPlayPause() { togglePlayPause() }
    @objc func dockNext() { nextTrack() }
    @objc func dockPrev() { previousTrack() }
    @objc func dockShow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // ---------- Menus ----------

    @objc func reloadPage() { webView.reload() }
    @objc func goBack() { webView.goBack() }
    @objc func goForward() { webView.goForward() }
    @objc func menuPlayPause() { togglePlayPause() }
    @objc func menuNext() { nextTrack() }
    @objc func menuPrev() { previousTrack() }
    @objc func openSettings() {
        if let url = URL(string: "settings.html", relativeTo: siteURL) {
            webView.load(URLRequest(url: url))
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(
            withTitle: "About JCarlos",
            action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
            keyEquivalent: ""
        )
        appMenu.addItem(.separator())
        let settingsItem = NSMenuItem(title: "Settings…", action: #selector(openSettings), keyEquivalent: ",")
        settingsItem.target = self
        appMenu.addItem(settingsItem)
        appMenu.addItem(.separator())
        appMenu.addItem(
            withTitle: "Hide JCarlos",
            action: #selector(NSApplication.hide(_:)),
            keyEquivalent: "h"
        )
        appMenu.addItem(.separator())
        appMenu.addItem(
            withTitle: "Quit JCarlos",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )

        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: Selector(("cut:")), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: Selector(("copy:")), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: Selector(("paste:")), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: Selector(("selectAll:")), keyEquivalent: "a")

        let playbackItem = NSMenuItem()
        main.addItem(playbackItem)
        let playbackMenu = NSMenu(title: "Playback")
        playbackItem.submenu = playbackMenu
        let pp = NSMenuItem(title: "Play / Pause", action: #selector(menuPlayPause), keyEquivalent: " ")
        pp.keyEquivalentModifierMask = [.command]
        pp.target = self
        playbackMenu.addItem(pp)
        let nx = NSMenuItem(title: "Next Track", action: #selector(menuNext), keyEquivalent: "→")
        nx.keyEquivalentModifierMask = [.command]
        nx.target = self
        playbackMenu.addItem(nx)
        let pv = NSMenuItem(title: "Previous Track", action: #selector(menuPrev), keyEquivalent: "←")
        pv.keyEquivalentModifierMask = [.command]
        pv.target = self
        playbackMenu.addItem(pv)

        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewItem.submenu = viewMenu
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[")
        viewMenu.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]")
        viewMenu.addItem(.separator())
        let fullscreen = NSMenuItem(
            title: "Enter Full Screen",
            action: #selector(NSWindow.toggleFullScreen(_:)),
            keyEquivalent: "f"
        )
        fullscreen.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullscreen)

        NSApp.mainMenu = main
    }

    // ---------- Settings page bridge (app settings live on the site's Settings page) ----------

    func evaluateJS(_ js: String) {
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func sendToPage(_ message: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: message),
              let json = String(data: data, encoding: .utf8) else { return }
        evaluateJS("window.__jcApp && window.__jcApp.onMessage(" + json + ")")
    }

    func sendAppInfo() {
        let auto = UserDefaults.standard.bool(forKey: "autoUpdateCheck")
        sendToPage(["type": "info", "version": currentVersion(), "autoUpdate": auto])
    }

    func sendUpdateStatus(_ text: String, available: Bool = false, busy: Bool = false) {
        sendToPage(["type": "updateStatus", "text": text, "available": available, "busy": busy])
    }

    func handleAppAction(_ action: String, _ body: [String: Any]) {
        switch action {
        case "getInfo":
            sendAppInfo()
        case "setAutoUpdate":
            if let v = body["value"] as? Bool {
                UserDefaults.standard.set(v, forKey: "autoUpdateCheck")
                sendAppInfo()
            }
        case "setRememberTrack":
            if let v = body["value"] as? Bool {
                UserDefaults.standard.set(v, forKey: "rememberTrack")
            }
        case "checkUpdate":
            checkUpdateFromPage()
        case "getSavedLogin":
            if let saved = loadSavedLogin() {
                evaluateJS("window.__jcFillLogin && window.__jcFillLogin(" + jsString(saved.0) + "," + jsString(saved.1) + ")")
            }
        case "saveLogin":
            if let u = body["username"] as? String, let p = body["password"] as? String, !u.isEmpty, !p.isEmpty {
                saveSavedLogin(username: u, password: p)
            }
        case "forgetLogin":
            forgetSavedLogin()
        case "laterUpdate":
            break
        case "installUpdate":
            installUpdateFromPage()
        default:
            break
        }
    }

    // Saved login for the app: password in the Mac Keychain, username in app settings.
    func saveSavedLogin(username: String, password: String) {
        UserDefaults.standard.set(username, forKey: "savedLoginUsername")
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        p.arguments = ["add-generic-password", "-U", "-s", "JCarlos", "-a", username, "-w", password]
        p.standardOutput = Pipe()
        p.standardError = Pipe()
        do {
            try p.run()
            p.waitUntilExit()
        } catch {}
    }

    func loadSavedLogin() -> (String, String)? {
        guard let username = UserDefaults.standard.string(forKey: "savedLoginUsername"), !username.isEmpty else { return nil }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        p.arguments = ["find-generic-password", "-s", "JCarlos", "-a", username, "-w"]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = Pipe()
        do {
            try p.run()
            p.waitUntilExit()
        } catch { return nil }
        guard p.terminationStatus == 0 else { return nil }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        guard var password = String(data: data, encoding: .utf8) else { return nil }
        if password.hasSuffix("\n") { password.removeLast() }
        if password.isEmpty { return nil }
        return (username, password)
    }

    func forgetSavedLogin() {
        if let username = UserDefaults.standard.string(forKey: "savedLoginUsername"), !username.isEmpty {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
            p.arguments = ["delete-generic-password", "-s", "JCarlos", "-a", username]
            p.standardOutput = Pipe()
            p.standardError = Pipe()
            try? p.run()
            p.waitUntilExit()
        }
        UserDefaults.standard.removeObject(forKey: "savedLoginUsername")
    }

    func checkUpdateFromPage() {
        sendUpdateStatus("Checking for updates…", busy: true)
        fetchLatestRelease { [weak self] outcome in
            guard let self = self else { return }
            switch outcome {
            case .upToDate(let cur):
                self.sendUpdateStatus("JCarlos is up to date. You have version " + cur + ".")
            case .available(let remote):
                self.sendUpdateStatus(
                    "JCarlos " + remote + " is available. You have version " + currentVersion() + ".",
                    available: true
                )
            case .failed:
                self.sendUpdateStatus("Could not check for updates. Check your internet and try again.")
            }
        }
    }

    func installUpdateFromPage() {
        guard let url = latestDownloadURL else {
            sendUpdateStatus("JCarlos is up to date. You have version " + currentVersion() + ".")
            return
        }
        // Never update on an accidental click: ask first, with Later as the default button.
        let ver = latestVersion ?? "the new version"
        let alert = NSAlert()
        alert.messageText = "Update JCarlos to " + ver + " now?"
        alert.informativeText = "The app will download the update and restart by itself."
        alert.addButton(withTitle: "Later")
        alert.addButton(withTitle: "Update and restart")
        if alert.runModal() != .alertSecondButtonReturn { return }
        sendUpdateStatus("Downloading and installing the update…", busy: true)
        installUpdate(from: url)
    }

    // ---------- Updates (check, download, replace, relaunch) ----------

    func autoCheckForUpdates() {
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: "autoUpdateCheck") else { return }
        let last = defaults.double(forKey: "lastUpdateCheck")
        let now = Date().timeIntervalSince1970
        if now - last < 24 * 3600 { return }
        defaults.set(now, forKey: "lastUpdateCheck")
        fetchLatestRelease { [weak self] outcome in
            guard let self = self else { return }
            if case .available(let remote) = outcome {
                self.promptUpdate(remote: remote, current: currentVersion())
            }
        }
    }

    func fetchLatestRelease(completion: @escaping (UpdateOutcome) -> Void) {
        var req = URLRequest(url: repoReleases)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("JCarlosApp", forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 20
        URLSession.shared.dataTask(with: req) { [weak self] data, _, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard let data = data, error == nil,
                      let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
                else {
                    completion(.failed)
                    return
                }
                // Find the newest release that has a Mac app file (Windows-only releases are skipped).
                let cur = currentVersion()
                var bestVersion: String?
                var bestURL: URL?
                for release in list {
                    guard let tag = release["tag_name"] as? String else { continue }
                    let remote = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
                    guard isNewerVersion(remote, than: cur) else { continue }
                    var assetURL: URL?
                    if let assets = release["assets"] as? [[String: Any]] {
                        for a in assets where (a["name"] as? String) == updateAssetName {
                            if let u = a["browser_download_url"] as? String { assetURL = URL(string: u) }
                        }
                    }
                    guard let found = assetURL else { continue }
                    if bestVersion == nil || isNewerVersion(remote, than: bestVersion!) {
                        bestVersion = remote
                        bestURL = found
                    }
                }
                if let bv = bestVersion, let bu = bestURL {
                    self.latestVersion = bv
                    self.latestDownloadURL = bu
                    completion(.available(bv))
                } else {
                    completion(.upToDate(cur))
                }
            }
        }.resume()
    }

    func promptUpdate(remote: String, current: String) {
        // Small popup inside the app. The user chooses Update now or Later.
        evaluateJS("window.__jcUpdatePrompt && window.__jcUpdatePrompt(" + jsString(remote) + "," + jsString(current) + ")")
    }

    func jsString(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let text = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(text.dropFirst().dropLast())
    }

    func installUpdate(from url: URL) {
        let fm = FileManager.default
        let work = fm.temporaryDirectory.appendingPathComponent("JCarlosUpdate-" + UUID().uuidString)
        URLSession.shared.downloadTask(with: url) { [weak self] tempURL, _, error in
            guard let self = self else { return }
            guard let tempURL = tempURL, error == nil else {
                DispatchQueue.main.async {
                    self.sendUpdateStatus("The update download failed. Check your internet and try again.")
                }
                return
            }
            do {
                try fm.createDirectory(at: work, withIntermediateDirectories: true)
                let zip = work.appendingPathComponent("update.zip")
                try fm.moveItem(at: tempURL, to: zip)
                let unzipped = work.appendingPathComponent("unzipped")
                try fm.createDirectory(at: unzipped, withIntermediateDirectories: true)
                let ditto = Process()
                ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
                ditto.arguments = ["-x", "-k", zip.path, unzipped.path]
                try ditto.run()
                ditto.waitUntilExit()
                let newApp = unzipped.appendingPathComponent("JCarlos.app")
                guard ditto.terminationStatus == 0, fm.fileExists(atPath: newApp.path) else {
                    throw NSError(domain: "JCarlos", code: 1)
                }
                let current = Bundle.main.bundleURL
                let staged = current.deletingLastPathComponent().appendingPathComponent("JCarlos-new.app")
                try? fm.removeItem(at: staged)
                try fm.copyItem(at: newApp, to: staged)
                try fm.trashItem(at: current, resultingItemURL: nil)
                try fm.moveItem(at: staged, to: current)
                let open = Process()
                open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                open.arguments = ["-n", current.path]
                try open.run()
                DispatchQueue.main.async {
                    NSApp.terminate(nil)
                }
            } catch {
                DispatchQueue.main.async {
                    self.sendUpdateStatus("The update could not be installed. Move JCarlos to your Applications folder and try again.")
                }
            }
        }.resume()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
