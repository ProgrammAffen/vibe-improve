import Cocoa
import WebKit
import Network
import UniformTypeIdentifiers

let appRoot = Bundle.main.bundleURL.deletingLastPathComponent()
func prepareRuntime() -> RuntimeDirectory {
    do {
        var legacy = [appRoot.appendingPathComponent("Vibe Improve Runtime", isDirectory: true), appRoot.appendingPathComponent("runtime", isDirectory: true)]
        if appRoot.lastPathComponent == "output" {
            let repository = appRoot.deletingLastPathComponent()
            legacy += ["tmp/build/Vibe Improve Runtime", "tmp/build/macos/Vibe Improve Runtime", "tmp/build/runtime"].map { repository.appendingPathComponent($0, isDirectory: true) }
        }
        return try RuntimeLocation.prepare(legacy: legacy)
    } catch {
        let alert = NSAlert()
        alert.messageText = "无法访问运行时文件夹 / Runtime folder unavailable"
        alert.informativeText = "请检查 Application Support/Vibe Improve 的访问权限；迁移失败时原数据仍保留。 / Check access to Application Support/Vibe Improve. Original data is retained if migration fails."
        alert.runModal()
        exit(1)
    }
}
let runtimeFiles = prepareRuntime()
let runtimeRoot = runtimeFiles.url
let diagnosticLog = DiagnosticLog(runtimeRoot: runtimeRoot)

var savedState = (try? runtimeFiles.read("preferences.json", maximumBytes: 65_536)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
let deviceId: String = {
    do { return try DeviceIdentity.load(from: runtimeFiles) }
    catch {
        let alert = NSAlert()
        alert.messageText = "设备标识不可用 / Device identity unavailable"
        alert.informativeText = "无法读取本机硬件标识或设备记录。请检查系统与运行时目录后重试。 / Cannot read this Mac's hardware identity or device record. Check the system and runtime folder, then retry."
        alert.runModal()
        exit(1)
    }
}()
var preferences = savedState["preferences"] as? [String: Any] ?? [:]
func saveState() {
    if let data = try? JSONSerialization.data(withJSONObject: ["deviceId": deviceId, "preferences": preferences]) {
        try? runtimeFiles.write("preferences.json", data: data)
    }
}
saveState()

final class AssetServer {
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "vibe-improve.local-assets")
    private let root: URL
    private let lessonPreview: ((String, String?, Bool) throws -> LessonPreviewResponse)?
    init(root: URL, lessonPreview: ((String, String?, Bool) throws -> LessonPreviewResponse)? = nil) {
        self.root = root.standardizedFileURL; self.lessonPreview = lessonPreview
    }
    func start(ready: @escaping (UInt16) -> Void) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters, on: .any)
        listener?.stateUpdateHandler = { [weak self] state in
            if case .ready = state, let port = self?.listener?.port { DispatchQueue.main.async { ready(port.rawValue) } }
            if case .failed = state { diagnosticLog.record("native.server.failed", level: "error", resultCode: "SERVICE_UNAVAILABLE") }
        }
        listener?.newConnectionHandler = { [weak self] connection in
            connection.start(queue: self?.queue ?? .global())
            self?.receive(connection, buffer: Data())
        }
        listener?.start(queue: queue)
    }
    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, complete, error in
            var combined = buffer
            if let data { combined.append(data) }
            guard combined.count < 16384 else { connection.cancel(); return }
            if combined.range(of: Data("\r\n\r\n".utf8)) != nil {
                self?.respond(connection, request: String(decoding: combined, as: UTF8.self))
            } else if complete || error != nil { connection.cancel() }
            else { self?.receive(connection, buffer: combined) }
        }
    }
    private func respond(_ connection: NWConnection, request: String) {
        let lines = request.components(separatedBy: "\r\n")
        let pieces = (lines.first ?? "").split(separator: " ")
        guard pieces.count >= 2, ["GET", "HEAD"].contains(String(pieces[0])) else { reply(connection, code: "405 Method Not Allowed", data: Data()); return }
        let headers = lines.dropFirst().reduce(into: [String: String]()) { result, line in
            if let colon = line.firstIndex(of: ":") { result[String(line[..<colon]).lowercased()] = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces) }
        }
        guard let host = headers["host"], host.hasPrefix("127.0.0.1:"), UInt16(host.dropFirst(10)) == listener?.port?.rawValue else { reply(connection, code: "403 Forbidden", data: Data()); return }
        let raw = String(pieces[1]).components(separatedBy: "?")[0]
        guard let decoded = raw.removingPercentEncoding, !decoded.contains("\0"), !decoded.contains("\\") else { reply(connection, code: "400 Bad Request", data: Data()); return }
        if decoded.hasPrefix("/vibe-improve/lesson-preview/") {
            let expectedOrigin = "http://127.0.0.1:" + String(listener?.port?.rawValue ?? 0)
            guard headers["origin"] == nil || headers["origin"] == expectedOrigin,
                  !["cross-site", "same-site"].contains(headers["sec-fetch-site"] ?? ""),
                  let lessonPreview else { reply(connection, code: "403 Forbidden", data: Data()); return }
            do {
                let response = try lessonPreview(String(decoded.dropFirst("/vibe-improve/lesson-preview/".count)), headers["range"], pieces[0] == "HEAD")
                reply(connection, code: response.code, data: response.data, headers: response.headers, stream: response.stream)
            } catch LessonError.resourceMissing {
                reply(connection, code: "404 Not Found", data: Data(), headers: ["X-Vibe-Resource-Status": "missing"])
            } catch { reply(connection, code: "404 Not Found", data: Data()) }
            return
        }
        let stripped = decoded.hasPrefix("/vibe-improve/") ? String(decoded.dropFirst("/vibe-improve/".count)) : String(decoded.drop(while: { $0 == "/" }))
        let relative = stripped.isEmpty ? "index.html" : stripped
        let file = root.appendingPathComponent(relative).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.path + "/"), let bytes = try? Data(contentsOf: file, options: .mappedIfSafe) else { reply(connection, code: "404 Not Found", data: Data()); return }
        let types = ["html":"text/html; charset=utf-8", "js":"text/javascript; charset=utf-8", "mjs":"text/javascript; charset=utf-8", "wasm":"application/wasm", "woff":"font/woff", "ttf":"font/ttf", "css":"text/css; charset=utf-8", "json":"application/json", "png":"image/png", "jpg":"image/jpeg", "svg":"image/svg+xml", "mp4":"video/mp4", "otf":"font/otf", "woff2":"font/woff2"]
        var extra = ["Content-Type": types[file.pathExtension] ?? "application/octet-stream", "Accept-Ranges":"bytes"]
        var body = bytes
        var code = "200 OK"
        if let range = headers["range"], range.hasPrefix("bytes="), !range.contains(",") {
            let values = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
            if values.count == 2, let first = Int(values[0]), first >= 0, first < bytes.count {
                let last = min(Int(values[1]) ?? bytes.count - 1, bytes.count - 1)
                guard last >= first else { reply(connection, code: "416 Range Not Satisfiable", data: Data()); return }
                body = bytes.subdata(in: first..<(last + 1))
                extra["Content-Range"] = "bytes \(first)-\(last)/\(bytes.count)"
                code = "206 Partial Content"
            } else { reply(connection, code: "416 Range Not Satisfiable", data: Data(), headers: ["Content-Range":"bytes */\(bytes.count)"]); return }
        }
        extra["Content-Length"] = String(body.count)
        reply(connection, code: code, data: pieces[0] == "HEAD" ? Data() : body, headers: extra)
    }
    private func reply(_ connection: NWConnection, code: String, data: Data, headers: [String: String] = [:], stream: LessonPreviewStream? = nil) {
        var fields = headers
        if fields["Content-Length"] == nil { fields["Content-Length"] = String(data.count) }
        fields["Connection"] = "close"
        fields["X-Content-Type-Options"] = "nosniff"
        fields["X-Frame-Options"] = "DENY"
        fields["Cache-Control"] = "no-store"
        if fields["Content-Security-Policy"] == nil { fields["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self' https://*.tcloudbasegateway.com https://*.tcb-api.tencentcloudapi.com https://*.tcloudbase.com https://*.tcb.qcloud.la https://*.tencentcloudapi.com; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" }
        let head = "HTTP/1.1 \(code)\r\n" + fields.map { "\($0.key): \($0.value)\r\n" }.joined() + "\r\n"
        var result = Data(head.utf8); result.append(data)
        connection.send(content: result, completion: .contentProcessed { [weak self] error in
            guard error == nil, let stream, let self else { stream?.close(); connection.cancel(); return }
            self.sendPreview(connection, stream: stream)
        })
    }
    private func sendPreview(_ connection: NWConnection, stream: LessonPreviewStream) {
        do {
            guard let chunk = try stream.next() else { stream.close(); connection.cancel(); return }
            connection.send(content: chunk, completion: .contentProcessed { [weak self] error in
                guard error == nil, let self else { stream.close(); connection.cancel(); return }
                self.sendPreview(connection, stream: stream)
            })
        } catch { stream.close(); connection.cancel() }
    }
}

