package org.yhwh.updates;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class SuiteInstallResult extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        SuiteInstaller.result(context, intent);
    }
}
