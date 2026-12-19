package com.thedynamiclinker.yhwh.cloud;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class ServerAddressTest {
    @Test public void newAndReturningServers() {
        assertEquals("https://yhwhs.cloud/", ServerAddress.initial(null, null, false));
        assertEquals("https://asciitomouth.com/", ServerAddress.initial(null, null, true));
        assertEquals("https://asciitomouth.com/",
            ServerAddress.initial(null, "https://asciitomouth.com/old/note", false));
        assertEquals("https://custom.example.org/room/",
            ServerAddress.initial("https://custom.example.org/room/", null, true));
    }

    @Test public void domainUsesHttps() {
        assertEquals("https://yhwhs.cloud/", ServerAddress.parse(" yhwhs.cloud "));
        assertEquals("https://asciitomouth.com/", ServerAddress.parse(" asciitomouth.com "));
        assertEquals("https://example.com/", ServerAddress.parse("HTTPS://EXAMPLE.COM:443/"));
        assertEquals("https://example.org:8443/my%20notes/", ServerAddress.parse("example.org:8443/my%20notes"));
    }

    @Test public void localNotebook() {
        assertEquals("http://127.0.0.1:4545/abc/", ServerAddress.parse("http://127.0.0.1:4545/abc/"));
        assertEquals("http://localhost:4545/abc/", ServerAddress.parse("localhost:4545/abc"));
    }

    @Test public void rejectUnsafeOrInvalid() {
        for (String invalid : new String[]{"", "http://example.org", "https://user:pass@example.org",
                "https://example.org/?key=example", "example.org/#note", "example.org:0",
                "example.org:70000", "https://", "a b", "file:///sdcard", "http://localhost.example.org"}) {
            assertNull(invalid, ServerAddress.parse(invalid));
        }
    }
}
