import CryptoKit
import UIKit
import UniformTypeIdentifiers
import WebKit

// Only immutable bundled pages receive native interfaces. Generated tools have
// their own origin and web view with no script message handlers.
final class BundledPages: NSObject, WKURLSchemeHandler {
    let host: String
    let folder: URL
    init(_ host: String, _ folder: URL) { self.host=host; self.folder=folder }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        do {
            guard let url=task.request.url, url.host==host else { throw URLError(.unsupportedURL) }
            let name=String(url.path.dropFirst())
            guard !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("\\") else { throw URLError(.fileDoesNotExist) }
            let file=folder.appendingPathComponent(name)
            let data=try Data(contentsOf:file)
            let mime=["js":"text/javascript","css":"text/css","html":"text/html","svg":"image/svg+xml"][file.pathExtension]
                ?? UTType(filenameExtension:file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            task.didReceive(URLResponse(url:url,mimeType:mime,expectedContentLength:data.count,textEncodingName:mime.hasPrefix("text/") ? "utf-8" : nil))
            task.didReceive(data); task.didFinish()
        } catch { task.didFailWithError(error) }
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class WeakReceiver: NSObject, WKScriptMessageHandlerWithReply {
    weak var target: WKScriptMessageHandlerWithReply?
    init(_ target: WKScriptMessageHandlerWithReply) { self.target=target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?,String?) -> Void) {
        guard let target else { replyHandler(nil,"Screen closed."); return }
        target.userContentController(controller,didReceive:message,replyHandler:replyHandler)
    }
}

private final class FeatureDocument: NSObject, WKURLSchemeHandler, WKNavigationDelegate {
    let origin: URL
    let html: Data
    init(_ key: String, _ html: String) {
        let id=SHA256.hash(data:Data(key.utf8)).map { String(format:"%02x",$0) }.joined()
        origin=URL(string:"toolpage://t"+id+"/index.html")!
        self.html=Data(html.utf8)
    }
    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        guard task.request.url==origin else { task.didFailWithError(URLError(.unsupportedURL));return }
        let headers=["Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob:; worker-src blob:; base-uri 'none'; form-action 'none'; frame-src 'none'"]
        task.didReceive(HTTPURLResponse(url:origin,statusCode:200,httpVersion:"HTTP/1.1",headerFields:headers)!)
        task.didReceive(html); task.didFinish()
    }
    func webView(_ view: WKWebView,stop task: WKURLSchemeTask) {}
    func webView(_ view: WKWebView,decidePolicyFor action: WKNavigationAction,decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(action.request.url==origin && action.targetFrame?.isMainFrame==true ? .allow : .cancel)
    }
}

