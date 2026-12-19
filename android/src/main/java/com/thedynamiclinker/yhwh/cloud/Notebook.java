package com.thedynamiclinker.yhwh.cloud;

import android.content.SharedPreferences;
import android.net.Uri;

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

    boolean hasSelection() {
        return preferences.contains("server") || preferences.contains("lastNotebook");
    }

    boolean select(String address) {
        String url = ServerAddress.parse(address);
        if (url == null) return false;
        SharedPreferences.Editor update = preferences.edit();
        if (!url.equals(server())) update.remove("lastNotebook");
        update.putString("server", url).apply();
        return true;
    }
}
