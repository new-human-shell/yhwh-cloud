package app.optagent;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Arrays;
import java.util.Iterator;
import org.json.JSONArray;
import org.json.JSONObject;

/** Persist the approved visual overlay separately from notebooks, server credentials and sync data. */
public final class SettingsAdapter {
    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("yhwh.agent.overlay",Context.MODE_PRIVATE);
    }

    public static String read(Context context) {
        JSONObject values;
        try { values=new JSONObject(store(context).getString("options","{}")); }
        catch (Exception malformed) { values=new JSONObject(); }
        // Runtime state is never part of a saved or user-editable overlay.
        try { return values.put("connected",ChatAssistant.connected(context)).toString(); }
        catch (org.json.JSONException e) { return "{\"connected\":false}"; }
    }

    private static boolean within(Object value,int min,int max) {
        if (!(value instanceof Number)) return false;
        double n=((Number)value).doubleValue();
        return n>=min && n<=max;
    }

    private static boolean allowed(String key,Object value) {
        switch(key) {
            // These are inert rendering instructions, interpreted only by the UI.
            case "ui": return value instanceof JSONArray && ((JSONArray)value).length()<=256;
            case "connected": return false;
            case "theme": return Arrays.asList("ocean","forest","plum","black").contains(value);
            case "accent": return value instanceof String && ((String)value).matches("#[0-9a-fA-F]{6}");
            case "editorSize": return within(value,12,32);
            case "articleWidth": return within(value,340,1280);
            case "showArt": case "showToolbar": case "spellcheck": return value instanceof Boolean;
            default: return false;
        }
    }

    public static boolean apply(Context context,String json) {
        if (json==null || json.length()>48000) return false;
        try {
            JSONObject values=new JSONObject(json);
            Iterator<String> keys=values.keys();
            while (keys.hasNext()) {
                String key=keys.next();
                if (!allowed(key,values.get(key))) return false;
            }
            String normalized=values.toString();
            if (normalized==null || normalized.length()>48000) return false;
            SharedPreferences prefs=store(context);
            return normalized.equals(prefs.getString("options","{}")) ||
                    prefs.edit().putString("options",normalized).commit();
        } catch (Exception e) { return false; }
    }
}
