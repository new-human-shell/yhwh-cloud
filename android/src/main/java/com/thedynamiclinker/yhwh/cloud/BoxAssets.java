package com.thedynamiclinker.yhwh.cloud;

import android.content.Context;
import android.net.Uri;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Give bundled scripts their own HTTPS origin. Never serve user files as app code. */
final class BoxAssets extends WebViewClient {
    static final String ORIGIN = "https://yhwh-box.invalid/";
    private final Context context;

    BoxAssets(Context context) { this.context = context; }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true;
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if (!uri.toString().startsWith(ORIGIN) || !"GET".equals(request.getMethod()) || path == null
                || path.contains("..") || path.contains("\\") || path.contains("//")) return blocked();
        try {
            Map<String,String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            if (path.startsWith("/media/") && !request.isForMainFrame()) return media(path, request, headers);
            String type;
            if (path.equals("/index.html") || path.equals("/sync.html")) type = "text/html";
            else if (path.endsWith(".js") || path.endsWith(".mjs")) type = "text/javascript";
            else if (path.endsWith(".css")) type = "text/css";
            else if (path.endsWith(".ttf")) type = "font/ttf";
            else if (path.endsWith(".woff2")) type = "font/woff2";
            else type = mime(path);
            headers.put("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-src 'none'; "
                + "form-action 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                + "font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob: data:");
            return new WebResourceResponse(type, "UTF-8", 200, "OK", headers,
                context.getAssets().open(path.substring(1)));
        } catch (Exception ignored) { return blocked(); }
    }

    private static String mime(String path) throws IOException {
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        if (mime == null || !(mime.startsWith("image/") || mime.startsWith("audio/")
                || mime.startsWith("video/") || mime.startsWith("font/") || mime.equals("application/pdf")))
            throw new IOException("Unsupported media type");
        return mime;
    }

    private WebResourceResponse media(String path, WebResourceRequest request, Map<String,String> headers)
            throws Exception {
        String[] parts = path.split("/", 4);
        Path file = new BoxStore(context).get(parts[2]).files().file(parts[3]);
        String mime = mime(path);
        headers.put("Content-Security-Policy", "sandbox; default-src 'none'");
        headers.put("Accept-Ranges", "bytes");
        FileInputStream stream = new FileInputStream(file.toFile());
        try {
            long size = stream.getChannel().size();
            String range = request.getRequestHeaders().get("Range");
            if (range != null && range.matches("bytes=[0-9]+-[0-9]*")) {
                String[] bounds = range.substring(6).split("-", -1);
                long start = Long.parseLong(bounds[0]);
                long end = bounds[1].isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(bounds[1]));
                if (start > end) throw new IOException("Invalid range");
                stream.getChannel().position(start);
                headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
                headers.put("Content-Length", Long.toString(end - start + 1));
                InputStream body = new FilterInputStream(stream) {
                    long left = end - start + 1;
                    @Override public int read() throws IOException { return left-- > 0 ? in.read() : -1; }
                    @Override public int read(byte[] b, int off, int n) throws IOException {
                        if (left <= 0) return -1;
                        int read = in.read(b, off, (int)Math.min(n, left));
                        if (read > 0) left -= read;
                        return read;
                    }
                };
                return new WebResourceResponse(mime, null, 206, "Partial Content", headers, body);
            }
            headers.put("Content-Length", Long.toString(size));
            return new WebResourceResponse(mime, null, 200, "OK", headers, stream);
        } catch (Exception error) {
            stream.close();
            throw error;
        }
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
    }
}
