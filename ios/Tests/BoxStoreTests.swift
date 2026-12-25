import XCTest
@testable import YHWHCloud

final class BoxStoreTests: XCTestCase {
    func testOfflineRestartAndConditionalWrites() async throws {
        let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        let store=try BoxStore(directory:dir)
        let index=try await store.call("boxes",[:]) as! Fields
        let box=try XCTUnwrap(index["active"] as? String)
        let offline=try await store.call("connection",["box":box])
        XCTAssertTrue(offline is NSNull)
        let path="Family/First note.md"
        let args: Fields=["box":box,"path":path,"expected":NSNull(),"data":Data("Hello".utf8).base64EncodedString()]
        let current=try await store.call("write",args) as! Fields
        do { _=try await store.call("write",args);XCTFail("Existing file replaced") } catch is BoxError {}
        var changed=args;changed["expected"]=current;changed["data"]=Data("Hello again".utf8).base64EncodedString()
        let next=try await store.call("write",changed) as! Fields
        do { _=try await store.call("remove",["box":box,"path":path,"expected":current]);XCTFail("Stale removal") } catch is BoxError {}
        let restarted=try BoxStore(directory:dir)
        let contents=try await restarted.call("read",["box":box,"path":path]) as? String
        XCTAssertEqual(contents,changed["data"] as? String)
        _=try await restarted.call("remove",["box":box,"path":path,"expected":next])
        let list=try await restarted.call("list",["box":box]) as? [Fields]
        XCTAssertEqual(list?.count,0)
        for bad in ["../outside",".yhwh/settings","a//b"] {
            do { _=try await restarted.call("write",["box":box,"path":bad,"data":""]);XCTFail("Unexpected path") } catch is BoxError {}
        }
    }
}
