package com.thedynamiclinker.yhwh.cloud;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.WindowInsets;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import org.json.JSONObject;

/** Local notes remain available while offline, including before first sign-in. */
public final class LocalActivity extends Activity {
    private static final int ACCESS = 11, FOLDER = 12, IMPORT = 13;
    private WebView web;
    private BoxBridge bridge;
    private Object pending;
    private String boxId;
    static boolean visible;

    @Override public void onCreate(Bundle state) {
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
        bridge = new BoxBridge(web, this, null);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        if ((getPackageName() + ".SERVER").equals(getIntent().getAction())) {
            startActivity(new Intent(this, CloudActivity.class).setAction(getPackageName() + ".SERVER"));
        } else {
            // Upgrades keep the old WebView's cookies, offline cache and last URL.
            var hosted = getSharedPreferences("CloudActivity", MODE_PRIVATE);
            if (new Notebook(hosted).hasSelection() && !hosted.getBoolean("boxesIntroduced", false)) {
                new AlertDialog.Builder(this)
                    .setTitle(R.string.upgrade_title).setMessage(R.string.upgrade_body)
                    .setPositiveButton(R.string.boxes, null)
                    .setNegativeButton(R.string.hosted, (d, w) -> startActivity(new Intent(this, CloudActivity.class)))
                    .setOnDismissListener(d -> hosted.edit().putBoolean("boxesIntroduced", true).apply())
                    .show();
            }
        }
    }

    @Override public void onStart() {
        super.onStart();
        visible = true;
        BoxJob.yieldToEditor();
    }

    @Override public void onStop() {
        web.evaluateJavascript("window.dispatchEvent(new Event('pagehide'))", null);
        visible = false;
        super.onStop();
    }

    @Override public void onDestroy() {
        bridge.close();
        super.onDestroy();
    }

    @Override
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() { back(); }

    private void back() {
        web.evaluateJavascript("window.yhwhBack?.()", answer -> {
            if (!"true".equals(answer)) moveTaskToBack(true);
        });
    }

    void action(String method, Object id, JSONObject args) throws Exception {
        if ("openWeb".equals(method)) {
            String url = args.optString("url");
            if (args.optBoolean("hosted") || url.isEmpty()) {
                Intent hosted = new Intent(this, CloudActivity.class);
                if (!url.isEmpty()) {
                    if (ServerAddress.parse(url) == null) throw new IOException("Choose a trusted HTTPS server");
                    hosted.putExtra("url", url);
                }
                startActivity(hosted);
            } else {
                Uri link = Uri.parse(url);
                if (!"https".equalsIgnoreCase(link.getScheme()) && !"http".equalsIgnoreCase(link.getScheme()))
                    throw new IOException("Invalid web address.");
                startActivity(new Intent(Intent.ACTION_VIEW, link).addCategory(Intent.CATEGORY_BROWSABLE));
            }
            bridge.reply(id, true, null);
            return;
        }
        if (pending != null) throw new IOException("Another picker is open");
        pending = id;
        try {
            if ("importFile".equals(method)) {
                boxId = args.getString("boxId");
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), IMPORT);
            } else if (allowed()) openFolder();
            else {
                new AlertDialog.Builder(this).setTitle(R.string.shared)
                    .setMessage(R.string.shared_reason).setPositiveButton(R.string.open, (d, which) -> permission())
                    .setNegativeButton(android.R.string.cancel, (d, which) -> cancel(null))
                    .setOnCancelListener(d -> cancel(null)).show();
            }
        } catch (Exception error) { cancel(error); }
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT >= 30 ? Environment.isExternalStorageManager()
            : checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void permission() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                startActivityForResult(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getPackageName())), ACCESS);
            } else requestPermissions(new String[]{ Manifest.permission.WRITE_EXTERNAL_STORAGE }, ACCESS);
        } catch (Exception error) { cancel(error); }
    }

    private void openFolder() {
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true), FOLDER);
        } catch (Exception error) { cancel(error); }
    }

    private void cancel(Exception error) {
        if (pending != null) bridge.reply(pending, null, error);
        pending = null;
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == ACCESS && pending != null) {
            if (allowed()) openFolder();
            else cancel(null);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (pending == null) {
            return;
        }
        if (request == ACCESS) {
            if (allowed()) openFolder();
            else cancel(null);
            return;
        }
        if (result != RESULT_OK || data == null || data.getData() == null) { cancel(null); return; }
        Uri uri = data.getData();
        Object id = pending;
        pending = null;
        String destination = boxId;
        if (request == FOLDER) bridge.complete(id, () -> new BoxStore(this).add(selectedPath(uri)));
        else if (request == IMPORT) bridge.complete(id, () -> importFile(uri, destination));
    }

    @SuppressWarnings("deprecation")
    private Path selectedPath(Uri uri) throws IOException {
        if (!"com.android.externalstorage.documents".equals(uri.getAuthority()))
            throw new IOException("Choose a folder on this device, such as Documents/Horeb.");
        String[] parts = DocumentsContract.getTreeDocumentId(uri).split(":", 2);
        if (parts.length != 2 || parts[1].isEmpty()) throw new IOException("Choose a subfolder.");
        File volumeRoot = null;
        if ("primary".equalsIgnoreCase(parts[0])) volumeRoot = Environment.getExternalStorageDirectory();
        else if (Build.VERSION.SDK_INT >= 30) {
            for (StorageVolume volume : getSystemService(StorageManager.class).getStorageVolumes()) {
                if (parts[0].equalsIgnoreCase(volume.getUuid())) volumeRoot = volume.getDirectory();
            }
        }
        if (volumeRoot == null) throw new IOException("Choose internal storage.");
        Path root = volumeRoot.toPath().toRealPath();
        Path path = root.resolve(parts[1]).toRealPath();
        if (path.equals(root) || !path.startsWith(root)) throw new IOException("Invalid folder.");
        return path;
    }

    private String importFile(Uri uri, String destination) throws Exception {
        if (!"content".equals(uri.getScheme())) throw new IOException("Choose a document.");
        BoxFiles files = new BoxStore(this).get(destination).files();
        String name;
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME},
                null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) throw new IOException("Missing filename");
            name = cursor.getString(0);
        }
        if (name == null || name.contains("/")) throw new IOException("Invalid filename");
        String path = "Attachments/" + name;
        try (InputStream source = getContentResolver().openInputStream(uri)) {
            if (source == null) throw new IOException("Attachment unavailable");
            files.receive(path, null, source, -1);
            return path;
        }
    }
}
