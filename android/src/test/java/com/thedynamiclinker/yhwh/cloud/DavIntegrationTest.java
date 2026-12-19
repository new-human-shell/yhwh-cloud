package com.thedynamiclinker.yhwh.cloud;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.*;

import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The actual OkHttp adapter, real temporary files, no live account. */
public class DavIntegrationTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    private MockWebServer server;
    private BoxDav dav;
    private BoxFiles box;
    private String base;
    private volatile String overrideListing;
    private volatile byte[] bytes;
    private volatile String tag;
    private volatile boolean folderCreated;
    private static final String NAME = "Leaf/Field notes + β.md";
    private static final String DIR = "/dav/main/Leaf/";
    private static final String FILE = DIR + "Field%20notes%20+%20%CE%B2.md";

    @Before public void setUp() throws IOException {
        box = new BoxFiles(temp.newFolder("Horeb").toPath(), new Object());
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override public MockResponse dispatch(RecordedRequest request) {
                return serve(request);
            }
        });
        server.start(InetAddress.getByName("127.0.0.1"), 0);
        base = "http://127.0.0.1:" + server.getPort() + "/dav/";
        dav = new BoxDav(base + "main", "mo", "א");
    }

    @After public void stop() throws IOException {
        if (server != null) server.shutdown();
    }

    private static String entry(String href, String etag) {
        String props = etag == null ? "<d:resourcetype><d:collection/></d:resourcetype>"
            : "<d:resourcetype/><d:getetag>" + etag + "</d:getetag>";
        return "<d:response><d:href>" + href + "</d:href><d:propstat><d:prop>" + props
            + "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";
    }

    private MockResponse serve(RecordedRequest request) {
        String path = request.getPath();
        String method = request.getMethod();
        String auth = "Basic " + Base64.getEncoder().encodeToString("mo:א".getBytes(UTF_8));
        MockResponse response = new MockResponse();
        if (!auth.equals(request.getHeader("Authorization"))) return response.setResponseCode(401);
        if (method.equals("PROPFIND") && "1".equals(request.getHeader("Depth"))) {
            String child = switch (path) {
                case "/dav/" -> entry("/dav/main/", null);
                case "/dav/main/" -> folderCreated ? entry(DIR, null) : "";
                case DIR -> tag == null ? "" : entry(FILE, tag);
                default -> null;
            };
            if (child == null) return response.setResponseCode(404);
            return response.setResponseCode(207).setBody("<d:multistatus xmlns:d=\"DAV:\">"
                + entry(path, null) + (overrideListing != null ? overrideListing : child) + "</d:multistatus>");
        }
        if (method.equals("MKCOL") && path.equals(DIR)) {
            response.setResponseCode(folderCreated ? 405 : 201);
            folderCreated = true;
            return response;
        }
        if (!path.equals(FILE)) return response.setResponseCode(404);
        if (method.equals("HEAD")) return response.setResponseCode(tag == null ? 404 : 200);
        if (tag == null ? !"*".equals(request.getHeader("If-None-Match"))
                        : !tag.equals(request.getHeader("If-Match"))) return response.setResponseCode(412);
        if (method.equals("PUT")) {
            boolean fresh = tag == null;
            bytes = request.getBody().readByteArray();
            tag = fresh ? "\"one\"" : "\"two\"";
            return response.addHeader("ETag", tag).setResponseCode(fresh ? 201 : 204);
        }
        if (method.equals("GET")) return response.addHeader("ETag", tag).setBody(new Buffer().write(bytes));
        if (method.equals("DELETE")) {
            tag = null;
            bytes = null;
            return response.setResponseCode(204);
        }
        return response.setResponseCode(405);
    }

    @Test public void recursiveListingTransfersAndConditionalWrites() throws IOException {
        assertEquals(List.of("main"), new BoxDav(base, "mo", "א").folders());
        assertTrue(dav.list().isEmpty());
        String local = box.write(NAME, null, "hello");
        String one = dav.upload(box, NAME, local, null);
        assertTrue(folderCreated);
        assertEquals(Map.of(NAME, one), dav.list());
        assertArrayEquals("hello".getBytes(UTF_8), bytes);
        String latest = box.write(NAME, local, "טוב");
        String two = dav.upload(box, NAME, latest, one);
        assertNotEquals(one, two);
        assertThrows(IOException.class, () -> dav.upload(box, NAME, latest, one));
        assertThrows(IOException.class, () -> dav.upload(box, NAME, latest, null));
        assertThrows(IOException.class, () -> dav.delete(NAME, one));
        assertThrows(IOException.class, () -> dav.confirmAbsent(NAME));
        BoxFiles other = new BoxFiles(temp.newFolder("phone").toPath(), new Object());
        assertThrows(IOException.class, () -> dav.download(other, NAME, null, one));
        assertTrue(other.list().isEmpty());
        String downloaded = dav.download(other, NAME, null, two);
        assertEquals(Map.of(NAME, downloaded), other.list());
        assertEquals("טוב", BoxFiles.text(other.file(NAME)));
        dav.delete(NAME, two);
        assertTrue(dav.list().isEmpty());
        dav.confirmAbsent(NAME);
        BoxDav denied = new BoxDav(base + "main", "mo", "incorrect");
        assertThrows(IOException.class, () -> denied.confirmAbsent(NAME));
    }

    @Test public void noPartialOrAmbiguousListing() {
        for (String bad : List.of(entry("/dav/elsewhere/", null), entry("/dav/main/a.md", "W/\"v1\""),
            entry("/dav/main/a%2Fb", "\"v1\""), entry(DIR, null) + entry(DIR, null),
            "<d:response><d:href>/dav/main/a</d:href><d:status>HTTP/1.1 403 Forbidden</d:status></d:response>")) {
            overrideListing = bad;
            assertThrows(bad, IOException.class, dav::list);
        }
    }

    @Test public void attachmentSurvivesSeveralTransferBuffers() throws IOException {
        byte[] data = new byte[256 * 1024 + 7];
        new java.util.Random(42).nextBytes(data);
        String revision = box.receive(NAME, null, new ByteArrayInputStream(data), data.length);
        String remote = dav.upload(box, NAME, revision, null);
        assertArrayEquals(data, bytes);
        BoxFiles phone = new BoxFiles(temp.newFolder("second").toPath(), new Object());
        assertEquals(revision, dav.download(phone, NAME, null, remote));
        assertArrayEquals(data, java.nio.file.Files.readAllBytes(phone.file(NAME)));
    }
}
