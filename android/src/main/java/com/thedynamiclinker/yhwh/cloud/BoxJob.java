package com.thedynamiclinker.yhwh.cloud;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

/** Reuse the exact same bundled reconciliation engine when Android grants idle execution. */
public final class BoxJob extends JobService {
    private static final int JOB_ID = 2450;
    private static BoxJob active;
    private BoxBridge bridge;
    private JobParameters params;
    private final Handler timer = new Handler(Looper.getMainLooper());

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

    static void yieldToEditor() {
        if (active != null) active.finish();
    }

    @Override public boolean onStartJob(JobParameters parameters) {
        if (LocalActivity.visible) return false;
        params = parameters;
        active = this;
        bridge = new BoxBridge(new WebView(this), null, this::finish);
        timer.postDelayed(this::finish, 8 * 60 * 1000L);
        return true;
    }

    private void finish() {
        if (bridge == null) return;
        stop();
        jobFinished(params, false);
    }

    private void stop() {
        timer.removeCallbacksAndMessages(null);
        if (bridge != null) bridge.close();
        bridge = null;
        active = null;
    }

    @Override public boolean onStopJob(JobParameters parameters) {
        stop();
        return false;
    }
}
