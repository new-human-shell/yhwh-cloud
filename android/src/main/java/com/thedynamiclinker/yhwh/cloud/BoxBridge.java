package com.thedynamiclinker.yhwh.cloud;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A bridge exclusively for bundled code. There is no network-loaded document in this WebView. */
final class BoxBridge {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final ExecutorService LOCAL = Executors.newSingleThreadExecutor();
    private static final ExecutorService FILES = Executors.newFixedThreadPool(2);
    private static final ExecutorService NETWORK = Executors.newFixedThreadPool(3);
    private final LocalActivity activity;
    private final Runnable finished;
    private final Context context;
    private final WebView web;
    private volatile boolean closed;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    BoxBridge(WebView web, LocalActivity activity, Runnable finished) {
        this.web = web;
        this.activity = activity;
        this.context = web.getContext().getApplicationContext();
        this.finished = finished;
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new BoxAssets(context));
        web.addJavascriptInterface(this, "YhwhAndroid");
        web.loadUrl(BoxAssets.ORIGIN + (activity == null ? "sync.html" : "index.html"));
    }

    void close() {
        closed = true;
        web.removeJavascriptInterface("YhwhAndroid");
        web.destroy();
    }

    @JavascriptInterface public void call(String message) {
        try {
            JSONObject request = new JSONObject(message);
            String method = request.getString("method");
            Object id = request.get("id");
            JSONObject payload = request.optJSONObject("args");
            JSONObject args = payload == null ? new JSONObject() : payload;
            if ("done".equals(method) && finished != null) {
                MAIN.post(() -> { if (!closed) finished.run(); });
                return;
            }
            if (activity != null && ("chooseBox".equals(method) || "importFile".equals(method)
                    || "openWeb".equals(method))) {
                MAIN.post(() -> {
                    if (closed) return;
                    try { activity.action(method, id, args); }
                    catch (Exception e) { reply(id, null, e); }
                });
                return;
            }
            ExecutorService pool = switch (method) {
                case "trash" -> args.has("url") ? NETWORK : LOCAL;
                case "discover", "connect", "upload", "download", "remoteList", "deleteRemote" -> NETWORK;
                case "fastList", "localList", "revision", "duplicate", "getState", "putState" -> FILES;
                default -> LOCAL;
            };
            pool.execute(() -> {
                if (closed && pool != LOCAL) return;
                try { reply(id, run(method, args), null); }
                catch (Exception e) { reply(id, null, e); }
            });
        } catch (JSONException ignored) {
            // Malformed calls have no reliable callback identifier.
        }
    }

    void complete(Object id, Work task) {
        FILES.execute(() -> {
            try { reply(id, task.run(), null); }
            catch (Exception e) { reply(id, null, e); }
        });
    }

    interface Work { Object run() throws Exception; }

    void reply(Object id, Object value, Exception error) {
        if (closed) return;
        String reason = null;
        if (error != null) {
            reason = error.getMessage();
            if (reason == null || reason.isEmpty()) reason = "Couldn’t complete this operation.";
        }
        JSONArray result = new JSONArray().put(id).put(value).put(reason);
        String code = "window.yhwhReply.apply(null," + result + ")";
        MAIN.post(() -> { if (!closed) web.evaluateJavascript(code, null); });
    }

    private static JSONArray listing(Map<String, String> values) throws JSONException {
        JSONArray rows = new JSONArray();
        for (Map.Entry<String, String> entry : values.entrySet()) {
            rows.put(new JSONObject().put("path", entry.getKey()).put("rev", entry.getValue()));
        }
        return rows;
    }

    private static JSONObject settings(BoxFiles files) throws Exception {
        Path path = files.internal(".yhwh/settings");
        if (Files.notExists(path)) BoxFiles.atomic(path, new byte[0]);
        Path dir = files.internal(".obsidian/snippets");
        JSONArray snippets = new JSONArray();
        if (Files.isDirectory(dir)) {
            ArrayList<String> names = new ArrayList<>();
            try (DirectoryStream<Path> entries = Files.newDirectoryStream(dir, "*.css")) {
                for (Path item : entries) if (Files.isRegularFile(item)) names.add(item.getFileName().toString());
            }
            Collections.sort(names);
            for (String name : names) {
                Path source = files.internal(".obsidian/snippets/" + name);
                snippets.put(new JSONObject().put("name", name).put("css", BoxFiles.text(source)));
            }
        }
        return new JSONObject().put("options", new JSONObject(BoxFiles.lines(path))).put("snippets", snippets);
    }

    private static String nullable(JSONObject args, String name) throws JSONException {
        if (!args.has(name)) throw new JSONException("Missing revision: " + name);
        return args.isNull(name) ? null : args.getString(name);
    }

    private Object run(String method, JSONObject args) throws Exception {
        BoxStore store = new BoxStore(context);
        if ("boot".equals(method)) return store.boot();
        if ("discover".equals(method)) return new JSONArray(new BoxDav(args.getString("url"),
            args.getString("username"), args.getString("password")).folders());
        BoxStore.Box box = store.get(args.getString("boxId"));
        if (args.has("url") && !"connect".equals(method)) box.check(args);
        switch (method) {
            case "activate" -> { store.activate(box.id); return box.info(); }
            case "connect" -> {
                JSONObject result = store.connect(box, args);
                BoxJob.schedule(context, store.connected());
                return result;
            }
            case "getState" -> { box.check(args); return store.state(box, null); }
            case "putState" -> { box.check(args); return store.state(box, args.getJSONObject("state")); }
            case "remoteList" -> { box.check(args); return listing(box.dav().list()); }
        }
        BoxFiles files = box.files();
        switch (method) {
            case "fastList" -> { return new JSONArray(files.list(false).keySet()); }
            case "localList" -> { return listing(files.list()); }
            case "settings" -> { return settings(files); }
            case "configure" -> {
                Path destination = files.internal(".yhwh/settings");
                Map<String,String> values = BoxFiles.lines(destination);
                JSONObject options = args.getJSONObject("options");
                for (var it = options.keys(); it.hasNext();) {
                    String key = it.next();
                    values.put(key, options.getString(key));
                }
                BoxFiles.lines(destination, values);
                return null;
            }
        }
        String name = args.getString("path");
        switch (method) {
            case "revision" -> { return BoxFiles.revision(files.file(name)); }
            case "read" -> {
                Path source = files.file(name);
                String rev = BoxFiles.revision(source);
                String text = BoxFiles.text(source);
                BoxFiles.require(source, rev);
                return new JSONObject().put("text", text).put("rev", rev);
            }
            case "attachment" -> {
                Path target = files.file(name);
                if (!Files.isRegularFile(target)) throw new IOException("Missing attachment");
                return BoxAssets.ORIGIN + "media/" + box.id + "/" + Uri.encode(name, "/");
            }
            case "deleteRemote" -> {
                box.check(args);
                if (BoxFiles.revision(files.file(name)) != null) throw new IOException("Local copy restored.");
                box.dav().delete(name, args.getString("remote"));
                return null;
            }
        }
        String local = nullable(args, "local");
        switch (method) {
            case "write" -> {
                String rev = files.write(name, local, args.getString("text"));
                return new JSONObject().put("rev", rev);
            }
            case "rename" -> {
                String rev = files.move(name, args.getString("local"), args.getString("to"));
                return new JSONObject().put("rev", rev);
            }
            case "duplicate" -> { files.duplicate(name, args.getString("local"), args.getString("copy")); return null; }
            case "trash" -> {
                if (args.has("url")) box.dav().confirmAbsent(name);
                files.move(name, args.getString("local"), null);
                return null;
            }
            case "upload" -> {
                box.check(args);
                String remote = box.dav().upload(files, name, args.getString("local"), nullable(args, "remote"));
                return new JSONObject().put("local", local).put("remote", remote);
            }
            case "download" -> {
                box.check(args);
                String remote = args.getString("remote");
                String rev = box.dav().download(files, name, local, remote);
                return new JSONObject().put("local", rev).put("remote", remote);
            }
            default -> throw new IOException("Unknown operation: " + method);
        }
    }
}
