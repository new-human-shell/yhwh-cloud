package com.thedynamiclinker.yhwh.cloud;

import android.content.SharedPreferences;
import android.net.Uri;

import java.net.URI;
import java.net.URISyntaxException;

/** Resume inside the service worker's scope even when the server is unreachable. */
final class Notebook {
    static final String HOME = "https://asciitomouth.com/";
    private final SharedPreferences preferences;

    Notebook(SharedPreferences preferences) {
        this.preferences = preferences;
    }

    String server() {
        return preferences.getString("server", HOME);
    }

    String resume() {
        return preferences.getString("lastNotebook", server());
    }

    String origin() {
        return originOf(Uri.parse(server()));
    }

    private static String originOf(Uri uri) {
        return uri.getScheme() + "://" + uri.getEncodedAuthority();
    }

    boolean internal(Uri uri) {
        return originOf(uri).equals(origin());
    }

    void remember(String address) {
        Uri uri = Uri.parse(address);
        if (internal(uri) && uri.getQuery() == null && uri.getFragment() == null) {
            preferences.edit().putString("lastNotebook", address).apply();
        }
    }

    boolean select(String address) {
        try {
            URI uri = new URI(address.trim()).parseServerAuthority();
            String host = uri.getHost();
            if (host == null || uri.getUserInfo() != null || uri.getQuery() != null
                    || uri.getFragment() != null || uri.getPort() > 65535) return false;
            boolean local = "localhost".equals(host) || "127.0.0.1".equals(host);
            if (!("https".equals(uri.getScheme()) || (local && "http".equals(uri.getScheme())))) {
                return false;
            }
            String value = uri.normalize().toASCIIString();
            if (!value.endsWith("/")) value += "/";
            preferences.edit().putString("server", value).remove("lastNotebook").apply();
            return true;
        } catch (URISyntaxException error) {
            return false;
        }
    }
}
