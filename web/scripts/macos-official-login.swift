import AppKit
import Foundation
import WebKit

struct HelperResult: Encodable {
    let ok: Bool
    var ntesSess: String?
    var cookieHeader: String?
    var source: String?
    var cancelled: Bool?
    var empty: Bool?
    var error: String?
}

func emitAndExit(_ result: HelperResult, code: Int32 = 0) -> Never {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(result), let text = String(data: data, encoding: .utf8) {
        FileHandle.standardOutput.write(Data((text + "\n").utf8))
    } else {
        FileHandle.standardOutput.write(Data("{\"ok\":false,\"error\":\"encode_failed\"}\n".utf8))
    }
    fflush(stdout)
    exit(code)
}

func isNetEaseCookieDomain(_ domain: String) -> Bool {
    let d = domain.lowercased()
    return d == "163.com" || d.hasSuffix(".163.com")
}

func extractNetEaseCookies(from cookies: [HTTPCookie]) -> (ntesSess: String, cookieHeader: String) {
    let relevant = cookies.filter { isNetEaseCookieDomain($0.domain) && !$0.value.isEmpty }
    var bestSess = ""
    var map: [String: String] = [:]
    for c in relevant {
        map[c.name] = c.value
        if c.name == "NTES_SESS" {
            // Prefer the most specific / longest valid NTES_SESS value
            if c.value.count >= bestSess.count {
                bestSess = c.value
            }
        }
    }
    let header = map
        .sorted { $0.key < $1.key }
        .map { "\($0.key)=\($0.value)" }
        .joined(separator: "; ")
    return (bestSess, header)
}

func verifySessionWithNetEase(ntesSess: String, completion: @escaping (Bool) -> Void) {
    guard !ntesSess.isEmpty, let url = URL(string: "https://mc-launcher.webapp.163.com/users/me") else {
        completion(false)
        return
    }
    var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 8)
    req.httpMethod = "GET"
    req.setValue("NTES_SESS=\(ntesSess)", forHTTPHeaderField: "Cookie")
    req.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
    req.setValue("https://mcdev.webapp.163.com/", forHTTPHeaderField: "Referer")
    req.setValue("https://mcdev.webapp.163.com", forHTTPHeaderField: "Origin")
    req.setValue(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        forHTTPHeaderField: "User-Agent"
    )

    URLSession.shared.dataTask(with: req) { data, response, error in
        guard error == nil,
              let http = response as? HTTPURLResponse,
              http.statusCode == 200,
              let data = data,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            completion(false)
            return
        }
        let status = String(describing: obj["status"] ?? "").lowercased()
        let okStatus = status == "ok" || status == "200" || status == "201"
        if okStatus, let inner = obj["data"] as? [String: Any], !inner.isEmpty {
            completion(true)
            return
        }
        completion(false)
    }.resume()
}

