import XCTest

final class CloudUITests: XCTestCase {
    private func waitFor(_ element:XCUIElement, _ app:XCUIApplication) -> Bool {
        if element.waitForExistence(timeout:75) { return true }
        let picture=XCTAttachment(screenshot:app.screenshot())
        picture.name="Cloud phone screen";picture.lifetime = .keepAlways;add(picture)
        XCTFail(app.debugDescription);return false
    }
    func testHomeBrowseAndAgent() {
        let app=XCUIApplication(); app.launch()
        guard waitFor(app.buttons["Browse files"],app) else { return }
        let agent=app.buttons["Connect agent"].firstMatch
        guard waitFor(agent,app) else { return };agent.tap()
        let account=app.descendants(matching:.any).matching(NSPredicate(format:"label == %@", "Connect ChatGPT")).firstMatch
        guard waitFor(account,app) else { return };account.tap()
        _=waitFor(app.buttons["Continue with ChatGPT"],app)
    }
}
