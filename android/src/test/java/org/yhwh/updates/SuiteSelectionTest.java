package org.yhwh.updates;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.Assert.*;

public class SuiteSelectionTest {
    private static SuiteCatalog.Release release(String pkg, String hash) {
        for (SuiteCatalog.App app : SuiteCatalog.APPS)
            if (app.pkg.equals(pkg)) return new SuiteCatalog.Release(app, 50, "5", hash);
        throw new AssertionError(pkg);
    }

    @Test public void installedAppsIncludeCloudButFirstInstallsNeedReview() {
        SuiteCatalog.Report report = new SuiteCatalog.Report();
        SuiteCatalog.Release cloud = release("com.thedynamiclinker.yhwh.cloud.preview", "cloud");
        SuiteCatalog.Release wobot = release("org.ld0.wobot", "wobot");
        SuiteCatalog.Release abc = release("org.ld0.abchouse", "abc");
        SuiteCatalog.Release bts = release("org.rootenterprise.btshouse.offline", "bts");
        report.installed.put(cloud.app.pkg, "4");
        report.installed.put(wobot.app.pkg, "4");
        report.available.addAll(List.of(cloud, wobot, abc));

        SuiteSelection s = new SuiteSelection();
        assertEquals(List.of(cloud, wobot), s.batch(report, null, r -> true));
        assertEquals(List.of(abc), s.batch(report, abc.app.pkg, r -> true));
        assertEquals(List.of(cloud), s.batch(report, null, r -> r != wobot));
        s.selectNew(report, true);
        report.available.add(bts);
        assertEquals(List.of(cloud, wobot, abc), s.batch(report, null, r -> true));
        assertFalse(s.has(release(abc.app.pkg, "changed")));
        assertFalse(new SuiteSelection().has(abc));
        s.include(abc, false);
        s.include(bts, true);
        assertEquals(List.of(bts), s.batch(report, null, r -> false));
        s.selectNew(report, false);
        assertEquals(List.of(cloud, wobot), s.batch(report, null, r -> true));
    }

    @Test public void stageChecksFinalBytesAndStopsWhenScreenCloses() throws Exception {
        byte[] data = new byte[140000];
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(data);
        SuiteCatalog.Release r = release("org.ld0.abchouse", SuiteCatalog.hex(hash));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        SuiteCatalog.stage(new ByteArrayInputStream(data), out, r, () -> true);
        assertTrue(Arrays.equals(data, out.toByteArray()));
        data[2000]++;
        assertThrows(IOException.class, () -> SuiteCatalog.stage(
                new ByteArrayInputStream(data), out, r, () -> true));

        AtomicBoolean visible = new AtomicBoolean(true);
        ByteArrayInputStream input = new ByteArrayInputStream(data) {
            @Override public int read(byte[] b, int off, int len) {
                visible.set(false);
                return super.read(b, off, len);
            }
        };
        out.reset();
        assertThrows(InterruptedIOException.class,
                () -> SuiteCatalog.stage(input, out, r, visible::get));
        assertEquals(0, out.size());
    }
}
