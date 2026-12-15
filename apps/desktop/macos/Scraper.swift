import AppKit
import WebKit

final class ScraperApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var timer: Timer?
    var origin: URL?
    var workspace: URL!
    var log: FileHandle?
    var provisioning: Process?
    var attempts = 0
    let files = FileManager.default

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appItem = NSMenuItem(); menu.addItem(appItem)
        let appMenu = NSMenu(); appItem.submenu = appMenu
        appMenu.addItem(withTitle: "About Scraper", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Scraper", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let fileItem = NSMenuItem(); menu.addItem(fileItem)
        let fileMenu = NSMenu(title: "File"); fileItem.submenu = fileMenu
        let open = fileMenu.addItem(withTitle: "Open Workspace…", action: #selector(openWorkspace), keyEquivalent: "o"); open.target = self
        let reveal = fileMenu.addItem(withTitle: "Show Workspace Folder", action: #selector(showWorkspace), keyEquivalent: ""); reveal.target = self
        let editItem = NSMenuItem(); menu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit"); editItem.submenu = editMenu
        for (title, action, key) in [("Undo", "undo:", "z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            editMenu.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        let toolsItem = NSMenuItem(); menu.addItem(toolsItem)
        let toolsMenu = NSMenu(title: "Tools"); toolsItem.submenu = toolsMenu
        let pdf = toolsMenu.addItem(withTitle: "Set Up PDF & Image Reader…", action: #selector(setUpDocuments), keyEquivalent: ""); pdf.target = self
        let browser = toolsMenu.addItem(withTitle: "Set Up Protected Browser…", action: #selector(setUpBrowser), keyEquivalent: ""); browser.target = self
        NSApp.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self; web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.minSize = NSSize(width: 760, height: 600)
        window.title = "Scraper"
        window.contentView = web; window.center(); window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "--workspace"), i + 1 < args.count {
            workspace = URL(fileURLWithPath: args[i + 1], isDirectory: true)
        } else if let saved = UserDefaults.standard.string(forKey: "workspaceDirectory") {
            workspace = URL(fileURLWithPath: saved, isDirectory: true)
        } else {
            workspace = files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Scraper", isDirectory: true)
        }
        startServer()
    }

    func startServer() {
        guard let resources = Bundle.main.resourceURL else { fail("The app resources are missing."); return }
        attempts = 0; origin = nil
        web.loadHTMLString("<html><meta name='viewport' content='width=device-width'><body style='font:16px -apple-system;padding:60px;color:#294d39'><h1>Starting Scraper</h1><p>Loading your workspace and built-in rules…</p></body></html>", baseURL: nil)
        do {
            try files.createDirectory(at: workspace, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let launch = workspace.appendingPathComponent("open-settings.html")
            if files.fileExists(atPath: launch.path) { try files.removeItem(at: launch) }
            let logURL = workspace.appendingPathComponent("desktop-startup.log")
            if !files.fileExists(atPath: logURL.path) { files.createFile(atPath: logURL.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
            try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: logURL.path)
            log = try FileHandle(forWritingTo: logURL); try log?.truncate(atOffset: 0)
            let process = Process()
            process.executableURL = resources.appendingPathComponent("runtime/node")
            process.arguments = [resources.appendingPathComponent("dist/settings/server.mjs").path]
            process.currentDirectoryURL = resources
            var env = ProcessInfo.processInfo.environment
            env["SCRAPER_DATA_DIRECTORY"] = workspace.path
            env["SETTINGS_PORT"] = "0"
            env["PATH"] = resources.appendingPathComponent("runtime").path + ":/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
            process.environment = env; process.standardOutput = log; process.standardError = log
            process.terminationHandler = { [weak self] _ in DispatchQueue.main.async { guard let self = self, self.server === process else { return }; self.timer?.invalidate(); self.fail("Scraper could not keep its local service running. Your data is still in the workspace folder.") } }
            server = process; try process.run()
            timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in self?.connect() }
        } catch { fail("Scraper could not start. Check that the workspace folder is writable.\n" + error.localizedDescription) }
    }

    func connect() {
        attempts += 1
        if attempts > 150 { timer?.invalidate(); fail("The local service did not start within 30 seconds. Use File → Show Workspace Folder to inspect desktop-startup.log."); return }
        guard let html = try? String(contentsOf: workspace.appendingPathComponent("open-settings.html"), encoding: .utf8),
              let regex = try? NSRegularExpression(pattern: "url=([^\"]+)"),
              let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let range = Range(match.range(at: 1), in: html),
              let url = URL(string: String(html[range])), url.scheme == "http", url.host == "127.0.0.1", url.port != nil, url.path == "/connect", url.user == nil, url.password == nil else { return }
        timer?.invalidate(); origin = URL(string: "http://127.0.0.1:\(url.port!)")
        web.load(URLRequest(url: url))
    }

    func stopServer() {
        timer?.invalidate()
        guard let process = server else { return }
        server = nil
        if process.isRunning {
            process.terminate()
            let deadline = Date().addingTimeInterval(5)
            while process.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.05) }
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
        try? log?.close(); log = nil
    }
    @objc func setUpDocuments() { provision("documents") }
    @objc func setUpBrowser() { provision("renderer") }
    func provision(_ kind: String) {
        guard provisioning == nil, let resources = Bundle.main.resourceURL else { return }
        let alert = NSAlert(); alert.messageText = "Set up protected tools?"
        alert.informativeText = "Docker Desktop must be running. This downloads and prepares isolated tools locally, then restarts the workspace. Active work will pause. Your data stays in its folder."
        alert.addButton(withTitle: "Set Up"); alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            let process = Process(); process.executableURL = resources.appendingPathComponent("runtime/node")
            process.arguments = [resources.appendingPathComponent("dist/settings/provision-" + kind + ".mjs").path]
            process.currentDirectoryURL = resources
            var env = ProcessInfo.processInfo.environment; env["SCRAPER_DATA_DIRECTORY"] = workspace.path
            process.environment = env
            let logURL = workspace.appendingPathComponent("tool-setup.log")
            files.createFile(atPath: logURL.path, contents: nil, attributes: [.posixPermissions: 0o600])
            let output = try FileHandle(forWritingTo: logURL); process.standardOutput = output; process.standardError = output
            window.title = "Scraper · Preparing protected tools"
            process.terminationHandler = { [weak self] finished in
                try? output.close()
                DispatchQueue.main.async {
                    guard let self = self else { return }; self.provisioning = nil; self.window.title = "Scraper"
                    if finished.terminationStatus == 0 { self.stopServer(); self.startServer() }
                    else { self.fail("Tool setup did not finish. Check Docker Desktop and tool-setup.log in the workspace folder, then retry from the Tools menu.") }
                }
            }
            provisioning = process; try process.run()
        } catch { provisioning = nil; window.title = "Scraper"; fail("Tool setup could not start. " + error.localizedDescription) }
    }
    @objc func openWorkspace() {
        guard provisioning == nil else { fail("Wait for tool setup to finish before changing workspaces."); return }
        let picker = NSOpenPanel(); picker.canChooseFiles = false; picker.canChooseDirectories = true
        picker.message = "Choose an existing Scraper settings folder, or an empty folder for a new workspace. The folder keeps your data; it is not copied into the app."
        if picker.runModal() == .OK, let url = picker.url {
            stopServer(); workspace = url; UserDefaults.standard.set(url.path, forKey: "workspaceDirectory"); startServer()
        }
    }
    @objc func showWorkspace() { NSWorkspace.shared.open(workspace) }
    func fail(_ message: String) {
        let alert = NSAlert(); alert.messageText = "Scraper needs attention"; alert.informativeText = message
        alert.addButton(withTitle: "OK"); alert.runModal()
    }
    func allowed(_ url: URL) -> Bool {
        guard let origin = origin else { return url.absoluteString == "about:blank" }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port && url.user == nil && url.password == nil
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        let localBlob = origin.map { url.absoluteString.hasPrefix("blob:" + $0.absoluteString + "/") } ?? false
        if navigationAction.shouldPerformDownload && (allowed(url) || localBlob) { decisionHandler(.download) }
        else if allowed(url) { decisionHandler(.allow) }
        else { if url.scheme == "https" && url.user == nil && url.password == nil { NSWorkspace.shared.open(url) }; decisionHandler(.cancel) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https", url.user == nil, url.password == nil { NSWorkspace.shared.open(url) }; return nil
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let save = NSSavePanel(); save.nameFieldStringValue = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        save.beginSheetModal(for: window) { result in completionHandler(result == .OK ? save.url : nil) }
    }
    func applicationWillTerminate(_ notification: Notification) { provisioning?.terminate(); stopServer() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
let application = NSApplication.shared
let delegate = ScraperApp()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
