package org.yhwh.updates;

import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class SuiteUpdateRestore extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())
                && SuiteUpdateJob.enabled(c)
                && c.getSystemService(JobScheduler.class).getPendingJob(SuiteUpdateJob.ID)
                        == null) {
            SuiteUpdateJob.configure(c, true);
        }
    }
}
