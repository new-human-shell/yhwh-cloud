package com.thedynamiclinker.yhwh.cloud;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;

import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.file.FileVisitResult;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.LinkedHashMap;
import java.util.Collections;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** One rooted, plain directory. No file transfer holds the editor's commit lock. */
final class BoxFiles {
    private final Path root;
    private final Object lock;

    BoxFiles(Path root, Object lock) throws IOException {
        this.root = root.toAbsolutePath().normalize();
        this.lock = lock;
        if (!Files.isDirectory(this.root, NOFOLLOW_LINKS)
                || !this.root.toRealPath().equals(this.root) || !Files.isWritable(this.root)) {
            throw new IOException("Box unavailable. Check the folder and its permissions.");
        }
    }

    static void validate(String path) throws IOException {
        for (String part : path.split("/", -1)) {
            if (part.isEmpty() || part.startsWith(".") || part.contains("\\")
                    || part.indexOf('\0') >= 0 || part.contains("\r") || part.contains("\n")) {
                throw new IOException("Invalid box path");
            }
        }
    }

    Path file(String name) throws IOException {
        validate(name);
        return safe(root.resolve(name));
    }

    Path internal(String name) throws IOException {
        if (!name.startsWith(".trash/") && !name.startsWith(".yhwh/") && !name.startsWith(".obsidian/snippets")) {
            throw new IOException("Unknown settings path");
        }
        return safe(root.resolve(name));
    }

    private Path safe(Path path) throws IOException {
        if (!path.normalize().equals(path) || !path.startsWith(root) || path.equals(root))
            throw new IOException("Invalid box path");
        for (Path p = path; !p.equals(root.getParent()); p = p.getParent()) {
            if (Files.isSymbolicLink(p)) throw new IOException("Symlinks are not synced");
            if (p.equals(root)) break;
        }
        return path;
    }

    private static final Map<Path, String[]> CACHE = Collections.synchronizedMap(
        new LinkedHashMap<Path, String[]>(256, 0.75f, true) {
            @Override protected boolean removeEldestEntry(Map.Entry<Path, String[]> entry) {
                return size() > 65536;
            }
        });

    private static String key(BasicFileAttributes a) throws IOException {
        if (!a.isRegularFile()) throw new IOException("Expected a regular file");
        return a.lastModifiedTime().to(TimeUnit.NANOSECONDS) + ":" + a.size() + ":" + a.fileKey();
    }

