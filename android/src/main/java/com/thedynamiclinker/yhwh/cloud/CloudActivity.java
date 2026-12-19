package com.thedynamiclinker.yhwh.cloud;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.text.InputType;
import android.widget.EditText;
import android.webkit.ServiceWorkerController;
import org.json.JSONArray;
import org.json.JSONException;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

public final class CloudActivity extends Activity {
    private Notebook notebook;
    private static final int OPEN = 1;
    static final int SAVE = 2;
    private WebView web;
    private Downloads downloads;
    private ValueCallback<Uri[]> fileSelection;
    private AlertDialog retry;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout container = new FrameLayout(this);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            container.setOnApplyWindowInsetsListener((view, insets) -> {
                var edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.everforest));
        container.addView(web);
        setContentView(container);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        var workers = ServiceWorkerController.getInstance().getServiceWorkerWebSettings();
        workers.setCacheMode(WebSettings.LOAD_DEFAULT);
        workers.setAllowFileAccess(false);
        workers.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        notebook = new Notebook(getPreferences(MODE_PRIVATE));
        downloads = new Downloads(this, web, notebook);
        web.setDownloadListener(downloads);
        web.setWebViewClient(new Navigation());
        web.setWebChromeClient(new Picker());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        if ((getPackageName() + ".SERVER").equals(getIntent().getAction())) {
            chooseServer();
        } else {
            web.loadUrl(notebook.resume());
        }
    }

    private void back() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    @SuppressLint("GestureBackNavigation") // API 26–32 only. Newer versions use OnBackInvokedDispatcher.
    public void onBackPressed() {
        back();
    }

    private void chooseServer() {
        EditText address = new EditText(this);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(notebook.server());
        address.setSelectAllOnFocus(true);
        AlertDialog picker = new AlertDialog.Builder(this)
            .setTitle(R.string.choose)
            .setView(address)
            .setPositiveButton(R.string.open, null)
            .setNegativeButton(android.R.string.cancel, (d, which) -> web.loadUrl(notebook.resume()))
            .setOnCancelListener(d -> web.loadUrl(notebook.resume()))
            .show();
        picker.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
            if (!notebook.select(address.getText().toString())) {
                address.setError(getString(R.string.invalid));
                return;
            }
            picker.dismiss();
            web.loadUrl(notebook.server());
        });
    }

    private class Navigation extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!request.isForMainFrame() || notebook.internal(uri)) return false;
            String scheme = uri.getScheme();
            if ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme)
                || "tel".equals(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(CloudActivity.this, R.string.no_app, Toast.LENGTH_SHORT).show();
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError e) {
            retryPage(request);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (response.getStatusCode() >= 500) retryPage(request);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!notebook.internal(Uri.parse(url))) return;
            view.evaluateJavascript("document.getElementById('sb-root') ? [document.baseURI] : []", result -> {
                try {
                    JSONArray editor = new JSONArray(result);
                    if (editor.length() == 1) notebook.remember(editor.getString(0));
                } catch (JSONException ignored) {
                    // Navigation interrupted the page check.
                }
            });
        }

        private void retryPage(WebResourceRequest request) {
            if (!request.isForMainFrame() || !notebook.internal(request.getUrl()) || isFinishing()
                || isDestroyed() || (retry != null && retry.isShowing())) return;
            retry = new AlertDialog.Builder(CloudActivity.this)
                .setTitle(R.string.app_name).setMessage(getString(R.string.offline, notebook.origin()))
                .setPositiveButton(R.string.retry, (d, which) -> web.loadUrl(request.getUrl().toString()))
                .setNegativeButton(R.string.choose, (d, which) -> chooseServer())
                .show();
        }
    }

    private class Picker extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (fileSelection != null) fileSelection.onReceiveValue(null);
            fileSelection = callback;
            try {
                startActivityForResult(params.createIntent().addCategory(Intent.CATEGORY_OPENABLE), OPEN);
            } catch (ActivityNotFoundException e) {
                fileSelection = null;
                callback.onReceiveValue(null);
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (code == OPEN && fileSelection != null) {
            Uri[] files = WebChromeClient.FileChooserParams.parseResult(result, intent);
            fileSelection.onReceiveValue(files);
            fileSelection = null;
        } else if (code == SAVE) {
            downloads.save(result == RESULT_OK && intent != null ? intent.getData() : null);
        }
    }

    @Override
    protected void onPause() {
        web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (retry != null) retry.dismiss();
        if (fileSelection != null) fileSelection.onReceiveValue(null);
        downloads.close();
        web.destroy();
        super.onDestroy();
    }
}
