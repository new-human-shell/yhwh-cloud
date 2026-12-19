package com.thedynamiclinker.yhwh.cloud;

import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

/** The ordinary directory and Android's system picker expose the same small interface. */
final class BoxFiles {
    interface Entry {
        String name();
        boolean directory();
        long size() throws IOException;
        long modified() throws IOException;
        List<Entry> children() throws IOException;
        Entry child(String name) throws IOException;
        Entry mkdir(String name) throws IOException;
        InputStream open() throws IOException;
        void replace(String name, InputStream data) throws IOException;
        void delete() throws IOException;
    }

    static final class Local implements Entry {
        final Path file;
        Local(Path file) { this.file = file; }
        public String name() { return file.getFileName().toString(); }
        public boolean directory() { return Files.isDirectory(file, NOFOLLOW_LINKS); }
        public long size() throws IOException { return Files.size(file); }
        public long modified() throws IOException { return Files.getLastModifiedTime(file, NOFOLLOW_LINKS).toMillis(); }
        public List<Entry> children() throws IOException {
            var result = new ArrayList<Entry>();
            try (var files = Files.newDirectoryStream(file)) {
                for (Path path : files) {
                    if (Files.isRegularFile(path, NOFOLLOW_LINKS) || Files.isDirectory(path, NOFOLLOW_LINKS))
                        result.add(new Local(path));
                }
            }
            return result;
        }
        public Entry child(String name) throws IOException {
            Path path = file.resolve(name);
            if (Files.notExists(path, NOFOLLOW_LINKS)) return null;
            if (!Files.isDirectory(path, NOFOLLOW_LINKS) && !Files.isRegularFile(path, NOFOLLOW_LINKS))
                throw new IOException("Cannot open " + name);
            return new Local(path);
        }
        public Entry mkdir(String name) throws IOException { return new Local(Files.createDirectory(file.resolve(name))); }
        public InputStream open() throws IOException { return Files.newInputStream(file, NOFOLLOW_LINKS); }
        public void replace(String name, InputStream data) throws IOException {
            Path temp = Files.createTempFile(file, ".saving", "");
            try {
                try (OutputStream out = Files.newOutputStream(temp)) { copy(data, out); }
                Files.move(temp, file.resolve(name), ATOMIC_MOVE, REPLACE_EXISTING);
            } finally { Files.deleteIfExists(temp); }
        }
        public void delete() throws IOException { Files.delete(file); }
    }

    static void copy(InputStream data, OutputStream out) throws IOException {
        byte[] buffer = new byte[65536];
        for (int n; (n = data.read(buffer)) != -1;) out.write(buffer, 0, n);
    }

    static byte[] bytes(InputStream data, int limit) throws IOException {
        try (data; var out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            for (int n; (n = data.read(buffer)) != -1;) {
                if (out.size() + n > limit) throw new IOException("File too large to display");
                out.write(buffer, 0, n);
            }
            return out.toByteArray();
        }
    }

    static String[] path(String path) {
        String[] parts = path.split("/", -1);
        for (String part : parts) {
            if (part.isEmpty() || part.startsWith(".") || part.contains("\\") || part.contains("/")
                    || part.chars().anyMatch(c -> c < 32))
                throw new IllegalArgumentException("Invalid name in " + path);
        }
        return parts;
    }

    private final Entry root;
    BoxFiles(Entry root) { this.root = root; }

    private static Entry directory(Entry parent, String name, boolean create) throws IOException {
        Entry dir = parent.child(name);
        if (dir == null && create) dir = parent.mkdir(name);
        if (dir != null && !dir.directory()) throw new IOException(name + " is not a folder");
        return dir;
    }

    private Entry parent(String[] path, boolean create) throws IOException {
        Entry folder = root;
        for (int i = 0; i < path.length - 1; i++) {
            folder = directory(folder, path[i], create);
            if (folder == null) throw new IOException("Missing folder " + path[i]);
        }
        return folder;
    }

    static String readText(Entry root, String file) throws IOException {
        Entry source = root == null ? null : root.child(file);
        return source == null ? "" : new String(bytes(source.open(), 1024 * 1024), StandardCharsets.UTF_8);
    }

