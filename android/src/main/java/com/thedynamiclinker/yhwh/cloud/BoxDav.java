package com.thedynamiclinker.yhwh.cloud;

import static java.nio.charset.StandardCharsets.UTF_8;

import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;
import javax.xml.parsers.ParserConfigurationException;
import javax.xml.parsers.SAXParserFactory;
import okhttp3.Credentials;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSink;
import okio.Okio;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.XMLReader;
import org.xml.sax.ext.DefaultHandler2;

/** Streaming DAV transport. The account password never follows an HTTP redirect. */
final class BoxDav {
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS).build();
    private static final MediaType BINARY = MediaType.get("application/octet-stream");
    private final java.util.Set<String> folders = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final HttpUrl base;
    private final String auth;

    BoxDav(String url, String username, String password) throws IOException {
        String checked = ServerAddress.parse(url);
        if (checked == null || username.isEmpty() || username.contains(":") || password.isEmpty()) {
            throw new IOException("Check the server address, username and password.");
        }
        base = HttpUrl.get(checked);
        auth = Credentials.basic(username, password, UTF_8);
    }

    private HttpUrl at(String name, boolean folder) throws IOException {
        if (name.isEmpty() && folder) return base;
        BoxFiles.validate(name);
        HttpUrl.Builder target = base.newBuilder().addPathSegments(name);
        if (folder) target.addPathSegment("");
        return target.build();
    }

    private Request.Builder request(HttpUrl url) {
        return new Request.Builder().url(url).header("Authorization", auth).header("Accept-Encoding", "identity");
    }

    private static Response send(Request.Builder request) throws IOException {
        return CLIENT.newCall(request.build()).execute();
    }

    private static void check(Response response, int... accepted) throws IOException {
        for (int code : accepted) if (response.code() == code) return;
        throw new IOException("WebDAV " + response.request().method() + " returned " + response.code()
            + (response.code() == 412 ? ". The server copy changed." : ""));
    }

    private static String etag(String value) throws IOException {
        if (value == null || !value.matches("\"[^\"\\r\\n]*\""))
            throw new IOException("A strong WebDAV ETag is required for safe sync.");
        return value;
    }

    private static final class Entry {
        String href = "", etag;
        boolean folder, ok;
    }

    private static final class Listing extends DefaultHandler2 {
        final List<Entry> entries = new ArrayList<>();
        private final StringBuilder value = new StringBuilder();
        private Entry entry;
        private boolean multi, folder;
        private String etag;
        private int status;

        @Override public void startDTD(String name, String pub, String system) throws SAXException {
            throw new SAXException("DTD not supported");
        }

        @Override public void startElement(String ns, String name, String q, Attributes attrs) {
            value.setLength(0);
            if (!"DAV:".equals(ns)) return;
            switch (name) {
                case "multistatus" -> multi = true;
                case "response" -> entry = new Entry();
                case "propstat" -> { folder = false; etag = null; status = 0; }
                case "collection" -> folder = true;
            }
        }

        @Override public void characters(char[] text, int start, int length) {
            value.append(text, start, length);
        }

        @Override public void endElement(String ns, String name, String q) throws SAXException {
            if (!"DAV:".equals(ns) || entry == null) return;
            String s = value.toString().trim();
            switch (name) {
                case "href" -> { if (entry.href.isEmpty()) entry.href = s; }
                case "getetag" -> etag = s;
                case "status" -> status = s.matches("HTTP/\\S+ 200( .*)?") ? 200
                        : s.matches("HTTP/\\S+ 404( .*)?") ? 404 : -1;
                case "propstat" -> {
                    if (status == 200) {
                        entry.ok = true;
                        entry.folder |= folder;
                        if (etag != null) entry.etag = etag;
                    } else if (status != 404) throw new SAXException("Incomplete response");
                }
                case "response" -> {
                    if (!entry.ok || entry.href.isEmpty()) throw new SAXException("Incomplete listing");
                    entries.add(entry);
                    entry = null;
                }
            }
        }

        static List<Entry> parse(InputStream xml) throws IOException {
            try {
                Listing listing = new Listing();
                SAXParserFactory factory = SAXParserFactory.newInstance();
                factory.setNamespaceAware(true);
                XMLReader reader = factory.newSAXParser().getXMLReader();
                reader.setProperty("http://xml.org/sax/properties/lexical-handler", listing);
                reader.setContentHandler(listing);
                reader.parse(new InputSource(xml));
                if (!listing.multi) throw new IOException("Expected a WebDAV multistatus response");
                return listing.entries;
            } catch (ParserConfigurationException | SAXException bad) {
                throw new IOException("Invalid or incomplete WebDAV listing", bad);
            }
        }
    }

    private Map<String, Entry> children(String dir) throws IOException {
        HttpUrl current = at(dir, true);
        Map<String, Entry> children = new TreeMap<>();
        RequestBody props = RequestBody.create(
            "<propfind xmlns=\"DAV:\"><prop><resourcetype/><getetag/></prop></propfind>",
            MediaType.get("application/xml; charset=utf-8"));
        try (Response response = send(request(current).header("Depth", "1").method("PROPFIND", props))) {
            check(response, 207);
            boolean found = false;
            List<String> parent = current.pathSegments().subList(0, current.pathSize() - 1);
            for (Entry entry : Listing.parse(response.body().byteStream())) {
                HttpUrl link = current.resolve(entry.href);
                if (link == null || !link.scheme().equals(current.scheme()) || !link.host().equals(current.host())
                        || link.port() != current.port() || !link.username().isEmpty() || !link.password().isEmpty()
                        || link.query() != null || link.fragment() != null)
                    throw new IOException("Unexpected URL in directory listing");
                List<String> parts = new ArrayList<>(link.pathSegments());
                if (parts.get(parts.size()-1).isEmpty()) parts.remove(parts.size()-1);
                if (parts.equals(parent) && entry.folder) {
                    found = true;
                    continue;
                }
                if (parts.size() != parent.size() + 1 || !parts.subList(0, parent.size()).equals(parent))
                    throw new IOException("Unexpected path in directory listing");
                String name = parts.get(parent.size());
                if (name.startsWith(".")) continue;
                if (name.contains("/")) throw new IOException("Invalid WebDAV filename");
                BoxFiles.validate(name);
                if (children.put(name, entry) != null) throw new IOException("Duplicate WebDAV path");
            }
            if (!found) throw new IOException("Missing folder in listing");
        }
        return children;
    }

    List<String> folders() throws IOException {
        List<String> result = new ArrayList<>();
        for (Map.Entry<String, Entry> row : children("").entrySet()) {
            if (row.getValue().folder) result.add(row.getKey());
        }
        return result;
    }

    Map<String, String> list() throws IOException {
        folders.clear();
        Map<String, String> result = new TreeMap<>();
        ArrayDeque<String> queue = new ArrayDeque<>();
        queue.add("");
        while (!queue.isEmpty()) {
            String dir = queue.remove();
            folders.add(dir);
            for (Map.Entry<String, Entry> row : children(dir).entrySet()) {
                String name = dir.isEmpty() ? row.getKey() : dir + "/" + row.getKey();
                if (row.getValue().folder) queue.add(name);
                else result.put(name, etag(row.getValue().etag));
            }
        }
        return result;
    }

    private void mkdirs(String name) throws IOException {
        for (int i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i+1)) {
            String parent = name.substring(0, i);
            if (folders.contains(parent)) continue;
            HttpUrl target = at(parent, true);
            try (Response response = send(request(target).method("MKCOL", null))) {
                check(response, 201, 405);
                folders.add(parent);
            }
        }
    }

    String upload(BoxFiles box, String name, String local, String remote) throws IOException {
        Path file = box.file(name);
        if (remote == null) mkdirs(name);
        Request.Builder target = request(at(name, false));
        if (remote == null) target.header("If-None-Match", "*");
        else target.header("If-Match", etag(remote));
        try (FileInputStream in = new FileInputStream(file.toFile())) {
            BoxFiles.require(file, local);
            long size = in.getChannel().size();
            // Hold the original descriptor. The editor atomically replaces files
            // and may continue saving new drafts throughout a slow PUT.
            RequestBody bytes = new RequestBody() {
                @Override public MediaType contentType() { return BINARY; }
                @Override public long contentLength() { return size; }
                @Override public boolean isOneShot() { return true; }
                @Override public void writeTo(BufferedSink sink) throws IOException {
                    sink.writeAll(Okio.source(in));
                }
            };
            try (Response response = send(target.put(bytes))) {
                check(response, 200, 201, 204);
                return etag(response.header("ETag"));
            }
        }
    }

    String download(BoxFiles box, String name, String local, String remote) throws IOException {
        Request.Builder get = request(at(name, false)).header("If-Match", etag(remote));
        try (Response response = send(get)) {
            check(response, 200);
            if (!remote.equals(response.header("ETag"))) throw new IOException("The server copy changed");
            return box.receive(name, local, response.body().byteStream(), response.body().contentLength());
        }
    }

    void confirmAbsent(String name) throws IOException {
        try (Response response = send(request(at(name, false)).head())) {
            if (response.code() != 404) throw new IOException("Could not confirm remote deletion");
        }
    }

    void delete(String name, String remote) throws IOException {
        try (Response response = send(request(at(name, false)).header("If-Match", etag(remote)).delete())) {
            check(response, 200, 204);
        }
    }
}
