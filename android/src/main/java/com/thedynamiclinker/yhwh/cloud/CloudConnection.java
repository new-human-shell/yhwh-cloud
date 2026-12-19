package com.thedynamiclinker.yhwh.cloud;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.Credentials;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import org.json.JSONObject;

/** The password never goes into the box, localStorage, a URL, or a WebView response. */
final class CloudConnection {
    private static final String KEY = "yhwh-cloud";
    private final Context context;
    private final SharedPreferences accounts;
    private final OkHttpClient http = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build();

    CloudConnection(Context context) {
        this.context = context;
        accounts = context.getSharedPreferences("connections", Context.MODE_PRIVATE);
    }

    boolean connected() { return !accounts.getAll().isEmpty(); }
    void cancel() { http.dispatcher().cancelAll(); }

    private static synchronized SecretKey key() throws Exception {
        var store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY)) return (SecretKey) store.getKey(KEY, null);
        var generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    void save(String id, JSONObject args) throws Exception {
        String url = args.getString("url");
        if (url.isEmpty()) {
            if (!accounts.edit().remove(id).commit()) throw new IOException("Cannot forget this account");
            return;
        }
        String user = args.getString("user");
        String normalized = ServerAddress.parse(url);
        if (normalized == null || user.contains(":") || user.isEmpty())
            throw new IOException("Check your server address and username");
        JSONObject account = new JSONObject().put("url", normalized).put("user", user)
            .put("password", args.getString("password"));
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        byte[] encrypted = cipher.doFinal(account.toString().getBytes(StandardCharsets.UTF_8));
        if (!accounts.edit().putString(id, base64(cipher.getIV()) + ":" + base64(encrypted)).commit())
            throw new IOException("Cannot save this account");
    }

    private static String base64(byte[] data) { return Base64.encodeToString(data, Base64.NO_WRAP); }

    private JSONObject load(String id) throws Exception {
        String value = accounts.getString(id, null);
        if (value == null) return null;
        String[] parts = value.split(":");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], 0)));
        cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(parts[1], 0)), StandardCharsets.UTF_8));
    }

    JSONObject describe(String id) throws Exception {
        var account = load(id);
        if (account != null) account.remove("password");
        return account;
    }

    static boolean equal(java.io.InputStream a, java.io.InputStream b) throws IOException {
        byte[] left = new byte[32768];
        byte[] right = new byte[left.length];
        while (true) {
            int count = a.read(left);
            if (count < 0) return b.read() == -1;
            for (int offset = 0; offset < count;) {
                int n = b.read(right, offset, count - offset);
                if (n < 0) return false;
                offset += n;
            }
            for (int i = 0; i < count; i++) if (left[i] != right[i]) return false;
        }
    }

    JSONObject request(String id, BoxFiles box, JSONObject args) throws Exception {
        var account = load(id);
        if (account == null) throw new IOException("Reconnect this box to sync");
        String method = args.getString("method");
        if (!Arrays.asList("PROPFIND", "PUT", "GET", "MKCOL", "DELETE").contains(method))
            throw new IOException("Unknown WebDAV method");
        HttpUrl.Builder url = HttpUrl.get(account.getString("url")).newBuilder();
        String path = args.getString("path");
        if (!path.isEmpty()) {
            BoxFiles.path(path.endsWith("/") ? path.substring(0, path.length() - 1) : path);
            url.addPathSegments(path);
        }
        Request.Builder request = new Request.Builder().url(url.build()).header("Authorization",
            Credentials.basic(account.getString("user"), account.getString("password"), StandardCharsets.UTF_8));
        JSONObject headers = args.optJSONObject("headers");
        if (headers != null) for (var it = headers.keys(); it.hasNext();) {
            String name = it.next();
            if (name.matches("(?i)if-match|if-none-match|depth|content-type"))
                request.header(name, headers.getString(name));
        }

        // Snapshot uploads before network I/O so edits can continue. Stage downloads
        // independently, then check the current local revision under the write lock.
        java.nio.file.Path stage = null;
        try {
            RequestBody body = null;
            if (args.has("upload")) {
                if (!method.equals("PUT")) throw new IOException("Expected PUT");
                box.verify(args.getString("upload"), args.opt("expected"));
                stage = Files.createTempFile(context.getCacheDir().toPath(), "upload", "");
                try (var data = box.open(args.getString("upload")); var out = Files.newOutputStream(stage)) {
                    BoxFiles.copy(data, out);
                }
                box.verify(args.getString("upload"), args.opt("expected"));
                body = RequestBody.create(stage.toFile(), null);
            } else if (args.has("data") || method.equals("PUT")) {
                body = RequestBody.create(Base64.decode(args.optString("data"), 0), null);
            }
            try (var response = http.newCall(request.method(method, body).build()).execute()) {
                JSONObject result = new JSONObject().put("status", response.code())
                    .put("etag", response.header("ETag", "")).put("data", "");
                if (response.isSuccessful() && method.equals("GET") && args.has("download")) {
                    stage = Files.createTempFile(context.getCacheDir().toPath(), "download", "");
                    try (var out = Files.newOutputStream(stage)) {
                        BoxFiles.copy(response.body().byteStream(), out);
                    }
                    synchronized (BoxFiles.class) {
                        result.put("file", box.install(args.getString("download"), stage, args.opt("expected")));
                    }
                } else if (response.isSuccessful() && method.equals("GET") && args.has("compare")) {
                    String local = args.getString("compare");
                    try (var data = box.open(local)) {
                        result.put("equal", equal(data, response.body().byteStream()));
                    }
                    box.verify(local, args.opt("expected"));
                } else if (response.isSuccessful()) {
                    result.put("data", base64(BoxFiles.bytes(response.body().byteStream(), 16 << 20)));
                }
                return result;
            }
        } finally {
            if (stage != null) Files.deleteIfExists(stage);
        }
    }
}
