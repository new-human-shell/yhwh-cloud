package com.thedynamiclinker.yhwh.cloud;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The only native paths the renderer can select are registered through the system picker. */
final class BoxStore {
    private static final String ALIAS = "yhwh-cloud-dav";
    private static final Object CONFIG = new Object();
    private static final Map<String, BoxDav> SESSIONS = new ConcurrentHashMap<>();
    private static final Map<String, Object> LOCKS = new ConcurrentHashMap<>();
    private final Path config, stateDir;

    BoxStore(Context app) throws IOException {
        Path home = app.getFilesDir().toPath().toRealPath();
        config = home.resolve(".config/yhwh-cloud/boxes");
        // Reconciliation baselines survive eviction of disposable UI caches.
        stateDir = home.resolve(".local/state/yhwh-cloud");
        synchronized (CONFIG) {
            if (Files.notExists(config)) {
                Path local = home.resolve("Horeb");
                Files.createDirectories(local);
                Map<String,String> values = new java.util.TreeMap<>();
                values.put("active", "horeb");
                values.put("horeb.root", local.toString());
                BoxFiles.lines(config, values);
            }
        }
    }

    static final class Box {
        final String id, url, username, secret, generation;
        final Path root;

        Box(String id, Map<String, String> values) throws IOException {
            String path = values.get(id + ".root");
            if (path == null || !id.matches("[a-z0-9-]+")) throw new IOException("Unknown box");
            this.id = id;
            root = Paths.get(path);
            url = values.getOrDefault(id + ".url", "");
            username = values.getOrDefault(id + ".username", "");
            secret = values.getOrDefault(id + ".secret", "");
            generation = values.getOrDefault(id + ".generation", "");
        }

        BoxFiles files() throws IOException {
            return new BoxFiles(root, LOCKS.computeIfAbsent(id, key -> new Object()));
        }

        JSONObject info() throws JSONException {
            return new JSONObject().put("id", id).put("root", root.toString())
                .put("name", root.getFileName().toString()).put("url", url).put("username", username);
        }

        BoxDav dav() throws Exception {
            if (url.isEmpty()) throw new IOException("This box is offline.");
            BoxDav saved = SESSIONS.get(generation);
            if (saved != null) return saved;
            BoxDav current = new BoxDav(url, username, decrypt(id, url, username, secret));
            BoxDav other = SESSIONS.putIfAbsent(generation, current);
            return other == null ? current : other;
        }

        void check(JSONObject args) throws IOException {
            if (!url.equals(args.optString("url")) || !username.equals(args.optString("username")))
                throw new IOException("Cloud connection changed.");
        }
    }

    Box get(String id) throws IOException {
        synchronized (CONFIG) { return new Box(id, BoxFiles.lines(config)); }
    }

    boolean connected() throws IOException {
        synchronized (CONFIG) {
            for (var entry : BoxFiles.lines(config).entrySet()) {
                if (entry.getKey().endsWith(".url") && !entry.getValue().isEmpty()) return true;
            }
            return false;
        }
    }

    JSONObject boot() throws Exception {
        synchronized (CONFIG) {
            Map<String, String> values = BoxFiles.lines(config);
            JSONArray boxes = new JSONArray();
            for (String key : values.keySet()) if (key.endsWith(".root")) {
                boxes.put(new Box(key.substring(0, key.length()-5), values).info());
            }
            String active = values.get("active");
            try { new Box(active, values).files(); }
            catch (IOException unavailable) { active = "horeb"; }
            return new JSONObject().put("active", active).put("boxes", boxes).put("secure", true)
                .put("global", new JSONObject(BoxFiles.lines(config.resolveSibling("settings"))));
        }
    }

    JSONObject add(Path selected) throws Exception {
        Path root = selected.toRealPath();
        synchronized (CONFIG) {
            Map<String, String> values = BoxFiles.lines(config);
            for (String entry : values.keySet()) if (entry.endsWith(".root")) {
                Box box = new Box(entry.substring(0, entry.length()-5), values);
                if (box.root.equals(root)) return box.info();
                if (box.root.startsWith(root) || root.startsWith(box.root))
                    throw new IOException("Choose a folder outside your other boxes.");
            }
            String id = UUID.randomUUID().toString();
            values.put(id + ".root", root.toString());
            Box box = new Box(id, values);
            box.files();
            BoxFiles.lines(config, values);
            return box.info();
        }
    }

    void activate(String id) throws Exception {
        synchronized (CONFIG) {
            Map<String,String> values = BoxFiles.lines(config);
            new Box(id, values).files();
            values.put("active", id);
            BoxFiles.lines(config, values);
        }
    }

    JSONObject connect(Box previous, JSONObject args) throws Exception {
        String id = previous.id;
        String url = args.getString("url").trim();
        String user = url.isEmpty() ? "" : args.getString("username");
        String secret = "";
        if (!url.isEmpty()) {
            String normalized = ServerAddress.parse(url);
            if (normalized == null || "/".equals(java.net.URI.create(normalized).getPath())
                    || "/dav/".equals(java.net.URI.create(normalized).getPath()))
                throw new IOException("Choose a WebDAV folder.");
            url = normalized;
            String password = args.getString("password");
            BoxDav dav = new BoxDav(url, user, password);
            dav.folders(); // Verify an accessible DAV collection before replacing the association.
            secret = encrypt(id, url, user, password);
        }
        synchronized (CONFIG) {
            Map<String,String> values = BoxFiles.lines(config);
            Box current = new Box(id, values);
            if (!current.generation.equals(previous.generation)) throw new IOException("Connection changed.");
            if (!url.equals(current.url) || !user.equals(current.username)) {
                values.put(id + ".generation", UUID.randomUUID().toString());
            }
            SESSIONS.remove(current.generation);
            values.put(id + ".url", url);
            values.put(id + ".username", user);
            values.put(id + ".secret", secret);
            BoxFiles.lines(config, values);
            return new Box(id, values).info();
        }
    }

    JSONObject state(Box box, JSONObject update) throws Exception {
        if (box.generation.isEmpty() || box.url.isEmpty()
                || !get(box.id).generation.equals(box.generation))
            throw new IOException("Cloud connection changed.");
        // A generation gets its own file, so a large state write cannot
        // stall local edits or replace another connection's baseline.
        Path file = stateDir.resolve(box.generation + ".json");
        if (update != null) {
            BoxFiles.atomic(file, update.toString().getBytes(UTF_8));
            return null;
        }
        if (Files.notExists(file)) return new JSONObject();
        return new JSONObject(new String(Files.readAllBytes(file), UTF_8));
    }

    private static synchronized SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private static String encrypt(String id, String url, String user, String password) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD((id + "\n" + url + "\n" + user).getBytes(UTF_8));
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":"
            + Base64.encodeToString(cipher.doFinal(password.getBytes(UTF_8)), Base64.NO_WRAP);
    }

    private static String decrypt(String id, String url, String user, String secret) throws Exception {
        String[] parts = secret.split(":", -1);
        if (parts.length != 2) throw new IOException("Reconnect this box to restore credentials.");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        cipher.updateAAD((id + "\n" + url + "\n" + user).getBytes(UTF_8));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), UTF_8);
    }
}
