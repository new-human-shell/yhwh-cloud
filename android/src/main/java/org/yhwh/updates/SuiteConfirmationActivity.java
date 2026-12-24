package org.yhwh.updates;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** Receives only the private immutable notification tap created from Android's install callback. */
public final class SuiteConfirmationActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String token = SuiteInstaller.approvalKey(this);
        if (!token.isEmpty()
                && ("org.yhwh.updates.APPROVE." + token).equals(getIntent().getAction())) {
            Intent confirm = getIntent().getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                try {
                    startActivity(confirm);
                } catch (RuntimeException e) {
                    SuiteInstaller.message(this, "Reopen app updates to finish installation.");
                }
            }
        }
        finish();
    }
}
