import UIKit
import BackgroundTasks
import WebKit
import UniformTypeIdentifiers

@main
final class CloudApp: UIResponder, UIApplicationDelegate {
    // A background launch can refresh the local box before a scene connects.
    fileprivate lazy var editor = CloudEditor()
    private static let refreshID="com.thedynamiclinker.yhwh.cloud.refresh"
    static func schedule() {
        guard UserDefaults.standard.bool(forKey:"hasCloudConnections") else { return }
        let request=BGAppRefreshTaskRequest(identifier:refreshID)
        request.earliestBeginDate=Date(timeIntervalSinceNow:30*60)
        try? BGTaskScheduler.shared.submit(request)
    }
    func application(_ app: UIApplication,didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]? = nil) -> Bool {
        BGTaskScheduler.shared.register(forTaskWithIdentifier:Self.refreshID,using:.main) { [weak self] task in
            Self.schedule()
            guard let editor=self?.editor else { task.setTaskCompleted(success:false);return }
            editor.backgroundRefresh(task)
        }
        return true
    }
}

final class CloudSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene,
              let app = UIApplication.shared.delegate as? CloudApp else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = app.editor
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? CloudEditor)?.flush()
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        CloudApp.schedule()
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        window?.rootViewController = nil
        window = nil
    }
}

