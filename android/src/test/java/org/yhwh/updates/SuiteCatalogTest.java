package org.yhwh.updates;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.io.IOException;
import java.util.List;
import static org.junit.Assert.*;

public class SuiteCatalogTest {
    private static final String NEW = "org.ld0.future";
    private static final String HASH = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

    private JSONObject row(String pkg, String file) throws Exception {
        return new JSONObject().put("packageName", pkg).put("versionCode", 3).put("versionName", "3.0")
                .put("url", SuiteCatalog.BASE + file).put("sha256", HASH);
    }

    private JSONObject feed() throws Exception {
        JSONArray core = new JSONArray(), extras = new JSONArray();
        for (SuiteCatalog.App app : SuiteCatalog.APPS) {
            (core.length() < 8 ? core : extras).put(row(app.pkg, app.filename));
        }
        return new JSONObject().put("schema", 1).put("apps", core).put("additionalApps", extras);
    }

    private String registration(String file, String signer) throws Exception {
        return new JSONObject().put("future", new JSONObject().put("package", NEW)
                .put("label", "Future").put("file", file).put("signer", signer)).toString();
    }

    @Test public void bundledAppsAndOldCache() throws Exception {
        SuiteRegistry registry = new SuiteRegistry("{}");
        assertEquals("Wobot", registry.known.get("org.ld0.wobot").label);
        assertEquals("YTDL", registry.known.get("org.rootenterprise.ytdl").label);
        JSONObject data = feed();
        assertFalse(registry.missing(SuiteCatalog.extras(data)));
        data.remove("additionalApps");
        assertEquals(8, SuiteCatalog.parse(data, registry, new SuiteCatalog.Report()).size());
    }

    @Test public void newAppNeedsIndependentRegistrationThenWorksOffline() throws Exception {
        SuiteRegistry registry = new SuiteRegistry("{}");
        JSONObject data = feed();
        SuiteCatalog.extras(data).put(row(NEW, "future.apk").put("signer", HASH));
        assertTrue(registry.missing(SuiteCatalog.extras(data)));
        SuiteCatalog.Report report = new SuiteCatalog.Report();
        assertEquals(SuiteCatalog.APPS.length, SuiteCatalog.parse(data, registry, report).size());
        assertTrue(report.unverified);
        SuiteRegistry fresh = registry.extend(registration("future.apk", HASH));
        for (SuiteRegistry r : new SuiteRegistry[]{fresh, new SuiteRegistry(fresh.snapshot())}) {
            assertFalse(r.missing(SuiteCatalog.extras(data)));
            List<SuiteCatalog.Release> releases = SuiteCatalog.parse(data, r, new SuiteCatalog.Report());
            assertEquals(SuiteCatalog.APPS.length + 1, releases.size());
            SuiteCatalog.Release app = releases.get(releases.size() - 1);
            assertEquals("Future", app.app.label);
            assertEquals(HASH, app.app.certificate);
        }
    }

    @Test public void noReassignmentOrDownloadRedirection() throws Exception {
        SuiteRegistry initial = new SuiteRegistry("{}");
        assertThrows(IOException.class, () -> initial.extend(registration("wobot.apk", HASH)));
        assertThrows(IOException.class, () -> initial.extend(registration("../other.apk", HASH)));
        SuiteRegistry registry = initial.extend(registration("future.apk", HASH));
        assertThrows(IOException.class, () -> registry.extend(registration("future.apk", "0" + HASH.substring(1))));
        JSONObject data = feed();
        JSONObject extra = row(NEW, "future.apk");
        SuiteCatalog.extras(data).put(extra);
        extra.put("url", "https://example.invalid/future.apk");
        assertThrows(IOException.class, () -> SuiteCatalog.parse(data, registry, new SuiteCatalog.Report()));
        extra.put("url", SuiteCatalog.BASE + "future.apk");
        SuiteCatalog.extras(data).put(extra);
        assertThrows(IOException.class, () -> SuiteCatalog.parse(data, registry, new SuiteCatalog.Report()));
    }

    @Test public void firstInstallIsDistinctFromUpgradeAndChecksDevice() throws Exception {
        SuiteRegistry registry = new SuiteRegistry("{}").extend(registration("future.apk", HASH));
        JSONObject data = feed();
        SuiteCatalog.extras(data).put(row(NEW, "future.apk").put("minSdk", 29)
                .put("abis", new JSONArray().put("arm64-v8a")));
        SuiteCatalog.Report report = new SuiteCatalog.Report();
        List<SuiteCatalog.Release> releases = SuiteCatalog.parse(data, registry, report);
        SuiteCatalog.Release app = releases.get(releases.size() - 1);
        assertFalse(app.supports(28, new String[]{"arm64-v8a"}));
        assertFalse(app.supports(35, new String[]{"x86_64"}));
        assertTrue(app.supports(29, new String[]{"arm64-v8a", "armeabi-v7a"}));
        assertTrue(report.isNew(app));
        report.installed.put(NEW, "2.0");
        assertFalse(report.isNew(app));
    }
}
