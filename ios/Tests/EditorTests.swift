import XCTest
import WebKit
@testable import YHWHCloud

final class EditorTests: XCTestCase {
    @MainActor func testFirstLaunchAndAgentShareTheRealWindow() async throws {
        let root = try XCTUnwrap(UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .compactMap { $0.rootViewController as? CloudEditor }
            .first)
        let editor=try XCTUnwrap(root.view.subviews.compactMap{$0 as? WKWebView}.first)
        func waitFor(_ script:String, in view:WKWebView) async throws -> Bool {
            for _ in 0..<300 {
                if (try? await view.evaluateJavaScript(script) as? Bool)==true {return true}
                try await Task.sleep(nanoseconds:100_000_000)
            }
            let state=try? await view.evaluateJavaScript("JSON.stringify({url:location.href,body:document.body?.innerText,ready:document.readyState,source:document.scripts.length})")
            XCTFail("Real app window failed to show the requested control. " + String(describing:state))
            return false
        }
        guard try await waitFor("!!document.querySelector('.cloud-home') && !document.querySelector('dialog[open],[role=dialog]')",in:editor) else {return}
        // Click the actual welcome button, passing through the WK native bridge.
        _=try await editor.evaluateJavaScript("document.querySelector('.cloud-home .agent-launch').click();true")
        for _ in 0..<100 where root.presentedViewController == nil { try await Task.sleep(nanoseconds:100_000_000) }
        let workshop=try XCTUnwrap(root.presentedViewController as? WorkshopController)
        let tools=try XCTUnwrap(workshop.view.subviews.compactMap{$0 as? WKWebView}.first)
        guard try await waitFor("document.querySelector('#ws-dialog')?.open === true",in:tools) else {return}
        let signedInUI=try await tools.evaluateJavaScript("document.querySelector('#ws-account-name').click();document.querySelector('#ws-login')?.getBoundingClientRect().width > 0") as? Bool
        XCTAssertEqual(signedInUI,true)
        _=try await tools.evaluateJavaScript("document.querySelector('#ws-done').click();document.querySelector('#agent-done').click();true")
    }
}
