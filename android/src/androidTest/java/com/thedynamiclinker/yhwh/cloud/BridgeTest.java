package com.thedynamiclinker.yhwh.cloud;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;
import android.util.Base64;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.FutureTask;
import org.json.JSONObject;

/** Run on a disposable emulator. Uses a temporary box and a loopback HTTP fixture. */
public final class BridgeTest extends Instrumentation {
    private boolean testJob;

    @Override public void onCreate(Bundle options) {
        super.onCreate(options);
        testJob = "true".equals(options.getString("job"));
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            exercise();
            result.putString("stream", "Cold reopen, credential storage, WebDAV upload and download passed\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("stream", android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private static void verify(boolean success) {
        if (!success) throw new AssertionError();
    }

    private void exercise() throws Exception {
        var boxes = new Boxes(getTargetContext());
        boxes.request("boxes", new JSONObject());
        String id = boxes.create("Test " + System.nanoTime(), null).getString("id");
        String text = "A cloud on Horeb";
        String data = Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        var args = new JSONObject().put("box", id).put("path", "a b.md").put("data", data).put("expected", JSONObject.NULL);
        var stat = (JSONObject) boxes.request("write", args);
        try {
            boxes.request("write", args);
            throw new AssertionError("Overwrote an existing file");
        } catch (java.io.IOException expected) {}
        args.put("expected", stat);
        var reopened = new Boxes(getTargetContext());
        verify(reopened.request("read", args).equals(data));
        try (var socket = new ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))) {
            socket.setSoTimeout(20000);
            String url = "http://127.0.0.1:" + socket.getLocalPort() + "/dav/main/";
            boxes.request("connect", new JSONObject().put("box", id).put("url", url)
                .put("user", "tester").put("password", "example"));
            var account = (JSONObject) reopened.request("connection", args);
            verify(!account.has("password") && account.getString("url").equals(url));

            var server = new FutureTask<Void>(() -> {
                for (String verb : new String[]{"PUT", "GET"}) {
                    try (var client = socket.accept()) {
                        client.setSoTimeout(10000);
                        var in = new java.io.BufferedReader(new java.io.InputStreamReader(client.getInputStream()));
                        verify(in.readLine().equals(verb + " /dav/main/a%20b.md HTTP/1.1"));
                        boolean auth = false;
                        for (String line; !(line = in.readLine()).isEmpty();)
                            auth |= line.equals("Authorization: Basic dGVzdGVyOmV4YW1wbGU=");
                        verify(auth);
                        String content = "";
                        if (verb.equals("PUT")) {
                            for (int i = 0; i < text.length(); i++) verify(in.read() == text.charAt(i));
                        } else content = text;
                        String response = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: "
                            + content.length() + "\r\nETag: \"v1\"\r\n\r\n" + content;
                        client.getOutputStream().write(response.getBytes(StandardCharsets.UTF_8));
                    }
                }
                return null;
            });
            new Thread(server).start();
            args.remove("data");
            args.put("method", "PUT").put("upload", "a b.md");
            verify(((JSONObject) reopened.request("dav", args)).getInt("status") == 200);
            args.remove("upload");
            args.put("method", "GET").put("download", "remote.md").put("expected", JSONObject.NULL);
            var file = ((JSONObject) reopened.request("dav", args)).getJSONObject("file");
            server.get();
            args.put("path", "remote.md").put("expected", file);
            verify(reopened.request("read", args).equals(data));
            reopened.request("remove", args);
        }
        if (testJob) {
            boxes.request("connect", new JSONObject().put("box", id)
                .put("url", "http://127.0.0.1:4548/dav/main/").put("user", "demo").put("password", "testing"));
        } else {
            boxes.request("connect", args.put("url", ""));
        }
    }
}