    static void writeText(Entry root, String file, String text) throws IOException {
        root.replace(file, new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    void prepare() throws IOException {
        Entry config = directory(root, ".yhwh", true);
        if (config.child("settings") == null) writeText(config, "settings", "");
    }

    String settings() throws IOException { return readText(directory(root, ".yhwh", false), "settings"); }
    void configure(String text) throws IOException { writeText(directory(root, ".yhwh", true), "settings", text); }

    // Keep local CSS separate from the visible files returned to sync.
    Map<String,String> snippets() throws IOException {
        Map<String,String> styles = new TreeMap<>();
        for (String name : new String[]{".obsidian", ".yhwh"}) {
            var hidden = directory(root, name, false);
            if (hidden == null) continue;
            var folder = directory(hidden, "snippets", false);
            if (folder == null) continue;
            for (var file : folder.children()) {
                String leaf = file.name();
                if (file.directory() || leaf.startsWith(".") || !leaf.endsWith(".css") || file.size() > (1 << 20))
                    continue;
                try {
                    var css = bytes(file.open(), 1 << 20);
                    styles.put(leaf.substring(0, leaf.length() - 4), new String(css, StandardCharsets.UTF_8));
                } catch (IOException ignored) {
                    // A missing or unreadable stylesheet must not block opening the notes.
                }
            }
        }
        return styles;
    }

    JSONArray list() throws IOException, JSONException {
        JSONArray result = new JSONArray();
        walk(root, "", result);
        return result;
    }

    private static void walk(Entry dir, String base, JSONArray result) throws IOException, JSONException {
        for (Entry entry : dir.children()) {
            if (entry.name().startsWith(".")) continue;
            if (path(entry.name()).length != 1) throw new IOException("Invalid file name");
            String relative = base + entry.name();
            if (entry.directory()) walk(entry, relative + "/", result);
            else result.put(stat(entry, relative));
        }
    }

    private static JSONObject stat(Entry file, String path) throws IOException, JSONException {
        return new JSONObject().put("path", path).put("size", file.size()).put("mtime", file.modified());
    }

    InputStream open(String file) throws IOException {
        String[] names = path(file);
        Entry source = parent(names, false).child(names[names.length - 1]);
        if (source == null || source.directory()) throw new IOException("Missing file " + file);
        return source.open();
    }

    private static void check(Entry existing, Object expected) throws IOException, JSONException {
        if (existing != null && existing.directory()) throw new IOException("A folder has the same name");
        if (expected == null) return;
        if (expected == JSONObject.NULL && existing == null) return;
        if (expected instanceof JSONObject match && existing != null
                && match.getLong("size") == existing.size()
                && match.getLong("mtime") == existing.modified()) return;
        throw new IOException("File changed on disk. Reopen to see changes.");
    }

    void verify(String file, Object expected) throws IOException, JSONException {
        String[] names = path(file);
        check(parent(names, false).child(names[names.length - 1]), expected);
    }

    JSONObject write(String file, InputStream data, Object expected) throws IOException, JSONException {
        String[] names = path(file);
        String name = names[names.length - 1];
        Entry folder = parent(names, true);
        check(folder.child(name), expected);
        folder.replace(name, data);
        Entry written = folder.child(name);
        if (written == null) throw new IOException("Cannot confirm save: " + file);
        return stat(written, file);
    }

    // Private files and cache live on the same filesystem. Move the staged
    // download into place without copying the attachment under the save lock.
    JSONObject install(String file, Path stage, Object expected) throws IOException, JSONException {
        if (root instanceof Local) {
            String[] names = path(file);
            String name = names[names.length - 1];
            Local folder = (Local) parent(names, true);
            check(folder.child(name), expected);
            var target = folder.file.resolve(name);
            Files.move(stage, target, ATOMIC_MOVE, REPLACE_EXISTING);
            return stat(new Local(target), file);
        }
        try (var data = Files.newInputStream(stage)) {
            return write(file, data, expected);
        }
    }

    void remove(String file, Object expected) throws IOException, JSONException {
        String[] names = path(file);
        Entry current = parent(names, false).child(names[names.length - 1]);
        if (current == null) return;
        check(current, expected);
        Entry trash = directory(directory(root, ".yhwh", true), "trash", true);
        Entry backup = trash.mkdir(UUID.randomUUID().toString());
        try (InputStream data = current.open()) {
            new BoxFiles(backup).write(file, data, JSONObject.NULL);
        }
        check(parent(names, false).child(current.name()), expected);
        current.delete();
    }
}
