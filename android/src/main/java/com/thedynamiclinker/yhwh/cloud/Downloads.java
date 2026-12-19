package com.thedynamiclinker.yhwh.cloud;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Base64;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;

/** Export the editor's temporary blob directly into a document the user chooses. */
final class Downloads implements DownloadListener {
    private final CloudActivity activity;
    private final WebView web;
    private final Notebook notebook;
    private final HandlerThread writer = new HandlerThread("Document export");
    private final Handler io;
    private volatile WebMessagePort port;
    private OutputStream output;

    Downloads(CloudActivity activity, WebView web, Notebook notebook) {
        this.activity = activity;
        this.web = web;
        this.notebook = notebook;
        writer.start();
        io = new Handler(writer.getLooper());
    }

    @Override
    public void onDownloadStart(String url, String agent, String disposition, String type, long bytes) {
        if (port != null || !(notebook.internal(Uri.parse(url))
                || url.startsWith("blob:" + notebook.origin() + "/"))) {
            notify(R.string.save_error);
            return;
        }
        // The editor revokes blob URLs a second after clicking its download link.
        // Fetch now, transfer only after Android has given us a destination.
        String script = String.format("""
            (() => {
              const file = fetch(%s).then(r => {
                if (!r.ok) throw Error();
                return r.blob();
              });
              function connect(e) {
                if (e.data !== "export" || !e.ports.length) return;
                window.removeEventListener("message", connect);
                const port = e.ports[0];
                let pos = 0;
                port.onmessage = async () => {
                  try {
                    const blob = await file;
                    if (pos >= blob.size) return port.postMessage("!done");
                    const part = blob.slice(pos, pos + 32768);
                    pos += part.size;
                    port.postMessage(btoa(String.fromCharCode(...new Uint8Array(await part.arrayBuffer()))));
                  } catch { port.postMessage("!error"); }
                };
              }
              window.addEventListener("message", connect);
            })()
            """, JSONObject.quote(url));
        WebMessagePort[] channel = web.createWebMessageChannel();
        port = channel[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort source, WebMessage message) {
                if (source != port || output == null) return;
                try {
                    String data = message.getData();
                    if ("!done".equals(data)) {
                        output.close();
                        finish(R.string.saved);
                    } else if ("!error".equals(data) || data == null) {
                        finish(R.string.save_error);
                    } else {
                        output.write(Base64.decode(data, Base64.NO_WRAP));
                        next();
                    }
                } catch (IOException | IllegalArgumentException e) {
                    finish(R.string.save_error);
                }
            }
        }, io);
        web.evaluateJavascript(script, ignored -> {
            if (port == null) return;
            web.postWebMessage(new WebMessage("export", new WebMessagePort[]{channel[1]}),
                Uri.parse(notebook.origin()));
            try {
                activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .setType(type == null ? "application/octet-stream" : type)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .putExtra(Intent.EXTRA_TITLE, URLUtil.guessFileName(url, disposition, type)),
                    CloudActivity.SAVE);
            } catch (ActivityNotFoundException e) {
                io.post(() -> finish(R.string.save_error));
            }
        });
    }

    void save(Uri uri) {
        io.post(() -> {
            if (port == null) return;
            if (uri == null) {
                finish(0);
                return;
            }
            try {
                output = activity.getContentResolver().openOutputStream(uri, "wt");
                if (output == null) finish(R.string.save_error);
                else next();
            } catch (IOException | SecurityException e) {
                finish(R.string.save_error);
            }
        });
    }

    private void next() {
        port.postMessage(new WebMessage("next"));
    }

    private void notify(int message) {
        activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_SHORT).show());
    }

    private void finish(int message) {
        if (output != null) {
            try { output.close(); } catch (IOException ignored) {}
            output = null;
        }
        if (port != null) port.close();
        port = null;
        if (message != 0) notify(message);
    }

    void close() {
        io.post(() -> finish(0));
        writer.quitSafely();
    }
}