final class OfficialLoginAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let mode: String
    let fresh: Bool
    let loginURL: URL

    var window: NSWindow?
    var webView: WKWebView?
    var statusLabel: NSTextField?
    var pollTimer: Timer?
    var isVerifying = false
    var lastCheckedSess = ""
    var finished = false
    var timeoutWorkItem: DispatchWorkItem?

    init(mode: String, fresh: Bool, urlString: String) {
        self.mode = mode
        self.fresh = fresh
        self.loginURL = URL(string: urlString) ?? URL(string: "https://mcdev.webapp.163.com/#/login/")!
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if mode == "read" {
            runSilentReadMode()
            return
        }
        setupMenuBar()
        setupLoginWindow()
    }

    func runSilentReadMode() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        let probeWebView = WKWebView(frame: .zero, configuration: config)
        self.webView = probeWebView

        let timeout = DispatchWorkItem { [weak self] in
            guard let self = self, !self.finished else { return }
            self.finished = true
            emitAndExit(HelperResult(ok: false, empty: true, error: "读取本地官方会话超时"))
        }
        self.timeoutWorkItem = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: timeout)

        let store = config.websiteDataStore.httpCookieStore
        store.getAllCookies { [weak self] cookies in
            guard let self = self, !self.finished else { return }
            let extracted = extractNetEaseCookies(from: cookies)
            if extracted.ntesSess.isEmpty {
                self.finished = true
                self.timeoutWorkItem?.cancel()
                emitAndExit(HelperResult(ok: false, empty: true, error: "本地官方登录窗口暂无已保存的会话"))
            }
            verifySessionWithNetEase(ntesSess: extracted.ntesSess) { valid in
                guard !self.finished else { return }
                self.finished = true
                self.timeoutWorkItem?.cancel()
                if valid {
                    emitAndExit(HelperResult(
                        ok: true,
                        ntesSess: extracted.ntesSess,
                        cookieHeader: extracted.cookieHeader,
                        source: "cached_webview"
                    ))
                } else {
                    emitAndExit(HelperResult(ok: false, empty: true, error: "已保存的官方登录态已过期"))
                }
            }
        }
    }

    func setupMenuBar() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关闭登录窗口", action: #selector(closeLoginWindow), keyEquivalent: "w")
        appMenu.addItem(withTitle: "退出", action: #selector(closeLoginWindow), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // Standard Edit menu so Cmd+C / Cmd+V / Cmd+X / Cmd+A work inside WKWebView inputs
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    func setupLoginWindow() {
        let frame = NSRect(x: 0, y: 0, width: 980, height: 700)
        let win = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "网易我的世界开发者后台 · 官方登录"
        win.minSize = NSSize(width: 680, height: 520)
        win.delegate = self
        win.isReleasedWhenClosed = false

        let root = NSView(frame: frame)
        root.autoresizingMask = [.width, .height]

        // Top info & controls bar
        let barHeight: CGFloat = 42
        let topBar = NSView(frame: NSRect(x: 0, y: frame.height - barHeight, width: frame.width, height: barHeight))
        topBar.autoresizingMask = [.width, .minYMargin]
        topBar.wantsLayer = true
        topBar.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor

        let label = NSTextField(labelWithString: "请在此网易官方页面登录账号密码（支持验证码/扫码），登录成功后窗口将自动关闭")
        label.font = NSFont.systemFont(ofSize: 12.5, weight: .medium)
        label.textColor = NSColor.secondaryLabelColor
        label.lineBreakMode = .byTruncatingTail
        label.frame = NSRect(x: 16, y: 12, width: frame.width - 230, height: 18)
        label.autoresizingMask = [.width]
        topBar.addSubview(label)
        self.statusLabel = label

        let reloadBtn = NSButton(title: "刷新", target: self, action: #selector(reloadPage))
        reloadBtn.bezelStyle = .rounded
        reloadBtn.controlSize = .small
        reloadBtn.frame = NSRect(x: frame.width - 196, y: 8, width: 64, height: 26)
        reloadBtn.autoresizingMask = [.minXMargin]
        topBar.addSubview(reloadBtn)

        let switchBtn = NSButton(title: "切换账号", target: self, action: #selector(clearAndReload))
        switchBtn.bezelStyle = .rounded
        switchBtn.controlSize = .small
        switchBtn.frame = NSRect(x: frame.width - 124, y: 8, width: 108, height: 26)
        switchBtn.autoresizingMask = [.minXMargin]
        topBar.addSubview(switchBtn)

        let divider = NSBox(frame: NSRect(x: 0, y: 0, width: frame.width, height: 1))
        divider.boxType = .separator
        divider.autoresizingMask = [.width]
        topBar.addSubview(divider)

        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true

        let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: frame.width, height: frame.height - barHeight), configuration: config)
        wv.autoresizingMask = [.width, .height]
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

        root.addSubview(topBar)
        root.addSubview(wv)
        win.contentView = root
        win.center()

        self.window = win
        self.webView = wv

        // Safety timeout (5 minutes) so no orphan window stays around forever
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, !self.finished else { return }
            self.finished = true
            emitAndExit(HelperResult(ok: false, cancelled: true, error: "官方登录窗口等待超时，请重新点击打开"))
        }
        self.timeoutWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 300, execute: work)

        if fresh {
            clearNetEaseCookiesAndLoad()
        } else {
            loadLoginPage()
        }

        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startPollingCookies()
    }

    func clearNetEaseCookiesAndLoad() {
        statusLabel?.stringValue = "正在清理旧登录态并打开网易官方登录页…"
        let dataStore = WKWebsiteDataStore.default()
        let cookieStore = dataStore.httpCookieStore
        cookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { return }
            let group = DispatchGroup()
            for cookie in cookies where isNetEaseCookieDomain(cookie.domain) {
                group.enter()
                cookieStore.delete(cookie) {
                    group.leave()
                }
            }
            group.notify(queue: .main) {
                let types: Set<String> = [
                    WKWebsiteDataTypeLocalStorage,
                    WKWebsiteDataTypeSessionStorage,
                    WKWebsiteDataTypeIndexedDBDatabases,
                ]
                dataStore.fetchDataRecords(ofTypes: types) { records in
                    let target = records.filter { $0.displayName.lowercased().contains("163.com") }
                    if target.isEmpty {
                        self.lastCheckedSess = ""
                        self.loadLoginPage()
                    } else {
                        dataStore.removeData(ofTypes: types, for: target) {
                            self.lastCheckedSess = ""
                            self.loadLoginPage()
                        }
                    }
                }
            }
        }
    }

    func loadLoginPage() {
        statusLabel?.stringValue = "请在此网易官方页面登录账号密码（支持验证码/扫码），登录成功后窗口将自动关闭"
        webView?.load(URLRequest(url: loginURL))
    }

    @objc func reloadPage() {
        webView?.reload()
    }

    @objc func clearAndReload() {
        lastCheckedSess = ""
        clearNetEaseCookiesAndLoad()
    }

    @objc func closeLoginWindow() {
        guard !finished else { return }
        finished = true
        pollTimer?.invalidate()
        emitAndExit(HelperResult(ok: false, cancelled: true, error: "已取消官方窗口登录"))
    }

    func windowWillClose(_ notification: Notification) {
        closeLoginWindow()
    }

    func startPollingCookies() {
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 0.65, repeats: true) { [weak self] _ in
            self?.checkCookiesForLogin()
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        checkCookiesForLogin()
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            webView.load(URLRequest(url: url))
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "网易官方页面提示"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        if let win = window {
            alert.beginSheetModal(for: win) { _ in completionHandler() }
        } else {
            alert.runModal()
            completionHandler()
        }
    }

    func checkCookiesForLogin() {
        guard !finished, !isVerifying, let wv = webView else { return }
        wv.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self, !self.finished, !self.isVerifying else { return }
            let extracted = extractNetEaseCookies(from: cookies)
            guard !extracted.ntesSess.isEmpty else { return }
            if extracted.ntesSess == self.lastCheckedSess { return }

            self.isVerifying = true
            self.lastCheckedSess = extracted.ntesSess
            DispatchQueue.main.async {
                self.statusLabel?.stringValue = "检测到网易登录态，正在向开发者后台校验…"
            }

            verifySessionWithNetEase(ntesSess: extracted.ntesSess) { valid in
                DispatchQueue.main.async {
                    self.isVerifying = false
                    guard !self.finished else { return }
                    if valid {
                        self.finished = true
                        self.pollTimer?.invalidate()
                        self.timeoutWorkItem?.cancel()
                        self.statusLabel?.stringValue = "登录成功，正在返回 Luoyue MCDevManager…"
                        self.window?.orderOut(nil)
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                            emitAndExit(HelperResult(
                                ok: true,
                                ntesSess: extracted.ntesSess,
                                cookieHeader: extracted.cookieHeader,
                                source: "webview"
                            ))
                        }
                    } else {
                        self.statusLabel?.stringValue = "请继续在下方网易官方页面完成登录验证…"
                    }
                }
            }
        }
    }
}

// Parse CLI arguments: --mode login|read [--fresh] [--url ...]
var mode = "login"
var fresh = false
var targetURL = "https://mcdev.webapp.163.com/#/login/"

let args = CommandLine.arguments
var idx = 1
while idx < args.count {
    switch args[idx] {
    case "--mode":
        if idx + 1 < args.count {
            mode = args[idx + 1]
            idx += 1
        }
    case "--fresh":
        fresh = true
    case "--url":
        if idx + 1 < args.count {
            targetURL = args[idx + 1]
            idx += 1
        }
    default:
        break
    }
    idx += 1
}

let app = NSApplication.shared
app.setActivationPolicy(mode == "read" ? .prohibited : .regular)
let delegate = OfficialLoginAppDelegate(mode: mode, fresh: fresh, urlString: targetURL)
app.delegate = delegate
app.run()
