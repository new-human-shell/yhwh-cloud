import Foundation
import Security

typealias Fields = [String: Any]

struct BoxError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

private struct Box: Codable {
    let id: String
    let name: String
    var bookmark: Data?
    var info: Fields { ["id": id, "name": name, "path": bookmark == nil ? "Boxes/" + name : "files://"+name] }
}

private final class NoDAVRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

actor BoxStore {
    private let fm = FileManager.default
    private let documents: URL
    private let state: URL
    private var boxes: [Box] = []
    private var loaded = false
    private let transfers = URLSession(configuration: .ephemeral, delegate: NoDAVRedirects(), delegateQueue: nil)

    init(directory: URL? = nil) throws {
        if let directory {
            documents=directory.appendingPathComponent("Boxes"); state=directory.appendingPathComponent("Config"); return
        }
        documents = try fm.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("Boxes")
        state = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("YHWHCloud")
    }
    private func initialize() throws {
        if loaded { return }
        for path in [documents, state] { try fm.createDirectory(at: path, withIntermediateDirectories: true) }
        let index = state.appendingPathComponent("boxes.json")
        if fm.fileExists(atPath: index.path) { boxes = try JSONDecoder().decode([Box].self, from: Data(contentsOf: index)) }
        if boxes.isEmpty { _ = try create("Horeb", nil) }
        loaded = true
    }
    private func create(_ name: String, _ grant: URL?) throws -> Fields {
        guard try parts(name).count == 1 else { throw BoxError("Choose a folder name.") }
        if grant == nil, let box = boxes.first(where: { $0.name == name && $0.bookmark == nil }) { return box.info }
        if let grant {
            for box in boxes where box.bookmark != nil {
                if let old = try? root(box), old.standardizedFileURL == grant.standardizedFileURL { return box.info }
            }
        }
        let bookmark = try grant?.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        let box = Box(id: UUID().uuidString, name: name, bookmark: bookmark)
        if grant == nil { try fm.createDirectory(at: try root(box), withIntermediateDirectories: true) }
        let next = boxes + [box]
        try JSONEncoder().encode(next).write(to: state.appendingPathComponent("boxes.json"), options: .atomic)
        boxes = next
        return box.info
    }
    func picked(_ url: URL) throws -> Fields {
        try initialize()
        guard url.startAccessingSecurityScopedResource() else { throw BoxError("Files did not grant access to this folder.") }
        defer { url.stopAccessingSecurityScopedResource() }
        return try create(url.lastPathComponent, url)
    }
    private func root(_ box: Box) throws -> URL {
        guard let data = box.bookmark else { return documents.appendingPathComponent(box.name) }
        var stale = false
        return try URL(resolvingBookmarkData: data, options: .withoutUI, relativeTo: nil, bookmarkDataIsStale: &stale)
    }
    private func parts(_ path: String, hidden: Bool = false) throws -> [String] {
        let pieces = path.components(separatedBy: "/")
        guard !pieces.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." || (!hidden && $0.hasPrefix(".")) || $0.contains("\\") || $0.rangeOfCharacter(from: .controlCharacters) != nil }) else { throw BoxError("Invalid file path.") }
        return pieces
    }
    private func file(_ root: URL, _ path: String, hidden: Bool = false) throws -> URL {
        var at = root
        for part in try parts(path, hidden: hidden) {
            at.appendPathComponent(part)
            if (try? fm.destinationOfSymbolicLink(atPath: at.path)) != nil { throw BoxError("A symbolic link is outside this box.") }
        }
        return at
    }
    private func text(_ url: URL) throws -> String {
        guard fm.fileExists(atPath: url.path) else { return "" }
        return try String(contentsOf: url, encoding: .utf8)
    }
    private func stat(_ url: URL, _ path: String) throws -> Fields {
        let v = try url.resourceValues(forKeys: [.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey,.contentModificationDateKey])
        guard v.isRegularFile == true, v.isSymbolicLink != true, let size=v.fileSize, let date=v.contentModificationDate else { throw BoxError("Choose a regular file.") }
        return ["path":path,"size":size,"mtime":Int64((date.timeIntervalSince1970 * 1000).rounded())]
    }
    private func check(_ url: URL, _ path: String, _ expected: Any?) throws {
        guard let expected else { return }
        if expected is NSNull {
            if !fm.fileExists(atPath: url.path) { return }
        } else if let old = expected as? Fields, let now = try? stat(url,path),
                  let a = old["size"] as? NSNumber, let b = old["mtime"] as? NSNumber,
                  a.int64Value == (now["size"] as? NSNumber)?.int64Value,
                  b.int64Value == (now["mtime"] as? NSNumber)?.int64Value { return }
        throw BoxError("File changed. Refresh before saving.")
    }
    private func install(_ temp: URL, at dest: URL, path: String, expected: Any?) throws -> Fields {
        try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Stage on the destination filesystem (including Files providers), then publish atomically.
        let staged = dest.deletingLastPathComponent().appendingPathComponent("."+UUID().uuidString)
        try fm.copyItem(at: temp, to: staged)
        defer { try? fm.removeItem(at: staged) }
        try check(dest,path,expected)
        if fm.fileExists(atPath: dest.path) { _ = try fm.replaceItemAt(dest, withItemAt: staged) }
        else { try fm.moveItem(at: staged, to: dest) }
        return try stat(dest,path)
    }
    private func secret(_ id: String, save: Fields? = nil) throws -> Fields? {
        let query: Fields = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"YHWHCloud.WebDAV",kSecAttrAccount as String:id]
        if let save {
            if save.isEmpty {
                let code = SecItemDelete(query as CFDictionary)
                guard code == errSecSuccess || code == errSecItemNotFound else { throw BoxError("Could not remove the saved account.") }
                return nil
            }
            let bytes = try JSONSerialization.data(withJSONObject: save)
            let update = [kSecValueData as String:bytes]
            var code = SecItemUpdate(query as CFDictionary, update as CFDictionary)
            if code == errSecItemNotFound {
                var insert=query; insert[kSecValueData as String]=bytes; insert[kSecAttrAccessible as String]=kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                code=SecItemAdd(insert as CFDictionary,nil)
            }
            guard code == errSecSuccess else { throw BoxError("Could not save this account in Keychain.") }
            return save
        }
        // The local editor can open offline before the device has ever granted
        // Keychain access. Consult Keychain only for boxes with a saved login.
        if !UserDefaults.standard.bool(forKey:"dav.connected."+id) { return nil }
        var get = query; get[kSecReturnData as String] = true
        var value: CFTypeRef?
        let code = SecItemCopyMatching(get as CFDictionary,&value)
        if code == errSecItemNotFound { return nil }
        guard code == errSecSuccess, let bytes=value as? Data else { throw BoxError("Unlock this device to read the cloud connection.") }
        return try JSONSerialization.jsonObject(with: bytes) as? Fields
    }
    private func endpoint(_ s: String) throws -> URL {
        guard var c = URLComponents(string:s), c.scheme == "https", c.host?.isEmpty == false, c.user == nil, c.password == nil, c.query == nil, c.fragment == nil else { throw BoxError("Enter an HTTPS WebDAV URL without credentials or a query.") }
        if !c.path.hasSuffix("/") { c.path += "/" }
        guard let url=c.url else { throw BoxError("Invalid URL.") }; return url
    }
    func call(_ method: String, _ args: Fields) async throws -> Any {
        try initialize()
        let s = { (key: String) in args[key] as? String ?? "" }
        let global = state.appendingPathComponent("settings")
        switch method {
        case "boxes":
            let prefs = try text(global)
            return ["boxes":boxes.map(\.info),"active":UserDefaults.standard.string(forKey:"activeBox") ?? boxes[0].id,"global":prefs,"personal":prefs,"primary":"Settings"] as Fields
        case "create": return try create(s("name").trimmingCharacters(in: .whitespacesAndNewlines),nil)
        case "global": try s("text").write(to:global,atomically:true,encoding:.utf8); return NSNull()
        default: break
        }
        guard let box=boxes.first(where:{$0.id==s("box")}) else { throw BoxError("Choose an existing box.") }
        if method=="select" { UserDefaults.standard.set(box.id,forKey:"activeBox"); return NSNull() }
        if method=="connect" {
            var config: Fields = [:]
            if !s("url").isEmpty { config=["url":try endpoint(s("url")).absoluteString,"user":s("user"),"password":s("password")] }
            _ = try secret(box.id,save:config)
            UserDefaults.standard.set(!config.isEmpty,forKey:"dav.connected."+box.id)
            let connected = try boxes.contains { try secret($0.id) != nil }
            UserDefaults.standard.set(connected,forKey:"hasCloudConnections")
            return ["temporary":false]
        }
        if method=="connection" {
            guard var config=try secret(box.id) else { return NSNull() }
            config.removeValue(forKey:"password"); return config
        }
        let folder=try root(box)
        let scoped=box.bookmark != nil
        if scoped && !folder.startAccessingSecurityScopedResource() { throw BoxError("Restore folder access in Files.") }
        defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
        let path=s("path")
        switch method {
        case "list":
            var result: [Fields]=[]
            var failure: Error?
            guard let entries=fm.enumerator(at:folder,includingPropertiesForKeys:[.isRegularFileKey,.isSymbolicLinkKey],options:[.skipsHiddenFiles],errorHandler:{ _,error in failure=error;return false }) else { throw BoxError("Could not list this folder.") }
            while let url=entries.nextObject() as? URL {
                let attrs=try url.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey])
                if attrs.isSymbolicLink==true { entries.skipDescendants(); continue }
                if attrs.isRegularFile==true {
                    let relative=url.pathComponents.dropFirst(folder.pathComponents.count).joined(separator:"/")
                    result.append(try stat(url,relative))
                }
            }
            if let failure { throw failure }; return result
        case "settings","configure":
            let dest=try file(folder,".yhwh/settings",hidden:true)
            if method=="settings" { return try text(dest) }
            try fm.createDirectory(at:dest.deletingLastPathComponent(),withIntermediateDirectories:true)
            try s("text").write(to:dest,atomically:true,encoding:.utf8); return NSNull()
        case "snippets":
            var snippets: [String:String]=[:]
            for p in [".obsidian/snippets",".yhwh/snippets"] {
                let dir=try file(folder,p,hidden:true)
                guard fm.fileExists(atPath:dir.path) else { continue }
                for u in try fm.contentsOfDirectory(at:dir,includingPropertiesForKeys:nil) where u.pathExtension=="css" {
                    let checked=try file(folder,p+"/"+u.lastPathComponent,hidden:true)
                    if (try? stat(checked,u.lastPathComponent)) != nil { snippets[u.deletingPathExtension().lastPathComponent]=try text(checked) }
                }
            }
            return snippets.sorted{$0.key<$1.key}.map{["name":$0.key,"css":$0.value]}
        case "read":
            let url=try file(folder,path); try check(url,path,args["expected"]); _=try stat(url,path)
            return try Data(contentsOf:url).base64EncodedString()
        case "write":
            guard let data=Data(base64Encoded:s("data")) else { throw BoxError("Invalid file data.") }
            let stage=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? fm.removeItem(at:stage) }
            try data.write(to:stage)
            return try install(stage,at:file(folder,path),path:path,expected:args["expected"])
        case "remove":
            guard args["expected"] is Fields else { throw BoxError("Refresh before removing this file.") }
            let url=try file(folder,path)
            let trash=try file(folder,".yhwh/trash/"+UUID().uuidString+"/"+path,hidden:true)
            try fm.createDirectory(at:trash.deletingLastPathComponent(),withIntermediateDirectories:true)
            try check(url,path,args["expected"]); try fm.moveItem(at:url,to:trash); return NSNull()
        case "dav": return try await dav(box,folder,args)
        default: throw BoxError("Unknown box operation.")
        }
    }
    private func dav(_ box: Box, _ folder: URL, _ args: Fields) async throws -> Fields {
        guard let config=try secret(box.id), let base=config["url"] as? String,
              let user=config["user"] as? String, let password=config["password"] as? String else { throw BoxError("Connect the box first.") }
        let method=args["method"] as? String ?? ""
        guard ["PROPFIND","GET","MKCOL","PUT","DELETE"].contains(method) else { throw BoxError("Invalid WebDAV method.") }
        var url=try endpoint(base)
        let path=args["path"] as? String ?? ""
        if !path.isEmpty {
            let dir=path.hasSuffix("/")
            for component in try parts(dir ? String(path.dropLast()) : path) { url.appendPathComponent(component,isDirectory:false) }
            if dir { url.appendPathComponent("",isDirectory:true) }
        }
        var req=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:900)
        req.httpMethod=method
        req.setValue("Basic "+Data((user+":"+password).utf8).base64EncodedString(),forHTTPHeaderField:"Authorization")
        for (k,v) in args["headers"] as? [String:String] ?? [:] where ["depth","if-match","if-none-match","content-type","accept"].contains(k.lowercased()) {
            req.setValue(v,forHTTPHeaderField:k)
        }
        let upload=args["upload"] as? String, download=args["download"] as? String, compare=args["compare"] as? String
        guard (upload==nil || method=="PUT"), ((download==nil && compare==nil) || method=="GET") else { throw BoxError("Invalid WebDAV transfer.") }
        let staged: URL, response: URLResponse
        if let upload {
            let source=try file(folder,upload)
            try check(source,upload,args["expected"]); _=try stat(source,upload)
            let snapshot=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? fm.removeItem(at:snapshot) }; try fm.copyItem(at:source,to:snapshot)
            try check(source,upload,args["expected"])
            let (_,http)=try await transfers.upload(for:req,fromFile:snapshot)
            guard let http=http as? HTTPURLResponse else { throw BoxError("Invalid WebDAV response.") }
            return ["status":http.statusCode,"etag":http.value(forHTTPHeaderField:"ETag") ?? "","data":""]
        }
        if let data=args["data"] as? String { req.httpBody=Data(base64Encoded:data) }
        (staged,response)=try await transfers.download(for:req)
        defer { try? fm.removeItem(at:staged) }
        guard let http=response as? HTTPURLResponse else { throw BoxError("Invalid WebDAV response.") }
        var result: Fields=["status":http.statusCode,"etag":http.value(forHTTPHeaderField:"ETag") ?? "","data":""]
        if http.statusCode==200,let download {
            result["file"]=try install(staged,at:file(folder,download),path:download,expected:args["expected"])
        } else if http.statusCode==200,let compare {
            let local=try file(folder,compare); try check(local,compare,args["expected"]); _=try stat(local,compare)
            result["equal"]=fm.contentsEqual(atPath:local.path,andPath:staged.path)
        } else if (200..<300).contains(http.statusCode), ["PROPFIND","GET"].contains(method) {
            result["data"]=try Data(contentsOf:staged).base64EncodedString()
        }
        return result
    }
}
