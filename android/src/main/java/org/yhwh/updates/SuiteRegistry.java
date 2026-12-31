package org.yhwh.updates;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import org.yhwh.updates.SuiteCatalog.App;

/** A download feed may advertise a new package, but cannot give it a trusted signer. */
final class SuiteRegistry {
    private static final String REGISTRY =
            "https://raw.githubusercontent.com/thedynamiclinker/thedynamiclinker.com/master/"
                    + ".github/android-suite/baseline.json";
    private static final String CACHE = "additionalAppPins";
    final Map<String, App> known = new LinkedHashMap<>();
    private final Set<String> files = new HashSet<>();
    private final JSONObject pins = new JSONObject();

    SuiteRegistry(String cached) throws JSONException, IOException {
        for (App app : SuiteCatalog.APPS) {
            known.put(app.pkg, app);
            files.add(app.filename);
        }
        load(new JSONObject(cached));
    }

    static SuiteRegistry restore(SharedPreferences prefs) throws JSONException, IOException {
        return new SuiteRegistry(prefs.getString(CACHE, "{}"));
    }

    private void load(JSONObject registry) throws JSONException, IOException {
        for (Iterator<String> keys = registry.keys(); keys.hasNext(); ) {
            JSONObject entry = registry.getJSONObject(keys.next());
            String pkg = entry.getString("package");
            String file = entry.getString("file");
            String signer = entry.getString("signer");
            App existing = known.get(pkg);
            if (existing != null) {
                if (!file.equals(existing.filename) || !signer.equals(existing.certificate))
                    throw new IOException("App identity changed for " + existing.label + ".");
                continue;
            }
            if (!pkg.matches("[A-Za-z][A-Za-z0-9_]*(?:[.][A-Za-z][A-Za-z0-9_]*)+")
                    || !file.matches("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}[.]apk")
                    || !signer.matches("[0-9a-f]{64}")
                    || !files.add(file) || file.equals("download.apk") || file.equals("local-candidate.apk"))
                throw new IOException("Invalid app registration.");
            String label = entry.optString("label", file.substring(0, file.length() - 4)).trim();
            if (label.isEmpty() || label.length() > 80 || label.matches("(?s).*[\\p{Cc}\\p{Cf}].*"))
                throw new IOException("Invalid app name.");
            known.put(pkg, new App(pkg, label, file, signer));
            pins.put(pkg, entry);
        }
    }

    String snapshot() {
        return pins.toString();
    }

    boolean missing(JSONArray extras) throws JSONException {
        for (int i = 0; i < extras.length(); i++)
            if (!known.containsKey(extras.getJSONObject(i).getString("packageName"))) return true;
        return false;
    }

    // Fetch only on first encounter. Keep both built-in and previously learned pins immutable.
    SuiteRegistry extend(String source) throws JSONException, IOException {
        SuiteRegistry next = new SuiteRegistry(snapshot());
        next.load(new JSONObject(source));
        return next;
    }

    SuiteRegistry discover(SharedPreferences prefs, JSONArray extras, boolean offline)
            throws JSONException {
        if (!offline && missing(extras)) {
            try {
                SuiteRegistry next = extend(SuiteCatalog.readJson(REGISTRY));
                prefs.edit().putString(CACHE, next.snapshot()).apply();
                return next;
            } catch (IOException | JSONException unavailable) {
                // A stale registry or a network failure must not strand existing updates.
                // The report flags unseen packages and we retry on the next check.
            }
        }
        return this;
    }
}
