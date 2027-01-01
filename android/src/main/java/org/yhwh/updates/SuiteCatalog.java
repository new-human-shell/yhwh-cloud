package org.yhwh.updates;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import javax.net.ssl.HttpsURLConnection;

/** The verified release feed is shared by foreground checks and scheduled updates. */
final class SuiteCatalog {
    static final String BASE = "https://ld0.org/yhwh/android/";
    static final String FEED = BASE + "mobile/updates.json";
    private static final int FEED_LIMIT = 64 * 1024;
    private static final long APK_LIMIT = 256L * 1024 * 1024;

    static final class App {
        final String pkg, label, filename, certificate;

        App(String pkg, String label, String filename, String certificate) {
            this.pkg = pkg;
            this.label = label;
            this.filename = filename;
            this.certificate = certificate;
        }
    }

    // Older clients require exactly these first eight packages in the apps array.
    private static final int ORIGINAL_COUNT = 8;
    static final App[] APPS = {
        new App(
                "org.rootenterprise.yhwhmobile",
                "YHWH Mobile",
                "yhwh-mobile.apk",
                "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c"),
        new App(
                "com.thedynamiclinker.yhwh.weather.agent",
                "YHWH Weather",
                "weather.apk",
                "979d9527ac226668423366ab461bcb26fdc1bd5c20d6ae12a17fd64a7ab7927a"),
        new App(
                "org.weboard.ime.preview",
                "We Board",
                "weboard.apk",
                "1b23f541f412bfd212633af47385eb7f93ec261ccefab2827cfa267b0efc4190"),
        new App(
                "com.thedynamiclinker.yhwh.cloud.preview",
                "YHWH Cloud",
                "yhwh-cloud.apk",
                "e4a6f2322a08ee47fa791f3e9ed82a7b8e95deb29b7ff3c43517f08e34fec2d0"),
        new App(
                "com.thedynamiclinker.yhwh.health.mobile",
                "YHWH Health · Original",
                "yhwh-health.apk",
                "84d701e4a2c03b2dce1496a2733ba51f662e91d8601574cc72e4a9b8e1461467"),
        new App(
                "org.rootenterprise.ancestral",
                "Ancestral",
                "ancestral.apk",
                "e48dd44809dbb89185f923e283a41052b1b0f845094620c1c003a215538ba511"),
        new App(
                "com.thedynamiclinker.optimal",
                "Optimal",
                "optimal.apk",
                "c996ea1145eca5e907f031ac751b6d77ef44c9d04476cfcfe2ff9e94009743d1"),
        new App(
                "org.rootenterprise.nostalgia.maker",
                "Nostalgia",
                "nostalgia.apk",
                "f6f8e84900f3f8277e8333a43759d835109f13284176e47737d324d82b3f09c8"),
        new App(
                "dev.rskottap.yhwhhealth.journal",
                "YHWH Health · Journal",
                "yhwh-journal.apk",
                "e1ccc516e740be28a6cac10feaae2d0d570071ccf4e9b399a34e876578d53465"),
        new App(
                "org.ld0.tabulate",
                "Tabulate",
                "tabulate.apk",
                "814dbec83d84d89356b12ea4b38912c76761bd6af6ec3c5772fe630b1fa7ab1f"),
        new App(
                "org.ld0.lanternduel",
                "TouchRis 2",
                "touchris-2.apk",
                "397bd22286a2ea260a92654ef0144b17f7e7439c68e8480036aa082be643ce71"),
        new App(
                "org.ld0.dos",
                "DOS",
                "loom.apk",
                "37bc6e9ae78c2d3555eacd352b3adde9822fbb865df52631e07551790a23864e"),
        new App(
                "com.thedynamiclinker.yhwh.tenistime.preview",
                "YHWH Alarm",
                "alarm.apk",
                "be5a3d89241c7eebb047f31c97dd6a7ecd7416e291cd1d04a762841372cfcdfc"),
        new App(
                "org.ld0.yhwh.helth",
                "YHWH Helth",
                "yhwh-helth.apk",
                "7e9084ce773159d6257d47a731e6402691fe45e48c091dd5a3e8ae9285561bda"),
        new App(
                "org.rootenterprise.ytdl",
                "YTDL",
                "ytdl.apk",
                "50918d1c5a292916ebfcdda87d6a63a5f44c8d64ba3b0d012efffb57109bbb6d"),
        new App(
                "org.ld0.wobot",
                "Wobot",
                "wobot.apk",
                "d5f73f8508b042007fb47d5a365c29b6238d7eb0858c9df10cdbfb22bd82f220"),
        new App(
                "org.ld0.abchouse",
                "ABC House",
                "abc-house.apk",
                "aa6fbc15335605cea56312899fb9e4eaa1e50ab2741f06d69715ccff044499c8"),
        new App(
                "org.rootenterprise.btshouse.offline",
                "BTS House",
                "bts-house.apk",
                "c319c3c9bffa8814620406a02d516d5e8ad9726391cacd156d31dd941d6da1c3")
    };

