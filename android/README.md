# YHWH Cloud for Android

Open the app in airplane mode. **Horeb** is an empty, private box ready for your first note. Every note is an ordinary file. No account is required.

Choose **Boxes → Open a folder as a box** to use an existing local folder, or create one in the Android folder picker. For example, choose `Documents/Horeb` to share a folder with YHWH Mobile. You can switch between several boxes. Each has independent settings and can connect to a different cloud.

The private box lives inside app storage. Uninstalling the app or clearing its data deletes that box. For files you want to keep independently of the app, use a shared folder. Android 11 and later ask for All files access only when opening a shared box. Direct filesystem access lets the editor safely replace a note and makes the same files available to other apps. The picker accepts device folders and mounted SD cards on Android 11+, excluding virtual document providers. If you decline permission, the private box still works.

## Sync

Open **Settings → Sync** and enter your HTTPS server, account and password. New connections default to `yhwhs.cloud`. Choose a folder from the server, such as `https://yhwhs.cloud/dav/main/`. The server must expose WebDAV at `/dav/` and supply strong entity tags. Use the same account as the website. HTTP is limited to localhost and 127.0.0.1 during development.

The corner icon shows the current sync state. Open it for details. Uploads and downloads run on workers, with the same reconciliation code used on desktop. Android can also run a network job in the background roughly every 15 minutes while a box is connected. Power management, network availability and force-stop can delay that job. Open the app to catch up immediately.

- A conflict preserves the local edit in a separate file. A confirmed remote deletion moves the local copy under `.trash/`. Review both sides if a large batch of deletions pauses.
- Hidden paths stay local. Each box stores tab-separated options in `.yhwh/settings`. CSS from `.obsidian/snippets/` loads alongside the bundled snippets.
- Android keeps its box list and encrypted connection secrets in `files/.config/yhwh-cloud/`, with keys held in Android Keystore. The sync baseline lives separately in `files/.local/state/yhwh-cloud/` so clearing the cache cannot erase it.
- Use **Sign in on the web** to inspect the server. The hosted WebView has its own login and offline data. It cannot access the local editor’s native bridge.

Upgrades preserve your saved server, last hosted notebook, WebView cookies and offline cache, including existing `asciitomouth.com` profiles. Changing the default for new connections does not move files or credentials between domains. Finish any outstanding browser edits before connecting a folder to that notebook. To return to the old server picker, hold the app icon and choose **Choose server**.

## Build and test

Use Node 24, JDK 17+, Android SDK platform 36 and build tools 36.0.0. Set ANDROID_HOME to the SDK. From the repository root, run the following.

    npm ci
    make -C android
    make -C android check
    adb install -r android/build/outputs/apk/debug/yhwh-cloud-debug.apk

The Makefile builds the shared editor bundle first. Set GRADLE=gradle to use a local Gradle 8.14.3. The debug package is **YHWH Cloud Preview**, installable alongside the signed release. Use Android 8 or newer with a current Android System WebView.

For a device smoke test, create a note offline, close the app, reopen and verify its text. Import a photo, rename a note and check that edits in another file manager appear on refresh. On a disposable cloud, connect two devices, edit the same note offline and reconnect. Check the conflict copy, server contents and recovery from trash. Test a real upgrade separately with the release key.

## Release

The [download page](https://thedynamiclinker.com/yhwh/android/mobile/) lists the distributed APK. Updates require the existing release key and a higher versionCode. For a **new distribution only**, `make key` generates a key in `~/.local/share/yhwh-cloud/`. Back up both files privately. Pass KEYS=/path/to/keys to use a different directory.

From this directory, run the following with the production key and publisher configured.

    make release
    adb install -r build/yhwh-cloud.apk
    make publish

Publish verifies the live package name, signer and version before replacing the APK Worker at `/yhwh/android/yhwh-cloud.apk`. It then compares the downloaded bytes against the local release. It needs a configured Wrangler account, curl and the [APK publisher](https://github.com/thedynamiclinker/the-third-mountain/blob/master/bin/publish-apk). Set PUBLISHER=/path/to/bin/publish-apk when building outside Root.
