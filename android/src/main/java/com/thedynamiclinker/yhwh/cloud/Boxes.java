package com.thedynamiclinker.yhwh.cloud;

import android.content.Context;
import android.content.Intent;
import android.provider.DocumentsContract;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Trusted paths come only from private storage or a persisted system folder picker grant. */
final class Boxes {
    private final Context context;
    private final CloudConnection cloud;
    private final Map<String, JSONObject> boxes = new LinkedHashMap<>();
    private final Path home;
    private BoxFiles.Local config;

    Boxes(Context context) {
        this.context = context;
        home = context.getFilesDir().toPath();
        cloud = new CloudConnection(context);
    }

    void schedule() { BoxJob.schedule(context, cloud.connected()); }
    void cancelTransfers() { cloud.cancel(); }

    private synchronized void initialize() throws Exception {
        if (config != null) return;
        var folder = new BoxFiles.Local(Files.createDirectories(home.resolve(".config/yhwh-cloud")));
        for (String line : BoxFiles.readText(folder, "boxes").split("\n")) {
            if (line.isEmpty()) continue;
            String[] fields = line.split("\t", 3);
            boxes.put(fields[0], describe(fields[0], fields[1], fields[2]));
        }
        config = folder;
        if (boxes.isEmpty()) create("Horeb", null);
    }

    private static JSONObject describe(String id, String name, String path) throws JSONException {
        return new JSONObject().put("id", id).put("name", name).put("path", path);
    }

    static final int FOLDER_ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String LOST_ACCESS =
            "Folder access lost. Open Settings → Boxes → Restore access and choose the same folder.";

    // A new grant restores the original folder in place. Never redirect a box or
    // its existing sync credentials to a different folder selected by mistake.
    synchronized JSONObject acceptFolder(String restore, Uri uri, int flags) throws Exception {
        if (uri == null || !"content".equals(uri.getScheme()) || !DocumentsContract.isTreeUri(uri)
                || (flags & FOLDER_ACCESS) != FOLDER_ACCESS)
            throw new IOException("Choose a writable folder in Android Files and allow access.");
        if (restore != null && !uri.toString().equals(location(restore)))
            throw new IOException("Choose the original folder to restore access. No box was changed.");
        try {
            context.getContentResolver().takePersistableUriPermission(uri, FOLDER_ACCESS);
            return create(null, uri);
        } catch (SecurityException denied) {
            throw new IOException("Android did not grant lasting read and write access. Choose the folder again and allow access.", denied);
        }
    }

    synchronized JSONObject create(String name, Uri grant) throws Exception {
        String path;
        if (grant != null) {
            path = grant.toString();
            name = SharedFolder.root(context.getContentResolver(), grant).name();
        } else {
            name = name.trim();
            if (BoxFiles.path(name).length != 1) throw new IOException("Choose a single name");
            path = home.resolve("Boxes").resolve(name).toString();
        }
        if (BoxFiles.path(name).length != 1) throw new IOException("Choose a different folder");
        for (var existing : boxes.values()) {
            if (existing.getString("path").equals(path)) return existing;
        }
        if (grant == null) Files.createDirectories(home.resolve("Boxes").resolve(name));
        files(path).prepare();
        String id = UUID.randomUUID().toString();
        JSONObject item = describe(id, name, path);
        var text = new StringBuilder();
        for (JSONObject row : boxes.values()) text.append(line(row));
        BoxFiles.writeText(config, "boxes", text.append(line(item)).toString());
        boxes.put(id, item);
        return item;
    }

    private static String line(JSONObject box) throws JSONException {
        return box.getString("id") + "\t" + box.getString("name") + "\t" + box.getString("path") + "\n";
    }

    private synchronized String location(String id) throws Exception {
        if (!boxes.containsKey(id)) throw new IOException("Unknown box");
        return boxes.get(id).getString("path");
    }

    private BoxFiles files(String path) throws IOException {
        if (path.startsWith("content://")) {
            try {
                return new BoxFiles(SharedFolder.root(context.getContentResolver(), Uri.parse(path)));
            } catch (SecurityException revoked) {
                throw new IOException(LOST_ACCESS, revoked);
            }
        }
        Path local = home.getFileSystem().getPath(path).normalize();
        if (!local.startsWith(home.resolve("Boxes")) || !Files.isDirectory(local)) throw new IOException("Folder missing");
        return new BoxFiles(new BoxFiles.Local(local));
    }

    Object request(String method, JSONObject args) throws Exception {
        initialize();
        if (method.equals("boxes")) {
            String active = BoxFiles.readText(config, "active").trim();
            if (!boxes.containsKey(active)) active = boxes.keySet().iterator().next();
            return new JSONObject().put("active", active).put("boxes", new JSONArray(boxes.values()))
                .put("global", BoxFiles.readText(config, "settings"))
                .put("primary", config.file.resolve("settings").toString())
                .put("personal", BoxFiles.readText(config, "settings"));
        }
        if (method.equals("create")) return create(args.getString("name"), null);
        if (method.equals("global")) {
            BoxFiles.writeText(config, "settings", args.getString("text"));
            return null;
        }
        String id = args.getString("box");
        String location = location(id);
        switch (method) {
            case "select":
                BoxFiles.writeText(config, "active", id + "\n");
                return null;
            case "connection": return cloud.describe(id);
            case "connect":
                cloud.save(id, args);
                schedule();
                return new JSONObject().put("temporary", false);
            case "dav": return cloud.request(id, files(location), args);
        }
        BoxFiles box = files(location);
        switch (method) {
            case "snippets":
                var snippets = new JSONArray();
                for (var item : box.snippets().entrySet())
                    snippets.put(new JSONObject().put("name", item.getKey()).put("css", item.getValue()));
                return snippets;
            case "settings": return box.settings();
            case "list": return box.list();
            case "read":
                String file = args.getString("path");
                byte[] bytes = BoxFiles.bytes(box.open(file), 24 << 20);
                box.verify(file, args.opt("expected"));
                return Base64.encodeToString(bytes, Base64.NO_WRAP);
        }
        synchronized (BoxFiles.class) {
            switch (method) {
                case "configure":
                    box.configure(args.getString("text"));
                    return null;
                case "write":
                    var content = new ByteArrayInputStream(Base64.decode(args.getString("data"), 0));
                    return box.write(args.getString("path"), content, args.opt("expected"));
                case "remove":
                    box.remove(args.getString("path"), args.get("expected"));
                    return null;
                default: throw new IOException("Unsupported action " + method);
            }
        }
    }
}
