import XCTest
import WebKit
@testable import YHWHCloud

final class EditorTests: XCTestCase {
    @MainActor func testBundledEditorOpensDefaultBox() async throws {
        let editor = CloudEditor()
        let window = UIWindow(frame:UIScreen.main.bounds)
        window.rootViewController=editor
        window.makeKeyAndVisible()
        defer { window.isHidden=true }
        let web=try XCTUnwrap(editor.view.subviews.compactMap{$0 as? WKWebView}.first)
        let monitor="window.__errors=[];window.addEventListener('error',e=>window.__errors.push(String(e.message||e.target?.src||'resource')) ,true);window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));"
        web.configuration.userContentController.addUserScript(WKUserScript(source:monitor,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web.reload()
        for _ in 0..<150 {
            let home=try? await web.evaluateJavaScript("!!document.querySelector('.cloud-home') && !document.querySelector('dialog[open],[role=dialog]')") as? Bool
            if home==true { return }
            try await Task.sleep(nanoseconds:100_000_000)
        }
        let diagnostic=try? await web.evaluateJavaScript("JSON.stringify({url:location.href,body:document.body?.innerText,bridge:typeof window.cloud,load:document.readyState,errors:window.__errors,entries:performance.getEntriesByType('resource').map(x=>x.name)})")
        XCTFail("Bundled editor did not open. " + String(describing:diagnostic))
    }
}
