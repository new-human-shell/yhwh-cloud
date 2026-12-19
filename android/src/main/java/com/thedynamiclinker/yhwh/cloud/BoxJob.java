package com.thedynamiclinker.yhwh.cloud;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Use the editor's origin, IndexedDB and per-box Web Locks during a scheduled pass. */
public final class BoxJob extends JobService {
    private static final int JOB_ID = 2450;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Pass active;

    static void schedule(Context context, boolean connected) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (!connected) jobs.cancel(JOB_ID);
        else if (jobs.getPendingJob(JOB_ID) == null) {
            jobs.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, BoxJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true).build());
        }
    }

    @Override public boolean onStartJob(JobParameters parameters) {
        if (BoxActivity.visible > 0) return false;
        active = new Pass(parameters);
        main.post(active::start);
        return true;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        if (active != null) active.stop();
        return false;
    }

    @Override public void onDestroy() {
        if (active != null) active.stop();
        super.onDestroy();
    }

    private final class Pass {
        private final JobParameters parameters;
        private final ExecutorService worker = Executors.newSingleThreadExecutor();
        private WebView web;
        private Boxes boxes;
        private volatile boolean stopped;
        private final Runnable timeout = this::finish;

        Pass(JobParameters parameters) { this.parameters = parameters; }

        void start() {
            if (stopped) return;
            if (BoxActivity.visible > 0) { finish(); return; }
            boxes = new Boxes(getApplicationContext());
            web = new WebView(BoxJob.this);
            BoxActivity.configure(web);
            web.addJavascriptInterface(this, "AndroidCloud");
            web.loadUrl(BoxActivity.ORIGIN + "sync.html");
            main.postDelayed(timeout, 8 * 60 * 1000L);
        }

        @JavascriptInterface public void request(String json) {
            if (stopped) return;
            try {
                worker.execute(() -> {
                    if (stopped) return;
                    Object id = null;
                    try {
                        var call = new JSONObject(json);
                        id = call.get("id");
                        String method = call.getString("method");
                        switch (method) {
                            case "boxes": case "connection": case "list": case "read": case "dav": case "remove":
                                reply(id, boxes.request(method, call.getJSONObject("args")), null);
                                break;
                            default: throw new IllegalArgumentException("Unsupported sync request");
                        }
                    } catch (Exception error) { reply(id, null, error); }
                });
            } catch (java.util.concurrent.RejectedExecutionException ignored) {
                // Android stopped this job while the WebView was sending its last call.
            }
        }

        private void reply(Object id, Object result, Exception error) {
            String js = BoxActivity.response(id, result, error);
            main.post(() -> { if (!stopped) web.evaluateJavascript(js, null); });
        }

        @JavascriptInterface public void done() { main.post(this::finish); }

        private void finish() {
            if (stopped) return;
            stop();
            jobFinished(parameters, false);
        }

        void stop() {
            stopped = true;
            active = null;
            main.removeCallbacks(timeout);
            worker.shutdownNow();
            if (boxes != null) boxes.cancelTransfers();
            if (web != null) web.destroy();
        }
    }
}
