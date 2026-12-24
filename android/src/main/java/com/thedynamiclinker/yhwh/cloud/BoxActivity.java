package com.thedynamiclinker.yhwh.cloud;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.IOException;
import java.net.URLConnection;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Only bundled code runs in this WebView. The remote notebook uses a separate, unprivileged Activity. */
public final class BoxActivity extends Activity {
    static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int FOLDER = 1, FILES = 2;
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newFixedThreadPool(2);
    static int visible;
    private WebView web;
    private Boxes boxes;
    private Object picking;
    private String restoring;
    private ValueCallback<Uri[]> fileCallback;

    @Override @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle state) {
        super.onCreate(state);
        boxes = new Boxes(getApplicationContext());
        disk.execute(boxes::schedule);
        var frame = new FrameLayout(this);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                var edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        web = new WebView(this);
        frame.addView(web);
        setContentView(frame);
        web.setBackgroundColor(getColor(R.color.everforest));
        configure(web);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent().addCategory(Intent.CATEGORY_OPENABLE), FILES);
                } catch (RuntimeException e) {
                    callback.onReceiveValue(null);
                    fileCallback = null;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidCloud");
        web.loadUrl(ORIGIN + "index.html");
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
    }

    @SuppressLint("SetJavaScriptEnabled")
    static void configure(WebView web) {
        var settings = web.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        web.setWebViewClient(new Assets(web.getContext().getAssets()));
    }

    private static final class Assets extends WebViewClient {
        private final android.content.res.AssetManager assets;
        Assets(android.content.res.AssetManager assets) { this.assets = assets; }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (url.startsWith(ORIGIN)) {
                String path = request.getUrl().getPath().substring(1);
                if (!path.contains("..") && !path.contains("\\")) try {
                    String mime = path.endsWith(".js") || path.endsWith(".mjs") ? "application/javascript"
                        : path.endsWith(".css") ? "text/css"
                        : path.endsWith(".svg") ? "image/svg+xml"
                        : URLConnection.guessContentTypeFromName(path);
                    return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap(
                        "Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                        + "img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; "
                        + "frame-src 'none'; base-uri 'none'; form-action 'none'"), assets.open(path));
                } catch (IOException ignored) {}
            }
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Missing asset", null, null);
        }
    }

    private final class Bridge {
        @JavascriptInterface public void request(String json) {
            Object id = null;
            try {
                JSONObject call = new JSONObject(json);
                id = call.get("id");
                dispatch(id, call.getString("method"), call.optJSONObject("args"));
            } catch (Exception error) { reply(id, null, error); }
        }
    }

    private void dispatch(Object id, String method, JSONObject arguments) {
        JSONObject args = arguments == null ? new JSONObject() : arguments;
        Runnable action = () -> {
            try {
                if (method.equals("agent")) {
                    startActivity(new Intent(this, app.optagent.AgentActivity.class));
                } else if (method.equals("updates")) {
                    startActivity(new Intent(this, org.yhwh.updates.SuiteUpdatesActivity.class));
                } else if (method.equals("agentStyle")) {
                    reply(id, new JSONObject(app.optagent.SettingsAdapter.read(this)), null);
                    return;
                } else if (method.equals("server")) {
                    startActivity(new Intent(this, CloudActivity.class).setAction(getPackageName() + ".SERVER"));
                } else if (method.equals("open")) {
                    Uri uri = Uri.parse(args.getString("url"));
                    if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null)
                        throw new IOException("Choose an HTTPS link");
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } else if (method.equals("create") && args.optBoolean("pick")) {
                    if (picking != null) throw new IOException("Another folder picker is open");
                    String restore = args.has("restore") ? args.getString("restore") : null;
                    try {
                        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                                .addFlags(Boxes.FOLDER_ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), FOLDER);
                    } catch (ActivityNotFoundException | SecurityException blocked) {
                        pickerHelp();
                        reply(id, null, null);
                        return;
                    }
                    picking = id;
                    restoring = restore;
                    return;
                } else {
                    reply(id, boxes.request(method, args), null);
                    return;
                }
                reply(id, null, null);
            } catch (Exception error) { reply(id, null, error); }
        };
        if (method.equals("agent") || method.equals("updates") || method.equals("server") || method.equals("open") || method.equals("create") && args.optBoolean("pick"))
            runOnUiThread(action);
        else if (method.equals("dav")) network.execute(action);
        else disk.execute(action);
    }

    // Storage Access Framework grants come from Files. App settings cannot
    // grant a folder, but they can help when the picker itself is disabled.
    private void pickerHelp() {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this)
                .setTitle("Android Files is unavailable")
                .setMessage("Check that Files is enabled in Android Settings, then choose the folder again. Your device may restrict folder access.")
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton("Open settings", (dialog, which) -> {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS));
                    } catch (ActivityNotFoundException | SecurityException unavailable) {
                        android.widget.Toast.makeText(this, "Open Android Settings, then Apps and Files.",
                                android.widget.Toast.LENGTH_LONG).show();
                    }
                }).show();
    }

    private void reply(Object id, Object result, Exception error) {
        String js = response(id, result, error);
        runOnUiThread(() -> { if (!isDestroyed()) web.evaluateJavascript(js, null); });
    }

    static String response(Object id, Object result, Exception error) {
        try {
            var response = new JSONObject().put("id", id).put("result", result == null ? JSONObject.NULL : result);
            if (error != null) response.put("error", error.getMessage() == null ? "Operation failed" : error.getMessage());
            return "window.cloudReply(" + response + ")";
        } catch (JSONException impossible) { throw new IllegalArgumentException(impossible); }
    }

    @Override protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (code == FILES && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, intent));
            fileCallback = null;
        }
        if (code == FOLDER && picking != null) {
            Object id = picking;
            String restore = restoring;
            picking = null;
            restoring = null;
            if (result != RESULT_OK) { reply(id, null, null); return; }
            disk.execute(() -> {
                try {
                    Uri uri = intent == null ? null : intent.getData();
                    reply(id, boxes.acceptFolder(restore, uri, intent == null ? 0 : intent.getFlags()), null);
                } catch (Exception error) { reply(id, null, error); }
            });
        }
    }

    private void back() {
        web.evaluateJavascript("window.boxBack?.()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override @SuppressLint("GestureBackNavigation")
    public void onBackPressed() { back(); }

    @Override protected void onStart() {
        super.onStart();
        visible++;
    }

    @Override protected void onStop() {
        visible--;
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.refreshAgentStyle?.()", null);
    }

    @Override protected void onPause() {
        web.evaluateJavascript("window.flushBox?.()", null);
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        web.destroy();
        disk.shutdown();
        network.shutdown();
        super.onDestroy();
    }
}