    static final class Release {
        final App app;
        final long version;
        final String name, hash;

        final int minSdk;
        final JSONArray abis;

        Release(App app, long version, String name, String hash) {
            this(app, version, name, hash, 1, null);
        }

        Release(App app, long version, String name, String hash, int minSdk, JSONArray abis) {
            this.minSdk = minSdk;
            this.abis = abis;
            this.app = app;
            this.version = version;
            this.name = name;
            this.hash = hash;
        }

        boolean supports(int sdk, String[] supported) {
            if (sdk < minSdk) return false;
            if (abis == null || abis.length() == 0) return true;
            for (int i = 0; i < abis.length(); i++)
                for (String abi : supported)
                    if (abi.equals(abis.optString(i))) return true;
            return false;
        }
    }

    static final class Report {
        final Map<String, App> apps = new LinkedHashMap<>();
        final List<Release> available = new ArrayList<>();
        final Map<String, Release> latest = new HashMap<>();
        final Map<String, String> installed = new HashMap<>();
        final Set<String> blocked = new HashSet<>();
        final Set<String> incompatible = new HashSet<>();
        boolean offline, unverified;

        boolean isNew(Release release) {
            return !installed.containsKey(release.app.pkg);
        }

        String summary() {
            int missing = 0;
            for (Release release : available) if (isNew(release)) missing++;
            int updates = available.size() - missing;
            String text = updates == 0 ? "No updates available for your installed apps."
                    : updates + (updates == 1 ? " update available." : " updates available.");
            if (missing > 0) text += " " + missing + (missing == 1 ? " new app." : " new apps.");
            if (!blocked.isEmpty()) text += " Some installed apps have a different signer.";
            if (unverified) text += " Couldn’t verify some new apps. Check again later.";
            return (offline ? "Offline · last checked catalog. " : "") + text;
        }
    }

    private SuiteCatalog() {}

    static JSONArray extras(JSONObject data) throws JSONException {
        return data.has("additionalApps") ? data.getJSONArray("additionalApps") : new JSONArray();
    }

    static List<Release> parse(JSONObject data, SuiteRegistry registry, Report report)
            throws JSONException, IOException {
        if (data.getInt("schema") != 1) throw new IOException("Unsupported release feed version.");
        JSONArray rows = data.getJSONArray("apps");
        if (rows.length() != ORIGINAL_COUNT) throw new IOException("The release feed is incomplete.");
        JSONArray extra = extras(data);
        Set<String> originals = new HashSet<>(), seen = new HashSet<>();
        for (int i = 0; i < ORIGINAL_COUNT; i++) originals.add(APPS[i].pkg);
        List<Release> releases = new ArrayList<>();
        for (int i = 0; i < ORIGINAL_COUNT + extra.length(); i++) {
            boolean core = i < ORIGINAL_COUNT;
            JSONObject row = core ? rows.getJSONObject(i) : extra.getJSONObject(i - ORIGINAL_COUNT);
            String pkg = row.getString("packageName");
            if (core != originals.contains(pkg) || !seen.add(pkg))
                throw new IOException("Unexpected package in the release feed.");
            App app = registry.known.get(pkg);
            if (app == null) {
                report.unverified = true;
                continue;
            }
            String hash = row.getString("sha256").toLowerCase(Locale.ROOT);
            String name = row.getString("versionName");
            long code = row.getLong("versionCode");
            if (!(BASE + app.filename).equals(row.getString("url"))
                    || !hash.matches("[0-9a-f]{64}")
                    || code < 1
                    || name.isEmpty()
                    || name.length() > 80
                    || name.matches("(?s).*[\\p{Cc}\\p{Cf}].*"))
                throw new IOException("Invalid release metadata for " + app.label + ".");
            releases.add(new Release(app, code, name, hash, row.optInt("minSdk", 1), row.optJSONArray("abis")));
        }
        return releases;
    }

    static HttpsURLConnection connect(String url) throws IOException {
        HttpsURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(45000);
        c.setUseCaches(false);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Cache-Control", "no-cache");
        int status = c.getResponseCode();
        if (status != 200) {
            c.disconnect();
            throw new IOException("The release server returned HTTP " + status + ".");
        }
        return c;
    }

    static final String FOLDER = "folder";

