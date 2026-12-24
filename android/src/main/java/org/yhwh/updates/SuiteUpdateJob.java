package org.yhwh.updates;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SuiteUpdateJob extends JobService {
    static final int ID = 1813207;
    private AtomicBoolean running;

    static boolean enabled(Context c) {
        return SuiteInstaller.prefs(c).getBoolean("automatic", false);
    }

    static boolean configure(Context c, boolean enable) {
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        if (!enable) {
            SuiteInstaller.prefs(c).edit().putBoolean("automatic", false).commit();
            scheduler.cancel(ID);
            return true;
        }
        JobInfo.Builder builder =
                new JobInfo.Builder(ID, new ComponentName(c, SuiteUpdateJob.class))
                        .setPeriodic(TimeUnit.HOURS.toMillis(12))
                        .setPersisted(true);
        if (!SuiteInstaller.prefs(c).contains(SuiteCatalog.FOLDER))
            builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED);
        if (Build.VERSION.SDK_INT >= 26) builder.setRequiresBatteryNotLow(true);
        boolean scheduled = scheduler.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS;
        SuiteInstaller.prefs(c).edit().putBoolean("automatic", scheduled).commit();
        if (!scheduled)
            SuiteInstaller.message(c, "Android could not schedule automatic updates. Try again.");
        return scheduled;
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        if (!enabled(this)) return false;
        AtomicBoolean current = new AtomicBoolean(true);
        running = current;
        SuiteInstaller.run(
                this,
                SuiteInstaller.Action.DOWNLOAD,
                null,
                () -> current.get() && enabled(this),
                () -> {
                    if (current.getAndSet(false)) jobFinished(params, false);
                });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (running != null) running.set(false);
        return enabled(this);
    }
}
