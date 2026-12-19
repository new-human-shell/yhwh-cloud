# YHWH Cloud for Android

Open [Android downloads](https://thedynamiclinker.com/yhwh/android/mobile/) and choose YHWH Cloud. Requires Android 8 or later and a current Android System WebView. The first launch shows **Server address** with `asciitomouth.com` filled in. Tap **Continue**, or enter your own trusted domain or notebook address. The app opens your server’s sign-in screen, where you use the same credentials as on the web. Open your notebook while connected and wait for **Ready offline** in the bottom bar.

Reopening the app starts at the last notebook, including offline. WebView keeps a local copy through the editor’s service worker and IndexedDB. Changes sync back to the Markdown directory when the server is reachable again. Let sync finish before signing out, uninstalling or clearing app storage.

Tap the server name at the top to switch servers, or long-press the app icon and select **Choose server**. Tap **Account** to open your server’s profile and sign-in controls. Dismiss the keyboard to show the bar. Updates keep the current server, login cookies and offline data.

A bare domain uses HTTPS. Include the notebook path if you have one. To work with a desktop directory over USB, run these from the checkout on the computer after building the server and connecting your Android device with USB debugging enabled.

    adb reverse tcp:4545 tcp:4545
    ./yhwh-cloud --no-browser ~/YHWH

Paste the printed loopback URL, including the notebook path, in **Server address**. Reconnect the same way to sync after disconnecting. Only localhost and 127.0.0.1 accept plain HTTP.

Files you explicitly export go to a location you choose in the system picker. Android opens external web, email and telephone links in their associated apps.

## Build

Run from this directory with JDK 17, Android SDK platform 36, build tools 36.0.0 and ANDROID_HOME set to the SDK. On NixOS, enter `nix-shell` here first.

    make
    make check
    adb install -r build/outputs/apk/debug/yhwh-cloud-debug.apk

Use a disposable emulator to test. Check that a clean install opens the address picker, **Continue** opens the server’s sign-in page, the keyboard leaves the active line visible, Back returns to the last note and Android’s document picker handles attachments. Test a cold launch after removing the reverse port with `adb reverse --remove tcp:4545`. Edit a note and close and reopen the app while disconnected. Restore the port and confirm the text arrives on disk.

## Release

Use `make key` once for a new distribution only. Keep both files in `~/.local/share/yhwh-cloud` private and back them up together. Pass `KEYS=/path/to/keys` to use another signing directory. Updates require the original key and a higher versionCode in build.gradle.

    make release
    adb install -r build/yhwh-cloud.apk
    make publish

The last command publishes a separate APK Worker at /yhwh/android/yhwh-cloud.apk and compares its bytes with the local release. It needs a configured Wrangler account, curl and the [the-third-mountain publisher](https://github.com/thedynamiclinker/the-third-mountain/blob/master/bin/publish-apk). Pass `PUBLISHER=/path/to/bin/publish-apk` when building outside Root.
