package org.yhwh.updates;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import com.thedynamiclinker.yhwh.cloud.R;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Both the settings entry and the release page open this screen. The user chooses what to install.
 */
public final class SuiteUpdatesActivity extends Activity {
    private static final int SOURCE_PERMISSION = 470, PICK_FOLDER = 472;
    private static WeakReference<SuiteUpdatesActivity> visible = new WeakReference<>(null);
    private LinearLayout rows;
    private Button update, check, folder, channel;
    private Switch automatic, includeNew;
    private TextView status, source, selectionSummary;
    private ProgressBar progress;
    private AtomicBoolean foreground;
    private SuiteCatalog.Report displayed;
    private final SuiteSelection selection = new SuiteSelection();

    private boolean requestingPermission, rendering;

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(LinearLayout row, String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        row.addView(view);
        return view;
    }

    private Button button(LinearLayout row, String text, View.OnClickListener action) {
        Button view = new Button(this);
        view.setText(text);
        view.setAllCaps(false);
        view.setOnClickListener(action);
        row.addView(view);
        return view;
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) {
            requestingPermission = state.getBoolean("requestingPermission");
        }
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        if (Build.VERSION.SDK_INT >= 35) {
            screen.setOnApplyWindowInsetsListener(
                    (view, insets) -> {
                        android.graphics.Insets bars =
                                insets.getInsets(
                                        WindowInsets.Type.systemBars()
                                                | WindowInsets.Type.displayCutout());
                        view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                        return insets;
                    });
        }
        LinearLayout heading = new LinearLayout(this);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.setPadding(dp(16), dp(10), dp(16), dp(6));
        screen.addView(heading);
        ImageButton back = new ImageButton(this);
        back.setImageResource(R.drawable.updates_back);
        back.setBackgroundResource(R.drawable.updates_back_button);
        back.setScaleType(ImageView.ScaleType.CENTER);
        back.setPadding(0, 0, 0, 0);
        back.setContentDescription("Back");
        back.setTooltipText("Back");
        back.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams target = new LinearLayout.LayoutParams(dp(52), dp(52));
        target.setMarginEnd(dp(14));
        heading.addView(back, target);
        TextView title = label(heading, "App updates", 24);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);

        // Keep Back within reach even at the bottom of the release list.
        ScrollView scroll = new ScrollView(this);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(16), 0, dp(16), dp(16));
        scroll.addView(column);

        status = label(column, "", 16);
        status.setPadding(0, dp(14), 0, dp(8));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        column.addView(progress);
        includeNew = new Switch(this);
        includeNew.setText("Include new apps");
        includeNew.setMinHeight(dp(48));
        includeNew.setOnCheckedChangeListener((v, enabled) -> {
            if (rendering) return;
            if (displayed != null) selection.selectNew(displayed, enabled);
            render();
        });
        column.addView(includeNew);
        label(column, "Selects missing apps in this list for this visit only.", 14);
        selectionSummary = label(column, "", 16);
        selectionSummary.setPadding(0, dp(10), 0, dp(4));
        LinearLayout actions = new LinearLayout(this);
        column.addView(actions);
        update = button(actions, "Update All", v -> install(null));
        update.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1));
        check =
                button(
                        actions,
                        "Check again",
                        v -> SuiteInstaller.check(this));

        label(column, "Tap an update or install button to download the selected apps. Keep this screen open until Android asks for approval.", 14);
        rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        column.addView(rows);
        source = label(column, "", 16);
        source.setPadding(0, dp(22), 0, dp(4));
        folder = button(column, "Choose local folder", v -> chooseFolder());
        channel = button(column, "Use LD0 releases", v -> selectSource(null));

        automatic = new Switch(this);
        automatic.setPadding(0, dp(12), 0, dp(8));
        automatic.setOnCheckedChangeListener(
                (v, enabled) -> {
                    if (!rendering) {
                        SuiteUpdateJob.configure(this, enabled);
                        render();
                    }
                });
        column.addView(automatic);
        label(column, "Checks the LD0 list twice a day on unmetered connections. No automatic APK downloads.", 14);
        setContentView(screen);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putBoolean("requestingPermission", requestingPermission);
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = new AtomicBoolean(true);
        visible = new WeakReference<>(this);
        render();
        if (!requestingPermission) SuiteInstaller.check(this);
    }

    @Override
    protected void onPause() {
        foreground.set(false);
        if (visible.get() == this) visible.clear();
        super.onPause();
    }

    static boolean isVisible() {
        SuiteUpdatesActivity activity = visible.get();
        return activity != null && !activity.isFinishing();
    }

    static void changed() {
        SuiteUpdatesActivity activity = visible.get();
        if (activity != null) activity.render();
    }

    static boolean presentConfirmation(Intent confirm) {
        SuiteUpdatesActivity activity = visible.get();
        if (activity == null || activity.isFinishing()) return false;
        try {
            activity.startActivity(confirm);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private boolean included(SuiteCatalog.Report report, SuiteCatalog.Release release) {
        if (report.isNew(release)) return selection.has(release);
        return SuiteInstaller.includeUpdate(this, release);
    }

    private CheckBox checkbox(SuiteCatalog.Report report, SuiteCatalog.Release release, boolean enabled) {
        CheckBox box = new CheckBox(this);
        box.setContentDescription("Include " + release.app.label + " " + release.name);
        box.setChecked(included(report, release));
        box.setEnabled(enabled);
        box.setOnCheckedChangeListener((v, included) -> {
            if (report.isNew(release)) selection.include(release, included);
            else SuiteInstaller.prefs(this).edit().putString("skip-" + release.app.pkg,
                    included ? null : release.hash).apply();
            render();
        });
        return box;
    }

    private void updateButton(boolean waiting, boolean idle) {
        int totalUpdates = 0, totalNew = 0, updates = 0, installs = 0;
        if (displayed != null) {
            for (SuiteCatalog.Release release : displayed.available) {
                boolean fresh = displayed.isNew(release);
                if (fresh) totalNew++;
                else totalUpdates++;
                if (!included(displayed, release)) continue;
                if (fresh) installs++;
                else updates++;
            }
        }
        rendering = true;
        includeNew.setChecked(totalNew > 0 && installs == totalNew);
        includeNew.setEnabled(idle && totalNew > 0);
        rendering = false;
        int count = updates + installs;
        selectionSummary.setVisibility(count > 0 && idle ? View.VISIBLE : View.GONE);
        selectionSummary.setText(updates + (updates == 1 ? " update" : " updates")
                + " · " + installs + (installs == 1 ? " new app selected" : " new apps selected"));
        String label = updates == totalUpdates ? "Update All" : "Update selected";
        if (installs > 0) label = updates > 0 ? "Update & install" : "Install selected";
        if (Build.VERSION.SDK_INT < 29 && count > 1) label = "Install first selected app";
        update.setText(waiting ? "Finish install" : label);
        update.setEnabled(waiting || (idle && count > 0));
    }

    private void render() {
        SharedPreferences p = SuiteInstaller.prefs(this);
        displayed = SuiteInstaller.report();
        SuiteCatalog.Report report = displayed;
        boolean waiting = p.getBoolean("waiting", false);
        boolean working = SuiteInstaller.working();
        boolean idle = p.getInt("session", -1) < 0 && !working;
        String text = p.getString("message", "Checking for updates…");
        String notice = p.getString("installNotice", "");
        if (!notice.isEmpty()) text = notice + (text.isEmpty() ? "" : "\n" + text);
        if (!text.contentEquals(status.getText())) status.setText(text);
        progress.setVisibility(working ? View.VISIBLE : View.GONE);
        updateButton(waiting, idle);
        check.setEnabled(idle);
        folder.setEnabled(idle);
        channel.setEnabled(idle);
        String tree = p.getString(SuiteCatalog.FOLDER, null);
        source.setText(
                tree == null
                        ? "Source · LD0 releases"
                        : "Folder · " + DocumentsContract.getTreeDocumentId(Uri.parse(tree)));
        channel.setVisibility(tree == null ? View.GONE : View.VISIBLE);
        rendering = true;
        automatic.setChecked(tree == null && SuiteUpdateJob.enabled(this));
        automatic.setEnabled(tree == null);
        automatic.setText(tree == null ? "Check for updates automatically" : "Local folders are checked on screen only");
        rendering = false;
        rows.removeAllViews();
        if (report == null) return;
        for (SuiteCatalog.App app : report.apps.values()) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(0, dp(10), 0, dp(4));
            rows.addView(row);
            LinearLayout info = new LinearLayout(this);
            info.setOrientation(LinearLayout.VERTICAL);
            row.addView(info, new LinearLayout.LayoutParams(0, -2, 1));
            label(info, app.label, 17);
            String installed = report.installed.get(app.pkg);
            SuiteCatalog.Release release = report.latest.get(app.pkg);
            String latest = release == null ? "—" : SuiteCatalog.versionLabel(release.name, release.version);
            label(info, (installed == null ? "Not installed" : "Installed " + installed)
                    + "   Available " + latest, 14);
            if (report.blocked.contains(app.pkg)) label(info, "Different signing certificate", 14);
            if (report.incompatible.contains(app.pkg)) label(info, "Not compatible with this device", 14);
            if (report.available.contains(release)) {
                row.addView(checkbox(report, release, idle), 0);
                boolean fresh = report.isNew(release);
                String action = fresh ? "Install" : "Update";
                Button one = button(row, action, v -> install(app.pkg));
                one.setContentDescription(action + " " + app.label);
                one.setEnabled(idle && (fresh || included(report, release)));
            }
        }
    }

    private void install(String pkg) {
        if (SuiteInstaller.prefs(this).getBoolean("waiting", false)) {
            PendingIntent pending = SuiteInstaller.pending(this);
            if (pending != null) {
                try {
                    pending.send();
                    return;
                } catch (PendingIntent.CanceledException ignored) {
                }
            }
            SuiteInstaller.clearExpiredConfirmation(this);
            return;
        }
        if (SuiteInstaller.allowed(this)) {
            SuiteInstaller.submit(this, displayed, selection, pkg, foreground::get);
            return;
        }
        requestingPermission = true;
        try {
            startActivityForResult(
                    new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName())),
                    SOURCE_PERMISSION);
        } catch (RuntimeException unavailable) {
            requestingPermission = false;
            SuiteInstaller.notice(this, "Android cannot open installation settings for YHWH Cloud.");
        }
    }

    private void chooseFolder() {
        Intent picker =
                new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                        .addFlags(
                                Intent.FLAG_GRANT_READ_URI_PERMISSION
                                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(picker, PICK_FOLDER);
        } catch (RuntimeException e) {
            SuiteInstaller.message(this, "Android’s folder picker is unavailable.");
        }
    }

    private void selectSource(Uri tree) {
        SharedPreferences prefs = SuiteInstaller.prefs(this);
        String previous = prefs.getString(SuiteCatalog.FOLDER, null);
        SharedPreferences.Editor edit = prefs.edit();
        if (tree == null) edit.remove(SuiteCatalog.FOLDER);
        else edit.putString(SuiteCatalog.FOLDER, tree.toString());
        if (!edit.commit()) {
            if (tree != null && !tree.toString().equals(previous)) releaseFolder(tree);
            SuiteInstaller.message(this, "Could not save the selected update source.");
            return;
        }
        if (displayed != null) selection.selectNew(displayed, false);
        if (previous != null && !Uri.parse(previous).equals(tree))
            releaseFolder(Uri.parse(previous));
        if (SuiteUpdateJob.enabled(this)) SuiteUpdateJob.configure(this, true);
        SuiteInstaller.sourceChanged(this);
    }

    private void releaseFolder(Uri tree) {
        // Cloud boxes keep read/write grants. The updater owns read-only tree grants.
        for (UriPermission grant : getContentResolver().getPersistedUriPermissions()) {
            if (tree.equals(grant.getUri())
                    && grant.isReadPermission()
                    && !grant.isWritePermission()) {
                try {
                    getContentResolver()
                            .releasePersistableUriPermission(
                                    tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (SecurityException alreadyRevoked) {
                    // The provider may have revoked access while the picker was open.
                }
            }
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_FOLDER
                && result == RESULT_OK
                && data != null
                && data.getData() != null) {
            Uri tree = data.getData();
            try {
                getContentResolver()
                        .takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                selectSource(tree);
            } catch (SecurityException denied) {
                SuiteInstaller.message(
                        this, "Android did not grant read access to the selected folder.");
            }
        } else if (request == SOURCE_PERMISSION) {
            requestingPermission = false;
            SuiteInstaller.notice(this, SuiteInstaller.allowed(this)
                    ? "Installation requests are enabled. Review the apps and try again."
                    : "Android did not grant permission. No installation was requested.");
        }
    }
}