    private static String revision(Path file, BasicFileAttributes a) throws IOException {
        String stat = key(a);
        String[] cached = CACHE.get(file);
        if (cached != null && stat.equals(cached[0])) return cached[1];
        MessageDigest sha = digest();
        try (InputStream in = Files.newInputStream(file, NOFOLLOW_LINKS)) {
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) != -1;) sha.update(buffer, 0, n);
        }
        if (!stat.equals(key(Files.readAttributes(file, BasicFileAttributes.class, NOFOLLOW_LINKS))))
            throw new IOException("File changed during scan");
        String hash = hex(sha);
        CACHE.put(file, new String[]{stat, hash});
        return hash;
    }

    private static MessageDigest digest() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }

    private static String hex(MessageDigest sha) {
        StringBuilder hash = new StringBuilder("sha256:");
        for (byte b : sha.digest()) {
            hash.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
        }
        return hash.toString();
    }

    static String revision(Path file) throws IOException {
        try {
            return revision(file, Files.readAttributes(file, BasicFileAttributes.class, NOFOLLOW_LINKS));
        } catch (NoSuchFileException missing) {
            return null;
        }
    }

    static void require(Path file, String expected) throws IOException {
        if (!Objects.equals(expected, revision(file)))
            throw new IOException("Local file changed. Reopen it before saving.");
    }

    Map<String, String> list() throws IOException { return list(true); }

    Map<String, String> list(boolean hash) throws IOException {
        Map<String, String> files = new TreeMap<>();
        // A permission error, ejected SD card or other incomplete scan must abort
        // reconciliation, never masquerade as a directory full of deletions.
        Files.walkFileTree(root, new SimpleFileVisitor<Path>() {
            @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
                return !dir.equals(root) && dir.getFileName().toString().startsWith(".")
                    ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path item, BasicFileAttributes a) throws IOException {
                if (!item.getFileName().toString().startsWith(".")) {
                    String name = root.relativize(item).toString();
                    validate(name);
                    if (hash) files.put(name, revision(item, a));
                    else if (a.isRegularFile()) files.put(name, "");
                }
                return FileVisitResult.CONTINUE;
            }
        });
        return files;
    }

    static String text(Path file) throws IOException {
        if (Files.size(file) > 8L * 1024 * 1024)
            throw new IOException("This file is too large for the text editor.");
        return UTF_8.newDecoder().decode(ByteBuffer.wrap(Files.readAllBytes(file))).toString();
    }

    static void atomic(Path target, byte[] data) throws IOException {
        Files.createDirectories(target.getParent());
        Path partial = Files.createTempFile(target.getParent(), ".yhwh-", ".part");
        try {
            try (FileOutputStream out = new FileOutputStream(partial.toFile())) {
                out.write(data);
                out.getFD().sync();
            }
            Files.move(partial, target, ATOMIC_MOVE, REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(partial);
        }
    }

    String write(String name, String expected, String text) throws IOException {
        byte[] data = text.getBytes(UTF_8);
        return receive(name, expected, new ByteArrayInputStream(data), data.length);
    }

    String receive(String name, String expected, InputStream source, long length) throws IOException {
        Path target = file(name);
        require(target, expected);
        MessageDigest sha = digest();
        Files.createDirectories(target.getParent());
        Path partial = Files.createTempFile(target.getParent(), ".yhwh-", ".part");
        try {
            try (FileOutputStream out = new FileOutputStream(partial.toFile())) {
                long total = 0;
                byte[] data = new byte[65536];
                for (int count; (count = source.read(data)) != -1; ) {
                    sha.update(data, 0, count);
                    out.write(data, 0, count);
                    total += count;
                }
                if (length >= 0 && total != length) throw new IOException("Incomplete transfer");
                out.getFD().sync();
            }
            String newRev = hex(sha);
            String stamp = key(Files.readAttributes(partial, BasicFileAttributes.class, NOFOLLOW_LINKS));
            synchronized (lock) {
                require(file(name), expected);
                if (expected == null) Files.move(partial, target);
                else Files.move(partial, target, ATOMIC_MOVE, REPLACE_EXISTING);
                CACHE.put(target, new String[]{stamp, newRev});
                return newRev;
            }
        } finally {
            Files.deleteIfExists(partial);
        }
    }

    String move(String name, String expected, String to) throws IOException {
        synchronized (lock) {
            Path source = file(name);
            require(source, expected);
            Path target = to == null ? internal(".trash/" + UUID.randomUUID() + "/" + name)
                                      : file(to);
            require(target, null);
            Files.createDirectories(target.getParent());
            Files.move(source, target);
            CACHE.remove(source);
            CACHE.remove(target);
            return expected;
        }
    }

    void duplicate(String name, String expected, String copy) throws IOException {
        Path source = file(name);
        try (FileInputStream in = new FileInputStream(source.toFile())) {
            require(source, expected);
            receive(copy, null, in, in.getChannel().size());
        }
    }

    static Map<String, String> lines(Path path) throws IOException {
        Map<String, String> result = new TreeMap<>();
        if (Files.notExists(path, NOFOLLOW_LINKS)) return result;
        for (String line : Files.readAllLines(path, UTF_8)) {
            int tab = line.indexOf('\t');
            if (tab > 0 && !line.startsWith("#")) result.put(line.substring(0, tab), line.substring(tab + 1));
        }
        return result;
    }

    static void lines(Path path, Map<String, String> values) throws IOException {
        StringBuilder text = new StringBuilder();
        for (Map.Entry<String, String> e : values.entrySet()) {
            String key = e.getKey(), value = e.getValue();
            if (!key.matches("[A-Za-z0-9_.-]+") || value.contains("\n") || value.contains("\r"))
                throw new IOException("Settings must be one line each");
            text.append(key).append('\t').append(value).append('\n');
        }
        atomic(path, text.toString().getBytes(UTF_8));
    }
}
