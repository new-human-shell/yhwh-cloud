package com.thedynamiclinker.yhwh.cloud;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class BoxFilesTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    private BoxFiles box;
    private Path root;

    @Before public void init() throws IOException {
        root = temp.newFolder("box").toPath();
        box = new BoxFiles(root, new Object());
    }

    @Test public void offlineRestartAndTrash() throws IOException {
        String revision = box.write("notes/α.md", null, "one");
        box = new BoxFiles(root, new Object());
        assertEquals("one", BoxFiles.text(box.file("notes/α.md")));
        String newer = box.write("notes/α.md", revision, "two");
        assertNotEquals(revision, newer);
        assertThrows(IOException.class, () -> box.write("notes/α.md", revision, "stale"));
        box.duplicate("notes/α.md", newer, "conflict.md");
        assertThrows(IOException.class, () -> box.duplicate("notes/α.md", newer, "conflict.md"));
        box.move("notes/α.md", newer, null);
        assertEquals(1, box.list().size());
        assertEquals("two", BoxFiles.text(box.file("conflict.md")));
    }

    @Test public void hostilePaths() throws IOException {
        Files.createSymbolicLink(root.resolve("link"), temp.getRoot().toPath());
        for (String path : new String[]{"", "link/name", "/a", "../a", ".git/a", ".yhwh/settings",
            "notes/../secret", "empty//line", "a\\b", "a\nb"}) {
            assertThrows(path, IOException.class, () -> box.file(path));
        }
        assertThrows(IOException.class, () -> box.list());
    }

    @Test public void interruptedTransfer() throws IOException {
        String revision = box.write("a.md", null, "one");
        assertThrows(IOException.class, () -> box.receive("a.md", revision,
            new ByteArrayInputStream(new byte[]{42}), 3));
        assertEquals("one", BoxFiles.text(box.file("a.md")));
        assertEquals(1, box.list().size());
    }

    @Test public void editedDuringDownload() throws IOException {
        String revision = box.write("a.md", null, "one");
        ByteArrayInputStream bytes = new ByteArrayInputStream(new byte[]{42}) {
            @Override public int read(byte[] buffer) throws IOException {
                int n = super.read(buffer);
                if (n > 0) box.write("a.md", revision, "my draft");
                return n;
            }
        };
        assertThrows(IOException.class, () -> box.receive("a.md", revision, bytes, 1));
        assertEquals("my draft", BoxFiles.text(box.file("a.md")));
    }

    @Test public void settings() throws IOException {
        Path settings = box.internal(".yhwh/settings");
        BoxFiles.lines(settings, Map.of("color", "green"));
        assertTrue(box.list().isEmpty());
        assertEquals("green", BoxFiles.lines(settings).get("color"));
        assertThrows(IOException.class, () -> BoxFiles.lines(settings, Map.of("color", "green\ninjected")));
    }
}
