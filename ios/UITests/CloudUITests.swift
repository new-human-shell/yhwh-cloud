import XCTest

final class CloudUITests: XCTestCase {
    func testHomeBrowseAndAgent() {
        let app=XCUIApplication(); app.launch()
        let browse=app.buttons["Browse files"]
        XCTAssertTrue(browse.waitForExistence(timeout:30))
        let agent=app.buttons["Connect agent"].firstMatch
        XCTAssertTrue(agent.exists); agent.tap()
        XCTAssertTrue(app.buttons["Continue with ChatGPT"].waitForExistence(timeout:15))
    }
}
