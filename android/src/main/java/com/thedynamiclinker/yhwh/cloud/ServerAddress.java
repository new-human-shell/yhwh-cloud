package com.thedynamiclinker.yhwh.cloud;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class ServerAddress {
    static final String DEFAULT = "https://yhwhs.cloud/";
    static final String LEGACY = "https://asciitomouth.com/";

    private ServerAddress() {}

    static String initial(String saved, String lastNotebook, boolean legacyCookies) {
        if (saved != null) return saved;
        String prior = lastNotebook == null ? null : parse(lastNotebook);
        if (prior != null) return URI.create(prior).resolve("/").toString();
        // 1.0 could persist only a session cookie on the original host.
        return legacyCookies ? LEGACY : DEFAULT;
    }

    /** Bare domains use TLS. Only the Android loopback development URLs can use HTTP. */
    static String parse(String input) {
        String value = input.trim();
        boolean bare = !value.contains("://");
        try {
            URI uri = new URI(bare ? "https://" + value : value).parseServerAuthority();
            String host = uri.getHost();
            int port = uri.getPort();
            if (host == null || uri.getUserInfo() != null || uri.getQuery() != null
                    || uri.getFragment() != null || port > 65535 || port == 0
                    || uri.getAuthority().endsWith(":")) return null;
            host = host.toLowerCase(Locale.ROOT);
            boolean local = "localhost".equals(host) || "127.0.0.1".equals(host);
            String scheme = bare && local ? "http" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!("https".equals(scheme) || (local && "http".equals(scheme)))) return null;
            boolean standard = "https".equals(scheme) ? port == 443 : port == 80;
            String origin = scheme + "://" + host + (port < 0 || standard ? "" : ":" + port);
            String path = uri.normalize().getRawPath();
            return origin + path + (path.endsWith("/") ? "" : "/");
        } catch (URISyntaxException error) {
            return null;
        }
    }
}
