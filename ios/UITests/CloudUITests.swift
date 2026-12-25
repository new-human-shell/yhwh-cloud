import XCTest

final class CloudUITests: XCTestCase {
    func testHomeBrowseAndAgent() {
        let app=XCUIApplication(); app.launch()
        let browse=app.buttons["Browse files"]
        guard browse.waitForExistence(timeout:30) else { XCTFail(app.debugDescription);return }
        let agent=app.buttons["Connect agent"].firstMatch
        XCTAssertTrue(agent.exists); agent.tap()
        let account=app.descendants(matching:.any).matching(NSPredicate(format:"label == %@", "Connect ChatGPT")).firstMatch
        XCTAssertTrue(account.waitForExistence(timeout:15))
        account.tap()
        XCTAssertTrue(app.buttons["Continue with ChatGPT"].waitForExistence(timeout:10))
    }
}
