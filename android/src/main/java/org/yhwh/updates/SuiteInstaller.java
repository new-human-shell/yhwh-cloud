package org.yhwh.updates;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageInstaller.Session;
import android.content.pm.PackageInstaller.SessionParams;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** The operating system owns installation, consent, and the final success/failure callback. */
final class SuiteInstaller {
    private static final String PREF = "yhwh-suite-updates-v1";
    private static final String CHANNEL = "suite-updates";
    private static final int NOTIFICATION = 1813208;
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final AtomicBoolean busy = new AtomicBoolean();
    static final long MAX_APK = 256L * 1024 * 1024;

    interface Completion {
        void finish();
    }

    interface Active {
        boolean get();
    }

    private SuiteInstaller() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    static boolean working() {
        return busy.get();
    }

    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls();
    }

    static void message(Context c, String text) {
        prefs(c).edit().putString("message", text).apply();
        MAIN.post(SuiteUpdatesActivity::changed);
    }

    private static volatile SuiteCatalog.Report lastReport;

    enum Action {
        CHECK,
        DOWNLOAD,
        INSTALL
    }

    static SuiteCatalog.Report report() {
        return lastReport;
    }

    static void sourceChanged(Context c) {
        lastReport = null;
        whenIdle(c.getApplicationContext(), Action.CHECK);
    }

    private static void whenIdle(Context c, Action action) {
        if (working()) MAIN.postDelayed(() -> whenIdle(c, action), 250);
        else check(c, action, null);
    }

    static void check(Context c, Action action, String onlyPackage) {
        run(c, action, onlyPackage, () -> true, null);
    }

    static void run(Context c, Action action, String onlyPackage, Active active, Completion done) {
        Context app = c.getApplicationContext();
        if (!busy.compareAndSet(false, true)) {
            if (done != null) MAIN.post(done::finish);
            return;
        }
        String source = prefs(app).getString(SuiteCatalog.FOLDER, null);
        Active current =
                () ->
                        active.get()
                                && java.util.Objects.equals(
                                        source, prefs(app).getString(SuiteCatalog.FOLDER, null));
        MAIN.post(SuiteUpdatesActivity::changed);
        IO.execute(
                () -> {
                    try {
                        if (reconcile(app)) return;
                        cleanupUncommitted(app);
                        message(app, "Checking for updates…");
                        SuiteCatalog.Report report = SuiteCatalog.check(app, source);
                        if (!current.get()) return;
                        lastReport = report;
                        List<SuiteCatalog.Release> selected = new ArrayList<>(report.available);
                        if (onlyPackage != null)
                            selected.removeIf(r -> !r.app.pkg.equals(onlyPackage));
                        if (!current.get()) return;
                        if (action == Action.CHECK || selected.isEmpty()) {
                            message(app, report.summary());
                        } else if (action == Action.DOWNLOAD) {
                            for (SuiteCatalog.Release release : selected) {
                                if (!current.get()) return;
                                message(app, "Preparing " + release.app.label + "…");
                                SuiteCatalog.prepare(app, release);
                            }
                            message(app, "Updates downloaded. Open App updates to install.");
                        } else if (allowed(app)) {
                            install(app, selected, current);
                        } else {
                            message(
                                    app,
                                    "Allow updates from YHWH Cloud to install the available"
                                            + " versions.");
                        }
                    } catch (Exception e) {
                        if (!current.get()) return;
                        lastReport = SuiteCatalog.inventory(app, new SuiteCatalog.Report());
                        message(app, "Could not update: " + explain(e));
                        Log.w("YhwhSuiteUpdates", "Update check or staging failed", e);
                    } finally {
                        busy.set(false);
                        MAIN.post(
                                () -> {
                                    SuiteUpdatesActivity.changed();
                                    if (done != null) done.finish();
                                });
                    }
                });
    }

    /** A process restart or self-update can occur between committing and receiving the result. */
    static boolean reconcile(Context c) {
        SharedPreferences p = prefs(c);
        int id = p.getInt("session", -1);
        if (id < 0) return false;
        PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionInfo info = installer.getSessionInfo(id);
        if (info != null && (Build.VERSION.SDK_INT < 26 || info.isSealed())) return true;
        if (info != null) abandon(installer, id);
        boolean complete = false;
        try {
            JSONObject expected = new JSONObject(p.getString("expected", "{}"));
            complete = expected.length() > 0;
            for (Iterator<String> it = expected.keys(); it.hasNext(); ) {
                String pkg = it.next();
                PackageInfo actual = c.getPackageManager().getPackageInfo(pkg, 0);
                if (SuiteCatalog.version(actual) < expected.getLong(pkg)) complete = false;
            }
        } catch (Exception e) {
            complete = false;
        }
        finish(c, complete, complete ? "Updates installed." : "Update interrupted. Check again.");
        return false;
    }

    static String explain(Exception e) {
        String text = e.getMessage();
        return text == null || text.trim().isEmpty() ? e.getClass().getSimpleName() : text;
    }

    private static SessionParams params(String pkg, long size, boolean parent) {
        // Each release replaces the complete base APK with a new version.
        SessionParams p = new SessionParams(SessionParams.MODE_FULL_INSTALL);
        if (parent && Build.VERSION.SDK_INT >= 29) p.setMultiPackage();
        if (pkg != null) p.setAppPackageName(pkg);
        if (size > 0) p.setSize(size);
        if (Build.VERSION.SDK_INT >= 31)
            p.setRequireUserAction(SessionParams.USER_ACTION_NOT_REQUIRED);
        return p;
    }

    private static int create(
            Context c, PackageInstaller installer, SessionParams p, List<Integer> ids)
            throws IOException {
        int id = installer.createSession(p);
        ids.add(id);
        Set<String> staging = new HashSet<>();
        for (Integer n : ids) staging.add(String.valueOf(n));
        if (!prefs(c).edit().putStringSet("staging", staging).commit())
            throw new IOException("Cannot record staging session.");
        return id;
    }

    private static void install(Context c, List<SuiteCatalog.Release> available, Active active)
            throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        List<Integer> ids = new ArrayList<>(), children = new ArrayList<>();
        JSONObject expected = new JSONObject();
        int root = -1;
        boolean committed = false;
        try {
            for (SuiteCatalog.Release r : available) {
                if (!active.get()) return;
                if (Build.VERSION.SDK_INT < 29 && !children.isEmpty()) break;
                message(c, "Preparing " + r.app.label + " " + r.name + "…");
                File apk = SuiteCatalog.prepare(c, r);
                int id = create(c, pi, params(r.app.pkg, apk.length(), false), ids);
                try (Session child = pi.openSession(id);
                        FileInputStream input = new FileInputStream(apk);
                        OutputStream output = child.openWrite("base.apk", 0, apk.length())) {
                    SuiteCatalog.copy(input, output, null, MAX_APK);
                    child.fsync(output);
                }
                children.add(id);
                expected.put(r.app.pkg, r.version);
            }
            if (!active.get()) return;
            if (children.isEmpty()) {
                message(c, "All installed apps are up to date.");
                return;
            }
            root = children.get(0);
            if (Build.VERSION.SDK_INT >= 29 && children.size() > 1) {
                root = create(c, pi, params(null, 0, true), ids);
                try (Session parent = pi.openSession(root)) {
                    for (int child : children) parent.addChildSessionId(child);
                }
            }
            String token = UUID.randomUUID().toString();
            Intent callback =
                    new Intent(c, SuiteInstallResult.class)
                            .setAction("org.yhwh.updates.RESULT." + token);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent receiver = PendingIntent.getBroadcast(c, root, callback, flags);
            try (Session target = pi.openSession(root)) {
                // The installed set may change while staging the rest of the group.
                for (SuiteCatalog.Release release : available) {
                    if (!expected.has(release.app.pkg)) continue;
                    PackageInfo current =
                            c.getPackageManager()
                                    .getPackageInfo(release.app.pkg, SuiteCatalog.signatureFlags());
                    if (!SuiteCatalog.signedBy(current, release.app.certificate)
                            || SuiteCatalog.version(current) >= release.version)
                        throw new IOException(
                                release.app.label + " changed while staging. Check again.");
                }
                Set<String> members = new HashSet<>();
                for (int child : children) members.add(Integer.toString(child));
                if (!prefs(c).edit()
                        .putInt("session", root)
                        .putString("token", token)
                        .putStringSet("members", members)
                        .putString("expected", expected.toString())
                        .remove("waiting")
                        .putBoolean("remaining", Build.VERSION.SDK_INT < 29 && available.size() > 1)
                        .putString(
                                "message",
                                "Android is installing "
                                        + children.size()
                                        + " update"
                                        + (children.size() == 1 ? "" : "s")
                                        + "…")
                        .commit())
                    throw new IOException("Could not save the installation request.");
                if (!active.get()) return;
                target.commit(receiver.getIntentSender());
                committed = true;
            }
        } finally {
            if (!committed) {
                for (int n = ids.size() - 1; n >= 0; n--) abandon(pi, ids.get(n));
                if (root >= 0 && prefs(c).getInt("session", -1) == root) clear(c);
            }
            prefs(c).edit().remove("staging").commit();
        }
    }

    private static void cleanupUncommitted(Context c) {
        Set<String> staging = prefs(c).getStringSet("staging", java.util.Collections.emptySet());
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        for (String id : staging) {
            try {
                abandon(pi, Integer.parseInt(id));
            } catch (NumberFormatException ignored) {
            }
        }
        prefs(c).edit().remove("staging").commit();
    }

    private static void abandon(PackageInstaller pi, int id) {
        try {
            pi.abandonSession(id);
        } catch (RuntimeException ignored) {
        }
    }

    private static void clear(Context c) {
        PendingIntent approval = pending(c);
        if (approval != null) approval.cancel();
        prefs(c).edit()
                .remove("members")
                .remove("approvalSession")
                .remove("deliveredApproval")
                .remove("session")
                .remove("token")
                .remove("waiting")
                .remove("expected")
                .remove("remaining")
                .remove("staging")
                .commit();
        c.getSystemService(NotificationManager.class).cancel(NOTIFICATION);
    }

    private static void finish(Context c, boolean success, String message) {
        boolean continueBatch = success && prefs(c).getBoolean("remaining", false);
        clear(c);
        if (success) lastReport = null;
        message(c, message);
        if (success)
            MAIN.post(
                    () ->
                            whenIdle(
                                    c.getApplicationContext(),
                                    continueBatch ? Action.INSTALL : Action.CHECK));
    }

    static String approvalKey(Context c) {
        return prefs(c).getString("token", "");
    }

    private static Intent handoff(Context c, String token) {
        return new Intent(c, SuiteConfirmationActivity.class)
                .setAction("org.yhwh.updates.APPROVE." + token)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    static PendingIntent pending(Context c) {
        String token = approvalKey(c);
        if (token.isEmpty() || !prefs(c).getBoolean("waiting", false)) return null;
        return PendingIntent.getActivity(
                c,
                prefs(c).getInt("approvalSession", -1),
                handoff(c, token),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
    }

    static void retryMissingConfirmation(Context c) {
        if (!prefs(c).getBoolean("waiting", false) || pending(c) != null) return;
        int id = prefs(c).getInt("session", -1);
        if (id >= 0) abandon(c.getPackageManager().getPackageInstaller(), id);
        clear(c);
        message(c, "The confirmation expired. Select an update to try again.");
        check(c, Action.CHECK, null);
    }

    static void result(Context c, Intent callback) {
        String token = approvalKey(c);
        int id = prefs(c).getInt("session", -1);
        if (id < 0
                || token.isEmpty()
                || !("org.yhwh.updates.RESULT." + token).equals(callback.getAction())) return;
        int callbackId = callback.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        int status =
                callback.getIntExtra(
                        PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Android can require separate consent for each child in an atomic batch.
            if (callbackId != id
                    && !prefs(c).getStringSet("members", java.util.Collections.emptySet())
                            .contains(Integer.toString(callbackId))) return;
            Intent confirm = callback.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) {
                message(c, "Android did not return a confirmation screen.");
                return;
            }
            PendingIntent previous = pending(c);
            if (previous != null) previous.cancel();
            PendingIntent tap =
                    PendingIntent.getActivity(
                            c,
                            callbackId,
                            handoff(c, token).putExtra(Intent.EXTRA_INTENT, confirm),
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            prefs(c).edit()
                    .putBoolean("waiting", true)
                    .putInt("approvalSession", callbackId)
                    .remove("deliveredApproval")
                    .commit();
            message(c, "Android needs approval to finish these updates.");
            if (SuiteUpdatesActivity.presentConfirmation(confirm)) {
                prefs(c).edit().putInt("deliveredApproval", callbackId).commit();
                return;
            }
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                nm.createNotificationChannel(
                        new NotificationChannel(
                                CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT));
                b = new Notification.Builder(c, CHANNEL);
            } else b = new Notification.Builder(c);
            b.setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle("Finish app updates")
                    .setContentText("Tap to review Android’s update request.")
                    .setContentIntent(tap)
                    .setAutoCancel(true);
            try {
                nm.notify(NOTIFICATION, b.build());
            } catch (SecurityException ignored) {
            }
            return;
        }
        if (callbackId != id) return;
        boolean ok = status == PackageInstaller.STATUS_SUCCESS;
        String error = callback.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) error = "Update cancelled.";
        finish(
                c,
                ok,
                ok
                        ? "Updates installed."
                        : (error == null ? "Android could not install the update." : error));
    }
}