    static String readJson(String url) throws IOException {
        HttpsURLConnection connection = connect(url);
        ByteArrayOutputStream contents = new ByteArrayOutputStream();
        try (InputStream in = connection.getInputStream()) {
            copy(in, contents, null, FEED_LIMIT);
        } finally {
            connection.disconnect();
        }
        return contents.toString("UTF-8");
    }

    private static List<Release> remote(Context context, Report report, SuiteRegistry registry)
            throws Exception {
        SharedPreferences prefs = SuiteInstaller.prefs(context);
        String json;
        try {
            json = readJson(FEED);
        } catch (IOException unavailable) {
            json = prefs.getString("lastCatalog", null);
            if (json == null) throw unavailable;
            report.offline = true;
        }
        JSONObject data = new JSONObject(json);
        registry = registry.discover(prefs, extras(data), report.offline);
        List<Release> releases = parse(data, registry, report);
        if (!report.offline) prefs.edit().putString("lastCatalog", json).apply();
        return releases;
    }

    static Report check(Context context, String folder) throws Exception {
        Report report = new Report();
        SuiteRegistry registry = SuiteRegistry.restore(SuiteInstaller.prefs(context));
        List<Release> releases = folder == null ? remote(context, report, registry)
                : local(context, Uri.parse(folder), registry.known);
        for (Release release : releases) {
            report.apps.put(release.app.pkg, release.app);
            report.latest.put(release.app.pkg, release);
        }
        return inventory(context, report);
    }

    static Report inventory(Context context, Report report) {
        PackageManager pm = context.getPackageManager();
        for (App app : report.apps.values()) {
            Release release = report.latest.get(app.pkg);
            if (!release.supports(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS))
                report.incompatible.add(app.pkg);
            try {
                PackageInfo installed = pm.getPackageInfo(app.pkg, signatureFlags());
                report.installed.put(app.pkg, versionLabel(installed.versionName, version(installed)));
                if (!signedBy(installed, app.certificate)) {
                    report.blocked.add(app.pkg);
                    continue;
                }
                if (version(installed) >= release.version) continue;
            } catch (PackageManager.NameNotFoundException absent) {
                // First installs have a separate opt-in from installed app updates.
            }
            if (!report.incompatible.contains(app.pkg)) report.available.add(release);
        }
        return report;
    }

    static String versionLabel(String name, long code) {
        return (name == null || name.isEmpty()) ? Long.toString(code) : name + " (" + code + ")";
    }

    private static File cache(Context c, App app) {
        return new File(c.getCacheDir(), "suite-" + app.filename);
    }

    private static void replaceCache(File temp, File target) throws IOException {
        Files.move(
                temp.toPath(),
                target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE);
    }