final class Application: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var server: AssetServer!
    var port: UInt16 = 0
    private lazy var browser = InAppBrowserWindowController()
    private var inlineBrowser: InlineLessonBrowserController?
    let sessionStore = SessionCredentialStore(runtimeRoot: runtimeRoot)
    let sessionQueue = DispatchQueue(label: "vibe-improve.session")
    let projectQueue = DispatchQueue(label: "vibe-improve.projects")
    let projectStore = try? ProjectStore(runtime: runtimeFiles)
    lazy var routeStore = try? RoutePreparationStore(runtime: runtimeFiles, workspace: { [weak self] id in
        guard let store=self?.projectStore else{throw ProjectError.storage}
        return try store.projectWorkspace(for:id)
    })
    lazy var agentManager:AgentManager? = {
        let planning=planningStore
        return try? AgentManager(runtime:runtimeFiles,projectWorkspace:{[weak self] id in
            guard let store=self?.projectStore else{throw ProjectError.storage}
            return try store.projectWorkspace(for:id)
        },projectChoice:{id in
            try planning?.read(projectID:id)?["agentChoice"] as? String
        })
    }()
    lazy var planningStore = try? PlanningStore(runtime: runtimeFiles, editorMaterials: { [weak self] id,routeID,edits,links,write in
        guard let library=self?.resourceLibrary else { throw PlanningError.storage }
        do {
            return try library.editorMaterials(id, routeID:routeID, edits:edits, links:links, commit:write != nil, attachment:{ file in
                guard let attachments=self?.chatAttachments else { throw PlanningAgentError.attachment }
                return try attachments.original(file,project:id)
            },afterCommit:write)
        } catch ResourceError.limit { throw PlanningError.materialLimit }
        catch ResourceError.storage { throw PlanningError.storage }
        catch is ResourceError { throw PlanningError.materialInvalid }
    }, workspace: { [weak self] id in
        guard let store=self?.projectStore else{throw ProjectError.storage}
        return try store.projectWorkspace(for:id)
    })
    lazy var planningAgent:PlanningAgentManager? = agentManager.map{PlanningAgentManager(agents:$0)}
    lazy var chatAttachments = try? PlanningChatAttachmentStore(runtime: runtimeFiles)
    lazy var resourceLibrary = try? ResourceLibrary(runtime: runtimeFiles, project: { [weak self] id in
        guard let store = self?.projectStore else { throw ResourceError.storage }
        _ = try store.projectWorkspace(for: id)
    }, log: { job, phase, format, code, duration in
        diagnosticLog.record("native.resource.finished", level: phase == "failed" || phase == "needsAttention" ? "warn" : "info",
                             resultCode: code, diagnostic: ["traceId": job, "resourceType": format, "stage": phase, "durationMs": duration])
    })
    lazy var planningCoordinator:PlanningCoordinator? = {
        guard let store=planningStore,let routes=routeStore,let agents=agentManager,let runner=planningAgent else{return nil}
        let library = resourceLibrary
        let attachments = chatAttachments
        return PlanningCoordinator(store:store,routes:routes,agents:agents,runner:runner,sources:{id, selections in
            if selections.isEmpty { return [] }
            guard let library else { throw PlanningError.storage }
            let refs = try selections.map { fields in
                guard Set(fields.keys)==["id","version"],let id=fields["id"],let version=fields["version"],
                      UUID(uuidString:id) != nil, UUID(uuidString:version) != nil else{throw PlanningError.invalid}
                return ResourceSelection(id:id,version:version)
            }
            do { return try library.generationReferences(id,selections:refs) }
            catch ResourceError.changed { throw PlanningError.generationStale }
        },catalog:{ id, routeID in
            guard let library else { return [] }
            return try library.editorCatalog(id,routeID:routeID)
        },attachment:{ id, file in
            guard let attachments else { throw PlanningAgentError.attachment }
            return try attachments.read(file, project: id)
        },log:{event,code,details in diagnosticLog.record(event,level:event.hasSuffix("failed") ? "warn":"info",resultCode:code,diagnostic:details)})
    }()
    lazy var lessonStore: LessonStore? = {
        guard let planning = planningStore, let projects = projectStore, let library = resourceLibrary else { return nil }
        return try? LessonStore(runtime: runtimeFiles, context: { identity in
            _ = try projects.projectWorkspace(for: identity.projectId)
            guard let state = try planning.read(projectID: identity.projectId),
                  let route = state["routeDraft"] as? [String: Any], route["id"] as? String == identity.routeId,
                  let revision = route["revision"] as? Int, state["confirmedRevision"] as? Int == revision,
                  let chapters = route["chapters"] as? [[String: Any]],
                  let chapter = chapters.first(where: { ($0["nodes"] as? [[String: Any]] ?? []).contains(where: { $0["id"] as? String == identity.nodeId }) }),
                  let node = (chapter["nodes"] as? [[String: Any]])?.first(where: { $0["id"] as? String == identity.nodeId })
            else { throw LessonError.target }
            let progress = try planning.learningProgress(projectID: identity.projectId, routeID: identity.routeId, revision: revision)
            var result: [String: Any] = ["route": route, "chapter": chapter, "node": node,
                                         "notebookResetRevision": progress["notebookResetRevision"] ?? 0]
            if let choice = state["agentChoice"] { result["agentChoice"] = choice }
            let materials = (state["routeMaterials"] as? [[String: Any]])?.first {
                $0["routeId"] as? String == identity.routeId
            }?["links"] as? [[String: String]] ?? []
            result["linkedResources"] = materials.compactMap { link -> ResourceSelection? in
                guard let id = link["id"], let version = link["version"] else { return nil }
                switch link["kind"] {
                case "lesson" where link["targetId"] == identity.nodeId,
                     "chapter" where link["targetId"] == chapter["id"] as? String:
                    return ResourceSelection(id: id, version: version)
                default: return nil
                }
            }
            return result
        }, resource: { identity, ref in
            let item = try library.item(identity.projectId, ref: ref)
            guard !item.removed, item.draftID == nil else { throw LessonError.resource }
            return item
        })
    }()
    lazy var lessonPreview: LessonPreviewStore? = lessonStore.map { LessonPreviewStore(store: $0) }
    lazy var lessonAgent: LessonAgentManager? = {
        guard let agents = agentManager, let store = lessonStore, let resources = resourceLibrary, let runner = planningAgent else { return nil }
        return LessonAgentManager(agents: agents, runtime: runtimeFiles, readContext: { identity, revision in
            try store.agentContext(identity, expectedRevision: revision)
        }, validateOptions: { project, options in
            try runner.validateOptions(projectID: project, options: options)
        }, resources: resources)
    }()
    lazy var resourceBridge: ResourceBridge? = {
        guard let library = resourceLibrary, let planning = planningStore else { return nil }
        let coordinator = planningCoordinator
        return ResourceBridge(library: library, planning: planning, agent: planningAgent, chatAttachments: chatAttachments, invalidate: { project, ref in
            coordinator?.cancelForResource(project, id: ref)
        })
    }()
    let agentQueue = DispatchQueue(label: "vibe-improve.agents", attributes: .concurrent)
    var wakeObserver: NSObjectProtocol?
    func applicationDidBecomeActive(_ notification: Notification) { checkLicenseTime() }
    func checkLicenseTime() { webView?.evaluateJavaScript("window.dispatchEvent(new Event('vibe-clock-check'))", completionHandler: nil) }
    func applicationDidFinishLaunching(_ notification: Notification) {
        diagnosticLog.record("native.started")
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "vibeNative")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "vibeSession")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "vibeProjects")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "vibeAgents")
        let prefsData = (try? JSONSerialization.data(withJSONObject: preferences)) ?? Data("{}".utf8)
        let prefs = String(decoding: prefsData, as: UTF8.self)
        let deviceNameData = try! JSONSerialization.data(withJSONObject: Host.current().localizedName ?? ProcessInfo.processInfo.hostName, options: [.fragmentsAllowed])
        let deviceName = String(decoding: deviceNameData, as: UTF8.self)
        let script = "window.vibeNative={inlineWeb:true,inlineWebNotes:true,inlineWebQuotes:true,inlineWebSideNotes:true,deviceId:'\(deviceId)',deviceName:\(deviceName),preferences:\(prefs),setPreferences:function(p){window.webkit.messageHandlers.vibeNative.postMessage({action:'preferences',value:p})},log:function(e){window.webkit.messageHandlers.vibeNative.postMessage({action:'log',value:e})},quit:function(){window.webkit.messageHandlers.vibeNative.postMessage({action:'quit'})},clock:{sample:function(){return window.webkit.messageHandlers.vibeSession.postMessage({action:'clock'})}},agents:{request:function(action,value){return window.webkit.messageHandlers.vibeAgents.postMessage({action:action,value:value||{}})}},projects:{request:function(action,value){return window.webkit.messageHandlers.vibeProjects.postMessage({action:action,value:value||{}})}},session:{read:function(){return window.webkit.messageHandlers.vibeSession.postMessage({action:'read'})},write:function(value){return window.webkit.messageHandlers.vibeSession.postMessage({action:'write',value:value})},clear:function(){return window.webkit.messageHandlers.vibeSession.postMessage({action:'clear'})}}};"
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        inlineBrowser = InlineLessonBrowserController(host: webView, onState: { [weak view = webView] id, state in
            view?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('vibe-inline-browser-state', {detail: {id, state}}));",
                                      arguments: ["id": id, "state": state], in: nil, in: .page, completionHandler: nil)
        }, onAnnotation: { [weak view = webView] payload in
            view?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('vibe-inline-note', {detail: payload}));",
                                      arguments: ["payload": payload], in: nil, in: .page, completionHandler: nil)
        })
        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.checkLicenseTime() }
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        let available = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        let decorationHeight = NSWindow.frameRect(forContentRect: NSRect(origin: .zero, size: WindowLayout.videoSize), styleMask: style).height - WindowLayout.videoSize.height
        let size = WindowLayout.initialContentSize(available: available, decorationHeight: decorationHeight)
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: false)
        window.title = "Vibe Improve"
        window.contentMinSize = NSSize(width: min(WindowLayout.minimumContentSize.width, size.width), height: min(WindowLayout.minimumContentSize.height, size.height))
        window.collectionBehavior = [.fullScreenPrimary]
        let content = NSView(frame: NSRect(origin: .zero, size: size))
        webView.frame = content.bounds
        webView.autoresizingMask = [.width, .height]
        content.addSubview(webView)
        window.contentView = content
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate(ignoringOtherApps: true)
        makeMenus()
        guard let root = Bundle.main.resourceURL?.appendingPathComponent("web") else { return }
        let preview = lessonPreview
        server = AssetServer(root: root, lessonPreview: { token, range, head in
            guard let preview else { throw LessonError.preview }
            return try preview.response(token, range: range, head: head)
        })
        do {
            try server.start { [weak self] port in
                diagnosticLog.record("native.server.ready")
                self?.port = port
                let record = try? JSONSerialization.data(withJSONObject: ["port": Int(port)])
                if let record { try? runtimeFiles.write("local-server.json", data: record) }
                self?.loadStartPage()
            }
        }
        catch { diagnosticLog.record("native.server.failed", level: "error", resultCode: "SERVICE_UNAVAILABLE"); let alert = NSAlert(); alert.messageText = "无法启动本地界面"; alert.runModal(); NSApplication.shared.terminate(nil) }
    }
    func loadStartPage() {
        guard port > 0 else { return }
        diagnosticLog.record("native.local.started")
        webView.load(URLRequest(url: LocalClientOrigin(port: port).startURL))
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        diagnosticLog.record("native.local.failed", level: "error", resultCode: "SERVICE_UNAVAILABLE")
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { inlineBrowser?.clear() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { inlineBrowser?.clear() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { diagnosticLog.record("native.navigation.completed") }
    func makeMenus() {
        let english = preferences["language"] as? String == "en"
        let menu = NSMenu(); let appItem = NSMenuItem(); menu.addItem(appItem)
        let appMenu = NSMenu(); appItem.submenu = appMenu
        appMenu.addItem(withTitle: "退出 Vibe Improve", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let editItem = NSMenuItem(); menu.addItem(editItem); let edit = NSMenu(title: "编辑"); editItem.submenu = edit
        for (title, selector, key) in [("撤销", "undo:", "z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] { edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key) }
        let browserItem = NSMenuItem(); menu.addItem(browserItem)
        let browserMenu = NSMenu(title: english ? "Browser" : "浏览器")
        browserItem.submenu = browserMenu
        let openPage = browserMenu.addItem(withTitle: english ? "Open Browser" : "打开浏览器", action: #selector(openBrowser), keyEquivalent: "l")
        openPage.target = self
        let windowItem = NSMenuItem(); menu.addItem(windowItem); let windowMenu = NSMenu(title: "窗口"); windowItem.submenu = windowMenu
        let fullscreen = windowMenu.addItem(withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f"); fullscreen.keyEquivalentModifierMask = [.control, .command]
        NSApplication.shared.mainMenu = menu
    }
    @objc private func openBrowser() {
        browser.show(english: preferences["language"] as? String == "en", relativeTo: window)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let origin = message.frameInfo.request.url, isAllowed(origin), let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        if action == "quit" { NSApplication.shared.terminate(nil) }
        if action == "log", let entry = body["value"] as? [String: Any], entry.count <= 24 { diagnosticLog.receive(entry) }
        if action == "preferences", let values = body["value"] as? [String: Any], values.count <= 12 {
            var allowed: [String: Any] = [:]
            if let language = values["language"] as? String, ["zh-CN", "en"].contains(language) { allowed["language"] = language }
            if let sound = values["sound"] as? [String: Any] {
                var safe: [String: Any] = [:]
                for key in ["enabled", "effects", "motion"] { if let flag = sound[key] as? Bool { safe[key] = flag } }
                if let volume = sound["volume"] as? Double, volume.isFinite { safe["volume"] = min(100, max(0, volume)) }
                allowed["sound"] = safe
            }
            let languageChanged = preferences["language"] as? String != allowed["language"] as? String
            preferences = allowed
            saveState()
            if languageChanged { makeMenus() }
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "vibeProjects" { handleProjectMessage(message, replyHandler: replyHandler); return }
        if message.name == "vibeAgents" { handleAgentMessage(message, replyHandler: replyHandler); return }
        guard message.frameInfo.isMainFrame, let origin = message.frameInfo.request.url, isAllowed(origin),
              let body = message.body as? [String: Any], body.count <= 2,
              let action = body["action"] as? String, ["read", "write", "clear", "clock"].contains(action) else {
            replyHandler(nil, "SESSION_STORAGE_UNAVAILABLE"); return
        }
        sessionQueue.async { [self] in
            do {
                var result: Any = NSNull()
                if action == "read", let record = try sessionStore.read() { result = record }
                if action == "write" { try sessionStore.write(body["value"] as Any) }
                if action == "clear" { try sessionStore.clear() }
                if action == "clock" { result = try NativeLicenseClock.sample() }
                let response = result
                DispatchQueue.main.async { replyHandler(response, nil) }
            } catch {
                let code = error is LicenseClockError ? "LICENSE_CLOCK_UNTRUSTED" : (error as? SessionStoreError) == .deviceChanged ? "SESSION_DEVICE_CHANGED" : (error as? SessionStoreError) == .invalid || (error as? RuntimeFileError) == .invalid ? "SESSION_STORAGE_INVALID" : "SESSION_STORAGE_UNAVAILABLE"
                DispatchQueue.main.async { replyHandler(nil, code) }
            }
        }
    }
    private func handleProjectMessage(_ message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let origin = message.frameInfo.request.url, isAllowed(origin),
              let body = message.body as? [String: Any], body.count <= 2, let action = body["action"] as? String,
              projectPayloadFits(action, body),
              let store = projectStore else { replyHandler(nil, "PROJECT_STORAGE_UNAVAILABLE"); return }
        let value = body["value"] as? [String: Any] ?? [:]
        if action == "browser.inline.update" {
            guard inlineBrowser?.update(value) == true else { replyHandler(nil, "BROWSER_INLINE_UNAVAILABLE"); return }
            replyHandler(NSNull(), nil)
            return
        }
        if action == "browser.inline.remove" {
            guard Set(value.keys) == ["id"], let id = value["id"] as? String, UUID(uuidString: id) != nil else {
                replyHandler(nil, "BROWSER_INLINE_UNAVAILABLE"); return
            }
            inlineBrowser?.remove(id)
            replyHandler(NSNull(), nil)
            return
        }
        if action == "browser.inline.note.locate" {
            guard Set(value.keys) == ["id", "recordId"],
                  let id = value["id"] as? String, UUID(uuidString: id) != nil,
                  let recordId = value["recordId"] as? String, recordId.utf8.count <= 128,
                  let inlineBrowser else { replyHandler(false, nil); return }
            inlineBrowser.locateAnnotation(id, recordId: recordId) { found in replyHandler(found, nil) }
            return
        }
        if action == "browser.inline.selection" {
            guard Set(value.keys) == ["id"], let id = value["id"] as? String, UUID(uuidString: id) != nil else {
                replyHandler(nil, "BROWSER_INLINE_UNAVAILABLE"); return
            }
            if let selection = inlineBrowser?.selection(id) { replyHandler(selection, nil) }
            else { replyHandler(NSNull(), nil) }
            return
        }
        if ["browser.inline.notes", "browser.inline.note.begin", "browser.inline.note.resolve"].contains(action) {
            let accepted: Bool
            switch action {
            case "browser.inline.notes":
                accepted = inlineBrowser?.setAnnotations(value) == true
            case "browser.inline.note.begin":
                accepted = Set(value.keys) == ["id"] && (value["id"] as? String).map { inlineBrowser?.beginAnnotation($0) == true } == true
            default:
                accepted = inlineBrowser?.resolveAnnotation(value) == true
            }
            if accepted { replyHandler(NSNull(), nil) }
            else { replyHandler(nil, "BROWSER_INLINE_NOTE_UNAVAILABLE") }
            return
        }
        if action == "browser.openExternal" {
            guard Set(value.keys) == ["url"], let rawURL = value["url"] as? String,
                  let url = BrowserAddress.url(rawURL) else {
                replyHandler(nil, "BROWSER_ADDRESS_INVALID"); return
            }
            guard NSWorkspace.shared.open(url) else {
                replyHandler(nil, "BROWSER_EXTERNAL_UNAVAILABLE"); return
            }
            replyHandler(NSNull(), nil)
            return
        }
        if action == "browser.open" {
            guard Set(value.keys) == ["url"], let rawURL = value["url"] as? String,
                  let url = BrowserAddress.url(rawURL), openWebsite(url) else {
                replyHandler(nil, "BROWSER_ADDRESS_INVALID"); return
            }
            replyHandler(NSNull(), nil)
            return
        }
        if action.hasPrefix("lesson."){handleLesson(action,value:value,replyHandler:replyHandler);return}
        if action.hasPrefix("planning."){handlePlanning(action,value:value,replyHandler:replyHandler);return}
        if action.hasPrefix("route."){handleRoutePreparation(action,value:value,replyHandler:replyHandler);return}
        if action.hasPrefix("resources.") {
            guard let resourceBridge else { replyHandler(nil, ResourceError.storage.rawValue); return }
            resourceBridge.request(action, value: value, window: window, english: preferences["language"] as? String == "en", reply: replyHandler)
            return
        }
        if action == "chooseParent" || action == "chooseProject" {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.allowsMultipleSelection = false
            panel.canCreateDirectories = true
            let english = preferences["language"] as? String == "en"
            panel.title = action == "chooseParent" ? (english ? "Choose project location" : "选择项目目录") : (english ? "Open project folder" : "打开项目目录")
            panel.prompt = english ? "Choose" : "选择"
            panel.beginSheetModal(for: window) { [self] result in
                guard result == .OK, let url = panel.url else { replyHandler(NSNull(), nil); return }
                projectQueue.async {
                    do {
                        let response = action == "chooseParent" ? try store.grant(url) : try store.register(url, replacing: value["id"] as? String)
                        DispatchQueue.main.async { replyHandler(response, nil) }
                    } catch {
                        let code = (error as? ProjectError)?.rawValue ?? ProjectError.unavailable.rawValue
                        DispatchQueue.main.async { replyHandler(nil, code) }
                    }
                }
            }
            return
        }
        projectQueue.async {
            do {
                var result: Any = NSNull()
                switch action {
                case "list": result = try store.list()
                case "draft.read": result = try store.loadDraft()
                case "draft.save":
                    guard let name = value["name"] as? String else { throw ProjectError.invalid }
                    try store.saveDraft(name: name, parentToken: value["parentToken"] as? String)
                case "create":
                    guard let name = value["name"] as? String, let token = value["parentToken"] as? String, let id = value["commandId"] as? String else { throw ProjectError.invalid }
                    result = try store.create(name: name, parentToken: token, commandID: id)
                case "open":
                    guard let id = value["id"] as? String else { throw ProjectError.invalid }
                    result = try store.openProject(id: id)
                case "update":
                    guard let id = value["id"] as? String, let name = value["name"] as? String, let revision = value["expectedRevision"] as? Int else { throw ProjectError.invalid }
                    result = try store.rename(id: id, name: name, expectedRevision: revision, parentToken: value["parentToken"] as? String)
                case "remove":
                    guard let id = value["id"] as? String, let revision = value["expectedRevision"] as? Int else { throw ProjectError.invalid }
                    try store.remove(id: id, expectedRevision: revision)
                default: throw ProjectError.invalid
                }
                let response = result
                DispatchQueue.main.async { replyHandler(response, nil) }
            } catch {
                let code = (error as? ProjectError)?.rawValue ?? ProjectError.storage.rawValue
                DispatchQueue.main.async { replyHandler(nil, code) }
            }
        }
    }
    private func projectPayloadFits(_ action:String,_ body:[String:Any])->Bool {
        var measured=body
        if var value=body["value"] as? [String:Any] {
            // These lists contain only project-local UUIDs and are checked by their handlers.
            if action=="planning.begin"{value.removeValue(forKey:"attachmentIds")}
            if action=="resources.chooseChatFiles"{value.removeValue(forKey:"retaining")}
            measured["value"]=value
        }
        guard let bytes=try? JSONSerialization.data(withJSONObject:measured) else{return false}
        let includesWorkspaceData = action.hasPrefix("planning.") || action.hasPrefix("lesson.") || action == "browser.inline.notes"
        return bytes.count <= (includesWorkspaceData ? 2_162_688 : 65_536)
    }
    private func handleLesson(_ action: String, value: [String: Any], replyHandler: @escaping (Any?, String?) -> Void) {
        guard let store = lessonStore else { replyHandler(nil, LessonError.storage.rawValue); return }
        projectQueue.async { [self] in
            do {
                let result: Any
                if action.hasPrefix("lesson.agent.") {
                    guard let agent = lessonAgent else { throw LessonError.storage }
                    result = try agent.handle(action: action, payload: value)
                } else {
                    let identity = try LessonIdentity(value)
                    let identityKeys: Set<String> = ["projectId", "routeId", "nodeId"]
                    switch action {
                    case "lesson.read":
                        guard Set(value.keys) == identityKeys else { throw LessonError.invalid }
                        result = try store.read(identity)
                    case "lesson.save":
                        guard Set(value.keys) == identityKeys.union(["expectedRevision", "workspace"]),
                              let number = value["expectedRevision"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                              let revision = value["expectedRevision"] as? Int, let document = value["workspace"] as? [String: Any]
                        else { throw LessonError.invalid }
                        result = try store.save(identity, expectedRevision: revision, workspace: document)
                    case "lesson.preview":
                        guard Set(value.keys) == identityKeys.union(["ref"]), let fields = value["ref"] as? [String: String],
                              Set(fields.keys) == ["id", "version"], let id = fields["id"], let version = fields["version"],
                              UUID(uuidString: id) != nil, UUID(uuidString: version) != nil, let preview = lessonPreview
                        else { throw LessonError.invalid }
                        result = try preview.issue(identity, ref: ResourceSelection(id: id, version: version))
                    case "lesson.refreshResource":
                        guard Set(value.keys) == identityKeys.union(["ref"]), let fields = value["ref"] as? [String: String],
                              Set(fields.keys) == ["id", "version"], let id = fields["id"], let version = fields["version"],
                              UUID(uuidString: id) != nil, UUID(uuidString: version) != nil, let library = resourceLibrary
                        else { throw LessonError.invalid }
                        result = try store.refreshResource(identity, ref: ResourceSelection(id: id, version: version), library: library)
                    default: throw LessonError.invalid
                    }
                }
                DispatchQueue.main.async { replyHandler(result, nil) }
            } catch {
                let code = (error as? LessonError)?.rawValue ?? (error as? ResourceError)?.rawValue ?? (error as? LessonAgentError)?.rawValue ?? (error as? PlanningAgentError)?.rawValue ?? (error as? AgentError)?.rawValue ?? LessonError.storage.rawValue
                diagnosticLog.record("native.lesson.failed", level: "warn", resultCode: code)
                DispatchQueue.main.async { replyHandler(nil, code) }
            }
        }
    }
    private func handlePlanning(_ action:String,value:[String:Any],replyHandler:@escaping(Any?,String?)->Void){
        guard let coordinator=planningCoordinator else{replyHandler(nil,PlanningError.storage.rawValue);return}
        projectQueue.async{
            do{let result=try coordinator.request(action,value:value);DispatchQueue.main.async{replyHandler(result,nil)}}
            catch{let code=(error as? PlanningError)?.rawValue ?? (error as? PlanningAgentError)?.rawValue ?? (error as? AgentError)?.rawValue ?? (error as? RoutePreparationError)?.rawValue ?? PlanningError.storage.rawValue;diagnosticLog.record("native.planning.failed",level:"warn",resultCode:code);DispatchQueue.main.async{replyHandler(nil,code)}}
        }
    }
    private func handleRoutePreparation(_ action:String,value:[String:Any],replyHandler:@escaping(Any?,String?)->Void){
        guard let store=routeStore,let id=value["projectId"] as? String else{replyHandler(nil,RoutePreparationError.invalid.rawValue);return}
        if action=="route.import.choose" {
            guard Set(value.keys)==["projectId"] else{replyHandler(nil,RoutePreparationError.invalid.rawValue);return}
            let panel=NSOpenPanel();panel.canChooseFiles=true;panel.canChooseDirectories=false;panel.allowsMultipleSelection=false
            panel.allowedContentTypes=[.json];panel.allowsOtherFileTypes=false
            let english=preferences["language"] as? String=="en"
            panel.title=english ? "Import local route":"导入本地路线";panel.prompt=english ? "Choose":"选择"
            panel.beginSheetModal(for:window){[self] response in
                guard response == .OK,let url=panel.url else{replyHandler(NSNull(),nil);return}
                projectQueue.async{
                    do{let result=try store.stage(projectID:id,url:url);DispatchQueue.main.async{replyHandler(result,nil)}}
                    catch{let code=(error as? RoutePreparationError)?.rawValue ?? RoutePreparationError.read.rawValue;DispatchQueue.main.async{replyHandler(nil,code)}}
                }
            }
            return
        }
        let planning = action == "route.import.save" ? planningStore : nil
        projectQueue.async{
            do{
                let result:Any
                switch action{
                case "route.read":guard Set(value.keys)==["projectId"] else{throw RoutePreparationError.invalid};result=try store.read(projectID:id)
                case "route.agent.confirm":guard Set(value.keys)==["projectId"] else{throw RoutePreparationError.invalid};result=try store.confirmAgent(projectID:id)
                case "route.choice.save":
                    guard Set(value.keys)==["projectId","source","aiAssisted","expectedRevision"],let source=value["source"] as? String,
                          let ai=value["aiAssisted"] as? NSNumber,CFGetTypeID(ai)==CFBooleanGetTypeID(),
                          let revision=value["expectedRevision"] as? NSNumber,CFGetTypeID(revision) != CFBooleanGetTypeID(),revision.doubleValue==Double(revision.intValue) else{throw RoutePreparationError.invalid}
                    result=try store.choose(projectID:id,source:source,aiAssisted:ai.boolValue,expectedRevision:revision.intValue)
                case "route.import.save":
                    guard Set(value.keys)==["projectId","importId","expectedRevision"],let token=value["importId"] as? String,
                          let revision=value["expectedRevision"] as? NSNumber,CFGetTypeID(revision) != CFBooleanGetTypeID(),revision.doubleValue==Double(revision.intValue) else{throw RoutePreparationError.invalid}
                    guard let planning else { throw PlanningError.storage }
                    result = try planning.withRouteReplacementGuard(projectID: id) {
                        try store.saveImport(projectID:id,importID:token,expectedRevision:revision.intValue)
                    }
                case "route.import.cancel":guard Set(value.keys)==["projectId","importId"],let token=value["importId"] as? String else{throw RoutePreparationError.invalid};try store.cancelImport(projectID:id,importID:token);result=NSNull()
                default:throw RoutePreparationError.invalid
                }
                DispatchQueue.main.async{replyHandler(result,nil)}
            }catch{let code=(error as? PlanningError)?.rawValue ?? (error as? RoutePreparationError)?.rawValue ?? RoutePreparationError.storage.rawValue;DispatchQueue.main.async{replyHandler(nil,code)}}
        }
    }
    private func handleAgentMessage(_ message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let origin=message.frameInfo.request.url, isAllowed(origin),
              let body=message.body as? [String:Any],Set(body.keys).isSubset(of:["action","value"]),let action=body["action"] as? String,
              let data=try? JSONSerialization.data(withJSONObject:body),data.count<=8192,
              let value=body["value"] as? [String:Any],let manager=agentManager else{replyHandler(nil,AgentError.invalid.rawValue);return}
        let planning=action=="choice.save" ? planningCoordinator:nil
        agentQueue.async {
            do {
                var result:Any=NSNull()
                switch action {
                case "detection.read": guard value.isEmpty else{throw AgentError.invalid};result=try manager.detection()
                case "probe": guard Set(value.keys)==["id"],let id=value["id"] as? String else{throw AgentError.invalid};result=try manager.probe(id)
                case "choice.read": guard Set(value.keys)==["scope"],let scope=value["scope"] as? String else{throw AgentError.invalid};result=try manager.choice(scope)
                case "choice.save":
                    guard Set(value.keys)==["scope","choice"],let scope=value["scope"] as? String,let choice=value["choice"] as? String else{throw AgentError.invalid}
                    if scope=="default"{try manager.save(scope,choice:choice)}
                    else{guard let planning else{throw AgentError.unavailable};try planning.saveProjectAgent(scope,choice:choice)}
                case "session.prepare": guard Set(value.keys)==["projectId"],let id=value["projectId"] as? String else{throw AgentError.invalid};result=try manager.prepareSession(projectID:id).summary
                case "install.begin": guard Set(value.keys)==["id"],let id=value["id"] as? String else{throw AgentError.invalid};result=try manager.beginInstall(id)
                case "login.begin": guard Set(value.keys)==["id"],let id=value["id"] as? String else{throw AgentError.invalid};result=try manager.beginLogin(id)
                case "login.state": guard Set(value.keys)==["loginId"],let id=value["loginId"] as? String else{throw AgentError.invalid};result=try manager.loginState(id)
                case "login.cancel": guard Set(value.keys)==["loginId"],let id=value["loginId"] as? String else{throw AgentError.invalid};try manager.cancelLogin(id)
                case "login.code": guard Set(value.keys)==["loginId","code"],let id=value["loginId"] as? String,let code=value["code"] as? String else{throw AgentError.invalid};try manager.sendCode(id,code:code)
                default: throw AgentError.invalid
                }
                diagnosticLog.record("native.agent.completed")
                let response=result;DispatchQueue.main.async{replyHandler(response,nil)}
            }catch{diagnosticLog.record("native.agent.failed",level:"warn",resultCode:"SERVICE_UNAVAILABLE");let code=(error as? AgentError)?.rawValue ?? AgentError.unavailable.rawValue;DispatchQueue.main.async{replyHandler(nil,code)}}
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if isAllowed(url) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        openActivatedLink(navigationAction)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil { openActivatedLink(navigationAction) }
        return nil
    }
    private func openActivatedLink(_ action: WKNavigationAction) {
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              let source = action.sourceFrame.request.url, isAllowed(source),
              let url = action.request.url, !isAllowed(url) else { return }
        _ = openWebsite(url)
    }
    private func openWebsite(_ url: URL) -> Bool {
        if AgentLogin.permitsAuthURL(url) {
            return NSWorkspace.shared.open(url)
        }
        guard BrowserAddress.permits(url) else { return false }
        return browser.show(url: url, english: preferences["language"] as? String == "en", relativeTo: window)
    }
    private func isAllowed(_ url: URL) -> Bool {
        LocalClientOrigin(port: port).permits(url)
    }
    func applicationWillTerminate(_ notification: Notification) { lessonAgent?.shutdown();planningAgent?.shutdown();agentManager?.shutdown() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
let app = NSApplication.shared
let delegate = Application()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
