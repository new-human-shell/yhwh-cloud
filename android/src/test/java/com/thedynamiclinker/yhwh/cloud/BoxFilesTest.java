package com.thedynamiclinker.yhwh.cloud;

import static org.junit.Assert.*;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.util.Random;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class BoxFilesTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    @Test public void pathsStayInVisibleFiles() {
        for (String path : new String[]{"", "/root", "../outside", "a/../x", "a/.git/config",
                "a//b", "a/.", "x\\y", ".yhwh/settings", "x\n"}) {
            assertThrows(IllegalArgumentException.class, () -> BoxFiles.path(path));
        }
        assertArrayEquals(new String[]{"Notes","山 #1.md"}, BoxFiles.path("Notes/山 #1.md"));
    }

    @Test public void privateSettingsSurviveReopenAndNeverFollowLinks() throws Exception {
        var root = folder.newFolder().toPath();
        var files = new BoxFiles(new BoxFiles.Local(root));
        assertEquals("", files.settings());
        files.configure("font 18\n");
        var next = new BoxFiles(new BoxFiles.Local(root));
        assertEquals("font 18\n", next.settings());
        var link = Files.createSymbolicLink(root.resolve("alias"), root.resolve(".yhwh"));
        assertThrows(java.io.IOException.class, () -> next.open("alias/settings"));
        Files.delete(link);
    }

    @Test public void snippetsPreferLocalOverridesAndIgnoreLinks() throws Exception {
        var root = folder.newFolder().toPath();
        var files = new BoxFiles(new BoxFiles.Local(root));
        assertTrue(files.snippets().isEmpty());
        var original = Files.createDirectories(root.resolve(".obsidian/snippets"));
        var custom = Files.createDirectories(root.resolve(".yhwh/snippets"));
        Files.write(original.resolve("one.css"), "one".getBytes());
        Files.write(original.resolve("shared name.css"), "before".getBytes());
        Files.write(custom.resolve("shared name.css"), "after".getBytes());
        Files.write(custom.resolve("other.txt"), "ignore".getBytes());
        Files.createSymbolicLink(custom.resolve("linked.css"), custom.resolve("other.txt").toAbsolutePath());
        assertEquals(java.util.Map.of("one", "one", "shared name", "after"), files.snippets());
    }

    @Test public void compareUsesEveryByteAcrossPacketBoundaries() throws Exception {
        byte[] data = new byte[120001];
        new Random(13).nextBytes(data);
        var shortReads = new ByteArrayInputStream(data) {
            @Override public int read(byte[] dest, int offset, int size) {
                return super.read(dest, offset, Math.min(503, size));
            }
        };
        assertTrue(CloudConnection.equal(new ByteArrayInputStream(data), shortReads));
        byte[] different = data.clone();
        different[different.length - 1]++;
        assertFalse(CloudConnection.equal(new ByteArrayInputStream(data), new ByteArrayInputStream(different)));
    }
}