final class WorkshopController: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply, UIDocumentPickerDelegate {
    private let appName: String
    private let folder: URL
    private let onDismiss: ()->Void
    private var web: WKWebView!
    private var exportFile: URL?
    private lazy var plan = PlanBridge(appName:appName,presenter:self,emit:{ [weak self] detail in
        DispatchQueue.main.async {
            if let list=detail["accounts"] as? [[String:Any]], let i=detail["selected"] as? Int {
                UserDefaults.standard.set(list.indices.contains(i) && list[i]["connected"] as? Bool==true,forKey:"workshop.connected")
            }
            self?.event("plan-result",detail)
        }
    })
    static var options: [String:Any] {
        var values=(UserDefaults.standard.data(forKey:"workshop.settings").flatMap{try? JSONSerialization.jsonObject(with:$0) as? [String:Any]}) ?? [:]
        values["connected"]=UserDefaults.standard.bool(forKey:"workshop.connected"); return values
    }
    init(name: String, folder: URL, onDismiss: @escaping ()->Void) {
        self.appName=name; self.folder=folder; self.onDismiss=onDismiss
        super.init(nibName:nil,bundle:nil); modalPresentationStyle = .fullScreen
    }
    required init?(coder: NSCoder) { fatalError() }
    private func event(_ name: String,_ detail: [String:Any]) {
        web?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent(name,{detail}))",arguments:["name":name,"detail":detail],in:nil,in:.page,completionHandler:nil)
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config=WKWebViewConfiguration()
        config.setURLSchemeHandler(BundledPages("agent",folder),forURLScheme:"yhwhapp")
        let ctrl=config.userContentController
        ctrl.addScriptMessageHandler(WeakReceiver(self),contentWorld:.page,name:"workshop")
        let nameJSON=String(decoding:try! JSONEncoder().encode(appName),as:UTF8.self)
        let source = """
        const send=(op,data)=>window.webkit.messageHandlers.workshop.postMessage({op,data});
        window.SettingsHost={name:()=>\(nameJSON),close:()=>send('close',{}),apply:raw=>{if(raw.length>48000)return false;send('apply',JSON.parse(raw));return true}};
        window.Plan={command:(op,payload)=>send('plan',{op,payload})};
        window.Snippets={exportFile:body=>send('export',body),importFile:()=>send('import',{})};
        window.NativeCapabilities={describe:()=>JSON.stringify({version:1,operations:['page']}),request:(token,raw)=>send('feature',JSON.parse(raw)).then(()=>window.dispatchEvent(new CustomEvent('native-capability',{detail:{ok:true,token}})),e=>window.dispatchEvent(new CustomEvent('native-capability',{detail:{ok:false,token,error:{message:String(e)}}})))};
        """
        ctrl.addUserScript(WKUserScript(source:source,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web=WKWebView(frame:.zero,configuration:config); web.navigationDelegate=self
        web.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(web); let g=view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo:g.topAnchor),web.bottomAnchor.constraint(equalTo:g.bottomAnchor),web.leadingAnchor.constraint(equalTo:g.leadingAnchor),web.trailingAnchor.constraint(equalTo:g.trailingAnchor)])
        web.load(URLRequest(url:URL(string:"yhwhapp://agent/index.html")!))
    }
    func webView(_ view: WKWebView,decidePolicyFor action: WKNavigationAction,decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(action.targetFrame?.isMainFrame==true && action.request.url?.absoluteString=="yhwhapp://agent/index.html" ? .allow : .cancel)
    }
    func userContentController(_ controller: WKUserContentController,didReceive message: WKScriptMessage,replyHandler reply: @escaping (Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.absoluteString=="yhwhapp://agent/index.html", let body=message.body as? [String:Any], let op=body["op"] as? String else { reply(nil,"Invalid origin.");return }
        let data=body["data"] as? [String:Any] ?? [:]
        do {
            switch op {
            case "close":
                dismiss(animated:true,completion:onDismiss)
            case "apply":
                let bytes=try JSONSerialization.data(withJSONObject:data)
                guard bytes.count<=64000 else { throw URLError(.dataLengthExceedsMaximum) }
                UserDefaults.standard.set(bytes,forKey:"workshop.settings")
            case "plan":
                guard let name=data["op"] as? String, let payload=data["payload"] as? String else { throw URLError(.cannotParseResponse) }
                plan.command(name,payload:payload)
            case "feature":
                guard presentedViewController==nil, data["op"] as? String=="page", let id=data["featureId"] as? String, !id.isEmpty, let html=data["html"] as? String, html.utf16.count<=48000 else { throw URLError(.unsupportedURL) }
                let page=FeatureDocument(id,html), config=WKWebViewConfiguration()
                config.setURLSchemeHandler(page,forURLScheme:"toolpage")
                let feature=WKWebView(frame:.zero,configuration:config); feature.navigationDelegate=page
                let screen=UIViewController(); screen.view=feature; screen.title=data["title"] as? String
                screen.navigationItem.rightBarButtonItem=UIBarButtonItem(systemItem:.done,primaryAction:UIAction{ [weak screen] _ in screen?.dismiss(animated:true) })
                present(UINavigationController(rootViewController:screen),animated:true)
                feature.load(URLRequest(url:page.origin))
            case "import","export":
                guard presentedViewController==nil else { throw URLError(.cancelled) }
                let picker: UIDocumentPickerViewController
                if op=="export" {
                    guard let text=body["data"] as? String, text.utf8.count<=2_000_000 else { throw URLError(.dataLengthExceedsMaximum) }
                    let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                    try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
                    let file=dir.appendingPathComponent("YHWH-tools.json"); try Data(text.utf8).write(to:file)
                    exportFile=file; picker=UIDocumentPickerViewController(forExporting:[file],asCopy:true)
                } else { picker=UIDocumentPickerViewController(forOpeningContentTypes:[.json,.plainText],asCopy:true) }
                picker.delegate=self; present(picker,animated:true)
            default: throw URLError(.unsupportedURL)
            }
            reply(NSNull(),nil)
        } catch { reply(nil,error.localizedDescription) }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { clearExport() }
    private func clearExport() {
        if let file=exportFile { try? FileManager.default.removeItem(at:file.deletingLastPathComponent()); exportFile=nil }
    }
    func documentPicker(_ controller: UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
        if exportFile != nil { clearExport();return }
        do {
            guard let url=urls.first, (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max)<=2_000_000 else { throw URLError(.dataLengthExceedsMaximum) }
            let text=try String(contentsOf:url,encoding:.utf8); event("snippet-file",["json":text])
        } catch { event("snippet-file",["message":error.localizedDescription]) }
    }
}
