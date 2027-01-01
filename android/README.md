# YHWH Cloud for Android

[Android downloads](https://thedynamiclinker.com/yhwh/android/mobile/) · Android 8 or later with a current System WebView.

Open the app offline. Write in **Horeb**, the first private box, or use **Settings → Boxes → Browse** to work directly in a folder chosen in Android Files. For a folder you can also open in YHWH Mobile, choose a dedicated local subfolder under Documents. Android removes private boxes on uninstall or when you clear app data. A folder chosen in Android Files remains yours.

**Settings → Sync** connects the current box to a single WebDAV folder. Enter the full address such as `https://yhwhs.cloud/dav/main/`, username and password. Choose **Connect and sync** only when you want every visible file in that folder to sync both ways, including later deletions. Use a separate box for each cloud. Tap the tiny icon at bottom right for status. The app syncs during use and on reopening. For connected boxes, Android also schedules a network job about every 15 minutes when the editor is closed. Battery settings, Doze and network availability can delay it. Force-stopping the app suspends jobs until you reopen it. Conflicting edits produce a second file. Deletions received from the server move files into `.yhwh/trash/`.

Place local CSS in `.obsidian/snippets/` or `.yhwh/snippets/`. Files with the same name in `.yhwh/snippets/` override the Obsidian originals. Reopen the box to read changes. These hidden folders never upload to WebDAV.

**Box settings** edits the box’s `.yhwh/settings`. **Global settings** edits `.config/yhwh-cloud/settings` under the Android app’s private files directory. Device-specific credentials are encrypted using Android Keystore and stay outside the boxes. The sync history stays in local WebView storage. The file editor, network transfers and remote website use separate paths so a slow server cannot delay local typing or saving.

**Settings → Sync → Connected clouds** lists the connections across your boxes.
Choose **Remove** and confirm **Disconnect** to forget a sign-in while keeping
both copies and any pending local edits. The editor uses Inter by default and
shows horizontal rules as you edit. Turn spellcheck on in Editor settings.

## Update and install LD apps

1. Open **YHWH Cloud → Settings → Update All**. If your copy predates that button, open the [Android download page](https://ld0.org/yhwh/android/mobile/), tap **Set up updates**, and install Cloud over your existing copy.
2. **Update All** selects updates for installed apps, including Cloud. Uncheck any to skip them. Tap **Install** beside a missing app or use **Include new apps** for the current list. New app selections expire when you close this screen or the selected APK changes.
3. Tap **Update All**, **Install selected** or **Update & install**. If Android asks for source permission, review it, return to the list and tap again. Keep the screen open while Cloud downloads and verifies the selected files. Confirm the installation in Android.

**Check for updates automatically** checks the LD0 catalog about twice a day on unmetered connections. It never downloads APKs. A previously enabled automatic download preference now enables checks only. Local folders are checked when you open the updater or choose **Check again**.

**Open installed updater** on the download page takes you straight to the update list. Cloud includes itself when a newer release is available.

GitHub builds the download-channel package on Android and shared editor changes to `master`. The site publisher signs it with the existing certificate. The Android package ID still ends in `.preview` so it upgrades in place. The standalone build has a separate private data directory. Use one syncing client per local folder.

For editor, browser, Android unit and lint checks, run **Android preview** from Actions with `full_tests` selected. Manual runs leave the published APK untouched.

## Open the remote copy

Use **Settings → Sync → Web editor → Open** or long-press the app icon and select **Choose server**. The chooser defaults to `yhwhs.cloud`. Previous websites, cookies and cached notebooks survive an upgrade. Sign in through the server’s normal login page. This view uses its own WebView without access to the local box bridge. On upgrades, let pending changes in the old web editor sync before linking the corresponding local box.

For local development use `adb reverse tcp:4545 tcp:4545` and the server's loopback address. Only localhost and 127.0.0.1 accept plain HTTP.

## Build

Run `npm ci` in the repository root first. Gradle runs `make box-ui` to bundle the same local editor as desktop. Use Node 24, GNU Make, JDK 17, SDK platform 36 and build tools 36.0.0. Set ANDROID_HOME to the SDK or enter `nix-shell` in this directory on NixOS.

    make
    make check
    adb install -r build/outputs/apk/debug/yhwh-cloud-debug.apk

On a disposable emulator, run `make device-check` for a native round trip through a loopback server. It installs the debug APK, creates a test box, verifies local reopening, then uploads and downloads a file. To exercise the UI, write while offline, relaunch without a connection and verify the note. Connect to a test box, remove the reverse port, change the note and reopen. Restore the port and compare both copies on disk.

For a scheduled sync test, reverse TCP port 4548 to a disposable host running a WebDAV test account `demo` with password `testing` and folder `/dav/main/`. After `make device-check` run the following on that emulator. The first command creates a fresh test box with `a b.md` and connects it to the test server. The second requests an immediate scheduled pass. Check that the note arrives on disk and files from the server appear in the new test box.

    adb reverse tcp:4548 tcp:4548
    id=com.thedynamiclinker.yhwh.cloud
    adb shell am instrument -w -e job true $id.test/$id.BridgeTest
    adb shell cmd jobscheduler run -f $id 2450
    adb shell run-as $id ls -R files/Boxes
    adb reverse --remove tcp:4548

## Release

Push Android or shared editor changes to `master`. Once Android preview passes,
the site publisher signs the upgrade with the existing Cloudflare record and
verifies both mirrors. To retry, open [Update apps](https://github.com/thedynamiclinker/thedynamiclinker.com/actions/workflows/update-apps.yml) on a phone or laptop,
choose **Run workflow** on **master** and select **YHWH Cloud**. The optional
`make publish` shortcut queues the same hosted job with GitHub CLI. It uses the
completed build from GitHub and ignores local files.

For a separate standalone installation only, `make key` and `make release`
manage an independent signing identity. Keep its files together for updates
to that installation. The public download uses the hosted preview identity.

## Agent workshop

Tap **Connect agent** on Welcome or the settings list, or **▣** while editing a note. Describe the editor changes you want. Preview the returned definition and apply it. To undo a change, reopen the workshop and turn it off under **My snippets**. A snippet can add local tools, adjust editor appearance, and change Welcome shortcuts. Use **Export all** and **Import** to transfer these tools between YHWH Cloud devices. Exports include the data entered into tools.

An eligible ChatGPT account can design tools from a request. Review the proposal before applying it. The workshop runs separately from the notebook editor, the remote website, and WebDAV. It never reads the box or sync data. Only enter text in requests that you intend to share. Account limits and credits apply.