final class CloudEditor: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply, UIDocumentPickerDelegate {
    private var web: WKWebView!
    private var store: BoxStore?
    private let home=URL(string:"yhwhapp://editor/index.html")!
    private var started=false
    private var retry:UIButton?
    private var pickReply: ((Any?,String?)->Void)?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor=UIColor(red:35/255,green:42/255,blue:46/255,alpha:1)
        do {
            store=try BoxStore()
            guard let folder=Bundle.main.url(forResource:"box",withExtension:nil) else { throw BoxError("The bundled editor is missing.") }
            let config=WKWebViewConfiguration(); config.setURLSchemeHandler(BundledPages("editor",folder),forURLScheme:"yhwhapp")
            let ctrl=config.userContentController
            ctrl.addScriptMessageHandler(WeakReceiver(self),contentWorld:.page,name:"box")
            let js="window.YhwhIOS=true;window.cloud={request:(method,args={})=>window.webkit.messageHandlers.box.postMessage({method,args})};"
            ctrl.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentStart,forMainFrameOnly:true))
            if let path=Bundle.main.url(forResource:"surface",withExtension:"js") {
                let source=try String(contentsOf:path,encoding:.utf8)
                ctrl.addUserScript(WKUserScript(source:source,injectionTime:.atDocumentEnd,forMainFrameOnly:true))
            }
            web=WKWebView(frame:.zero,configuration:config);web.navigationDelegate=self;web.isOpaque=false
            web.scrollView.contentInsetAdjustmentBehavior = .never; web.translatesAutoresizingMaskIntoConstraints=false
            view.addSubview(web);let g=view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo:g.topAnchor),web.bottomAnchor.constraint(equalTo:g.bottomAnchor),web.leadingAnchor.constraint(equalTo:g.leadingAnchor),web.trailingAnchor.constraint(equalTo:g.trailingAnchor)])

        } catch { let title=UILabel();title.text=error.localizedDescription;title.textColor = .white;title.frame=view.bounds;title.textAlignment = .center;view.addSubview(title) }
    }
    override func viewDidAppear(_ animated:Bool) {
        super.viewDidAppear(animated)
        startIfNeeded()
    }
    private func startIfNeeded() {
        guard !started,let web else {return}
        started=true
        web.load(URLRequest(url:home))
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        started=false
        if viewIfLoaded?.window != nil { startIfNeeded() }
    }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        guard (error as NSError).code != NSURLErrorCancelled,retry==nil else {return}
        let button=UIButton(type:.system)
        button.setTitle("Reopen YHWH Cloud",for:.normal)
        button.addAction(UIAction{ [weak self] _ in
            self?.retry?.removeFromSuperview();self?.retry=nil
            self?.started=false;self?.startIfNeeded()
        },for:.touchUpInside)
        button.translatesAutoresizingMaskIntoConstraints=false;view.addSubview(button)
        NSLayoutConstraint.activate([button.centerXAnchor.constraint(equalTo:view.centerXAnchor),button.centerYAnchor.constraint(equalTo:view.centerYAnchor)])
        retry=button
    }
    private func refreshSurface() {
        web.callAsyncJavaScript("window.__yhwhSurface?.set(rules)",arguments:["rules":WorkshopController.surfaceRules],in:nil,in:.page,completionHandler:nil)
    }
    func webView(_ web:WKWebView,didFinish navigation:WKNavigation!) {
        retry?.removeFromSuperview();retry=nil;refreshSurface()
    }
    func backgroundRefresh(_ task:BGTask) {
        loadViewIfNeeded();startIfNeeded()
        var finished=false
        func complete(_ success:Bool) {
            if !finished { finished=true;task.setTaskCompleted(success:success) }
        }
        let refresh=Task { @MainActor in
            guard let web else { complete(false);return }
            // A cold launch can start before WebKit finishes loading the editor.
            for _ in 0..<100 {
                if Task.isCancelled { return }
                if (try? await web.evaluateJavaScript("typeof window.refreshIOSBoxes === 'function'") as? Bool)==true { break }
                try? await Task.sleep(nanoseconds:100_000_000)
            }
            if Task.isCancelled { return }
            do {
                let ok=try await web.callAsyncJavaScript("return await window.refreshIOSBoxes()",arguments:[:],in:nil,in:.page)
                complete(ok as? Bool==true)
            } catch { complete(false) }
        }
        task.expirationHandler={ DispatchQueue.main.async { refresh.cancel();complete(false) } }
    }
    func flush() {
        guard let web else { return }
        var token:UIBackgroundTaskIdentifier = .invalid
        let finish = { if token != .invalid { UIApplication.shared.endBackgroundTask(token); token = .invalid } }
        token=UIApplication.shared.beginBackgroundTask(withName:"Save current note",expirationHandler:finish)
        web.callAsyncJavaScript("await window.flushBox?.()",arguments:[:],in:nil,in:.page) { _ in finish() }
    }
    func webView(_ web: WKWebView,decidePolicyFor action: WKNavigationAction,decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(action.targetFrame?.isMainFrame==true && action.request.url?.absoluteString=="yhwhapp://editor/index.html" ? .allow : .cancel)
    }
    func userContentController(_ ctrl: WKUserContentController,didReceive message: WKScriptMessage,replyHandler reply:@escaping(Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame,message.frameInfo.request.url?.absoluteString=="yhwhapp://editor/index.html",
              let body=message.body as? Fields,let method=body["method"] as? String,let args=body["args"] as? Fields,let store else { reply(nil,"Invalid box request.");return }
        switch method {
        case "open","updates":
            let raw=method=="updates" ? "https://ld0.org/yhwh/ios/" : (args["url"] as? String ?? "")
            guard let u=URLComponents(string:raw),u.scheme=="https",u.host?.isEmpty==false,u.user==nil,u.password==nil,let url=u.url else { reply(nil,"Choose an HTTPS page.");return }
            UIApplication.shared.open(url) { ok in reply(ok ? NSNull() : nil,ok ? nil : "Could not open this page.") }
        case "agentStyle": reply(WorkshopController.options,nil)
        case "agent":
            guard presentedViewController==nil,let folder=Bundle.main.url(forResource:"agent",withExtension:nil) else { reply(nil,"The workshop is unavailable.");return }
            web.evaluateJavaScript("window.__yhwhSurface?.describe(false)") { [weak self] value,_ in
                guard let self,self.presentedViewController==nil else { reply(nil,"A screen is already open.");return }
                let screen=WorkshopController(name:"YHWH Cloud",folder:folder,surfaces:value as? [[String:Any]] ?? [],onDismiss:{ [weak self] in
                    self?.web.evaluateJavaScript("window.refreshAgentStyle?.()");self?.refreshSurface()
                })
                self.present(screen,animated:true);reply(NSNull(),nil)
            }
        case "create" where args["pick"] as? Bool==true:
            guard pickReply==nil,presentedViewController==nil else { reply(nil,"A picker is already open.");return }
            let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.folder],asCopy:false);picker.delegate=self
            pickReply=reply;present(picker,animated:true)
        default:
            Task { do { reply(try await store.call(method,args),nil) } catch { reply(nil,error.localizedDescription) } }
        }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { pickReply?(nil,"Folder selection canceled.");pickReply=nil }
    func documentPicker(_ controller: UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
        let reply=pickReply; pickReply=nil
        guard let url=urls.first,let store else { reply?(nil,"No folder selected.");return }
        Task { do { reply?(try await store.picked(url),nil) } catch { reply?(nil,error.localizedDescription) } }
    }
}
