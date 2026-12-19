package com.thedynamiclinker.yhwh.cloud;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONException;

public final class CloudActivity extends Activity {
    private Notebook notebook;
    private static final int OPEN = 1;
    static final int SAVE = 2;
    private WebView web;
    private View browser;
    private View chooser;
    private TextView server;
    private boolean resetHistory;
    private Downloads downloads;
    private ValueCallback<Uri[]> fileSelection;
    private AlertDialog retry;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout container = new FrameLayout(this);
        browser = getLayoutInflater().inflate(R.layout.cloud, container, false);
        chooser = getLayoutInflater().inflate(R.layout.server_picker, container, false);
        web = browser.findViewById(R.id.web);
        server = browser.findViewById(R.id.server);
        View account = browser.findViewById(R.id.account);
        View controls = browser.findViewById(R.id.controls);
        browser.findViewById(R.id.boxes).setOnClickListener(v -> finish());
        server.setOnClickListener(v -> chooseServer());
        account.setOnClickListener(v -> web.loadUrl(notebook.origin() + "/.dashboard/profile"));
        int maxFormWidth = Math.round(430 * getResources().getDisplayMetrics().density);
        View form = chooser.findViewById(R.id.form);
        container.addOnLayoutChangeListener((view, left, top, right, bottom, l, t, r, b) -> {
            int width = right - left;
            int formWidth = width > maxFormWidth ? maxFormWidth : FrameLayout.LayoutParams.MATCH_PARENT;
            if (form.getLayoutParams().width != formWidth) {
                var params = form.getLayoutParams();
                params.width = formWidth;
                form.setLayoutParams(params);
            }
            server.setMaxWidth(Math.round(width * 0.52f));
        });
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            container.setOnApplyWindowInsetsListener((view, insets) -> {
                var edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                controls.setVisibility(insets.isVisible(WindowInsets.Type.ime()) ? View.GONE : View.VISIBLE);
                return WindowInsets.CONSUMED;
            });
        }
        web.setBackgroundColor(getColor(R.color.everforest));
        container.addView(browser);
        container.addView(chooser);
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
        String address = getIntent().getStringExtra("url");
        // Opening a box's hosted copy must not change the default notebook
        // or erase the last offline URL selected in the original app.
        notebook = new Notebook(address == null ? getPreferences(MODE_PRIVATE)
            : getSharedPreferences("Hosted." + Uri.encode(Uri.parse(address).getAuthority()), MODE_PRIVATE));
        downloads = new Downloads(this, web, notebook);
        web.setDownloadListener(downloads);
        web.setWebViewClient(new Navigation());
        web.setWebChromeClient(new Picker());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        if (address != null && notebook.select(address)) {
            openBrowser(notebook.server());
        } else if ((getPackageName() + ".SERVER").equals(getIntent().getAction()) || !knownServer()) {
            chooseServer();
        } else {
            openBrowser(notebook.resume());
        }
    }

    private void back() {
        if (chooser.getVisibility() == View.VISIBLE && knownServer()) cancelSelection();
        else if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    @SuppressLint("GestureBackNavigation") // API 26–32 only. Newer versions use OnBackInvokedDispatcher.
    public void onBackPressed() {
        back();
    }

    private boolean knownServer() {
        // Version 1.0 could sign into the default host before storing an address.
        return notebook.hasSelection() || CookieManager.getInstance().getCookie(ServerAddress.LEGACY) != null;
    }

    private void openBrowser(String url) {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(chooser.getWindowToken(), 0);
        chooser.setVisibility(View.GONE);
        browser.setVisibility(View.VISIBLE);
        String host = Uri.parse(notebook.server()).getAuthority();
        server.setText(host);
        server.setContentDescription(getString(R.string.server_name, host));
        if (url != null) web.loadUrl(url);
    }

    private void cancelSelection() {
        openBrowser(web.getUrl() == null ? notebook.resume() : null);
    }

    private void chooseServer() {
        browser.setVisibility(View.GONE);
        chooser.setVisibility(View.VISIBLE);
        EditText address = chooser.findViewById(R.id.address);
        TextView hint = chooser.findViewById(R.id.hint);
        View cancel = chooser.findViewById(R.id.cancel);
        boolean known = knownServer();
        cancel.setVisibility(known ? View.VISIBLE : View.GONE);
        cancel.setOnClickListener(v -> cancelSelection());
        chooser.findViewById(R.id.expected).setVisibility(known ? View.GONE : View.VISIBLE);
        String current = notebook.server();
        address.setText(Notebook.HOME.equals(current) ? Uri.parse(current).getHost() : current);
        hint.setText(R.string.hint);
        hint.setTextColor(getColor(R.color.muted));
        View connect = chooser.findViewById(R.id.connect);
        connect.setOnClickListener(v -> {
            if (!notebook.select(address.getText().toString())) {
                hint.setText(R.string.invalid);
                hint.setTextColor(0xFFE67E80);
                address.requestFocus();
                return;
            }
            resetHistory = !current.equals(notebook.server());
            openBrowser(notebook.server());
        });
        address.setOnEditorActionListener((field, action, event) ->
            action == EditorInfo.IME_ACTION_GO && connect.performClick());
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
            if (resetHistory) {
                view.clearHistory();
                resetHistory = false;
            }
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
                || chooser.getVisibility() == View.VISIBLE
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