    // The system picker grants only the selected tree. Local releases need no network or sidecar
    // manifest.
    private static List<Release> local(Context c, Uri tree, Map<String, App> known) throws Exception {
        Uri children =
                DocumentsContract.buildChildDocumentsUriUsingTree(
                        tree, DocumentsContract.getTreeDocumentId(tree));
        String[] columns = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE
        };
        Map<String, Release> found = new LinkedHashMap<>();
        Map<String, App> filenames = new HashMap<>();
        for (App app : known.values()) {
            filenames.put(app.filename, app);
        }
        File temp = new File(c.getCacheDir(), "suite-local-candidate.apk");
        try (Cursor items = c.getContentResolver().query(children, columns, null, null, null)) {
            if (items == null) throw new IOException("Cannot read the selected folder.");
            while (items.moveToNext()) {
                String filename = items.getString(1);
                if (filename == null
                        || !filename.toLowerCase(Locale.ROOT).endsWith(".apk")
                        || Document.MIME_TYPE_DIR.equals(items.getString(2))) continue;
                Uri document =
                        DocumentsContract.buildDocumentUriUsingTree(tree, items.getString(0));
                MessageDigest sha = digest();
                try (InputStream input = c.getContentResolver().openInputStream(document);
                        FileOutputStream output = new FileOutputStream(temp)) {
                    if (input == null) throw new IOException("Cannot read " + filename);
                    copy(input, output, sha, APK_LIMIT);
                }
                PackageInfo info =
                        c.getPackageManager()
                                .getPackageArchiveInfo(temp.getAbsolutePath(), signatureFlags());
                App app = info == null ? null : known.get(info.packageName);
                App named = filenames.get(filename);
                if (named != null && named != app)
                    throw new IOException(filename + " has the wrong package or signature.");
                if (app == null) continue;
                if (!signedBy(info, app.certificate))
                    throw new IOException(app.label + " has the wrong signing certificate.");
                Release candidate =
                        new Release(app, version(info), info.versionName, hex(sha.digest()));
                Release previous = found.get(app.pkg);
                if (previous != null
                        && previous.version == candidate.version
                        && !previous.hash.equals(candidate.hash))
                    throw new IOException(
                            "Two different APKs claim the same " + app.label + " version.");
                if (previous == null || previous.version < candidate.version) {
                    replaceCache(temp, cache(c, app));
                    found.put(app.pkg, candidate);
                }
            }
        } finally {
            temp.delete();
        }
        return new ArrayList<>(found.values());
    }

    static long version(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static int signatureFlags() {
        return Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
    }

    static boolean signedBy(PackageInfo info, String fingerprint) {
        Signature[] chain;
        if (Build.VERSION.SDK_INT >= 28) {
            if (info.signingInfo == null || info.signingInfo.hasMultipleSigners()) return false;
            chain = info.signingInfo.getSigningCertificateHistory();
        } else {
            chain = info.signatures;
            if (chain != null && chain.length != 1) return false;
        }
        if (chain != null)
            for (Signature sig : chain)
                if (fingerprint.equals(hex(digest().digest(sig.toByteArray())))) return true;
        return false;
    }

    static File prepare(Context context, Release r, SuiteInstaller.Active active) throws Exception {
        requireActive(active);
        File dest = cache(context, r.app);
        if (!matches(dest, r.hash, active)) {
            if (SuiteInstaller.prefs(context).contains(FOLDER))
                throw new IOException("The folder changed. Check again.");
            requireActive(active);
            File temp = new File(context.getCacheDir(), "suite-download.apk");
            HttpsURLConnection connection = connect(BASE + r.app.filename);
            MessageDigest sha = digest();
            try {
                try (InputStream in = connection.getInputStream();
                        OutputStream out = new FileOutputStream(temp)) {
                    copy(in, out, sha, APK_LIMIT, active);
                }
                if (!r.hash.equals(hex(sha.digest())))
                    throw new IOException(r.app.label + " changed during download. Check again.");
                verifyArchive(context, r, temp);
                requireActive(active);
                replaceCache(temp, dest);
            } finally {
                connection.disconnect();
                temp.delete();
            }
        } else {
            verifyArchive(context, r, dest);
        }
        return dest;
    }

    private static boolean matches(File file, String expected, SuiteInstaller.Active active) throws IOException {
        if (!file.isFile()) return false;
        MessageDigest sha = digest();
        try (FileInputStream in = new FileInputStream(file)) {
            copy(in, null, sha, APK_LIMIT, active);
        }
        return expected.equals(hex(sha.digest()));
    }

    private static void verifyArchive(Context c, Release r, File apk) throws IOException {
        PackageInfo archive =
                c.getPackageManager()
                        .getPackageArchiveInfo(apk.getAbsolutePath(), signatureFlags());
        if (archive == null
                || !r.app.pkg.equals(archive.packageName)
                || version(archive) != r.version
                || !java.util.Objects.equals(r.name, archive.versionName)
                || !signedBy(archive, r.app.certificate))
            throw new IOException(r.app.label + " failed the package, version or publisher check.");
    }

    static void copy(InputStream in, OutputStream out, MessageDigest sha, long limit)
            throws IOException {
        copy(in, out, sha, limit, () -> true);
    }

    private static void requireActive(SuiteInstaller.Active active) throws IOException {
        if (!active.get()) throw new InterruptedIOException("The update screen closed.");
    }

    // Verify the exact bytes sent to Android, including APKs from the local folder or cache.
    static void stage(InputStream in, OutputStream out, Release release, SuiteInstaller.Active active)
            throws IOException {
        MessageDigest sha = digest();
        copy(in, out, sha, APK_LIMIT, active);
        if (!release.hash.equals(hex(sha.digest())))
            throw new IOException(release.app.label + " changed while preparing the install.");
    }

    private static void copy(InputStream in, OutputStream out, MessageDigest sha, long limit,
                             SuiteInstaller.Active active) throws IOException {
        byte[] buffer = new byte[65536];
        long size = 0;
        while (true) {
            requireActive(active);
            int n = in.read(buffer);
            requireActive(active);
            if (n == -1) return;
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            size += n;
            if (size > limit) throw new IOException("Download exceeded the size limit.");
            if (sha != null) sha.update(buffer, 0, n);
            if (out != null) out.write(buffer, 0, n);
        }
    }

    private static MessageDigest digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e);
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes)
            out.append(Character.forDigit((b >>> 4) & 15, 16))
                    .append(Character.forDigit(b & 15, 16));
        return out.toString();
    }
}
