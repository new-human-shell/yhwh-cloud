# YHWH Cloud on iPhone and iPad

From the repository root on macOS, run `npm ci && make box-ui`, install XcodeGen, then run `xcodegen generate --spec ios/project.yml`. Open `ios/YHWHCloud.xcodeproj` and run the YHWHCloud scheme.

App changes on `master` build and publish the device archive. For local box, sync and iPhone simulator tests, run **Build and test YHWH Cloud for iOS** from Actions with `full_tests` selected. That run leaves the published package untouched.

The app opens the same offline editor as Android. Create a box inside YHWH Cloud or pick a folder in Files. The sync panel accepts an HTTPS WebDAV address. Passwords and ChatGPT credentials are stored in the device Keychain. Sync runs while the editor is open and during background refresh windows scheduled by iOS. App updates opens the family install page in Safari. The unsigned device archive requires Apple signing before installation.
