SDK ?= $(if $(ANDROID_HOME),$(ANDROID_HOME),$(ANDROID_SDK_ROOT))
SIGNER := $(SDK)/build-tools/36.0.0/apksigner
KEYS ?= $(HOME)/.local/share/yhwh-cloud
APK := build/yhwh-cloud.apk
UNSIGNED := build/outputs/apk/release/yhwh-cloud-release-unsigned.apk
PUBLISHER ?= ../../../thedynamiclinker/the-third-mountain/bin/publish-apk
URL := https://thedynamiclinker.com/yhwh/android/yhwh-cloud.apk

.PHONY: build check db key release publish
build:
	./gradlew assembleDebug

check:
	./gradlew testReleaseUnitTest lintRelease

db:
	@cat README.md

# Generate once. Keep the same key for every upgrade.
key:
	@set -eu; umask 077; mkdir -p "$(KEYS)"; \
	test ! -e "$(KEYS)/release.p12" && test ! -e "$(KEYS)/password" || exit 1; \
	openssl rand -hex 32 > "$(KEYS)/password"; \
	keytool -genkeypair -keystore "$(KEYS)/release.p12" -storetype PKCS12 \
	    -storepass:file "$(KEYS)/password" -alias yhwh-cloud -keyalg RSA -keysize 3072 \
	    -validity 12000 -dname 'CN=YHWH Cloud, O=New Human Shell'

release:
	@test -s "$(KEYS)/release.p12" || { echo 'Supply KEYS or run make key for a new distribution.' >&2; exit 1; }
	./gradlew assembleRelease
	"$(SIGNER)" sign --ks "$(KEYS)/release.p12" --ks-pass "file:$(KEYS)/password" --out "$(APK)" "$(UNSIGNED)"
	"$(SIGNER)" verify --verbose "$(APK)"

publish: release
	"$(PUBLISHER)" --name yhwh-apk-cloud -- "$(APK)" "$(URL)"
	curl -fsS --retry 4 --retry-all-errors "$(URL)" | cmp "$(APK)" -

.PHONY: device-check
device-check:
	./gradlew assembleDebug assembleDebugAndroidTest
	adb install -r build/outputs/apk/debug/yhwh-cloud-debug.apk
	adb install -r build/outputs/apk/androidTest/debug/yhwh-cloud-debug-androidTest.apk
	adb shell am instrument -w com.thedynamiclinker.yhwh.cloud.test/com.thedynamiclinker.yhwh.cloud.BridgeTest | tee build/device-check.log
	grep -F 'WebDAV upload and download passed' build/device-check.log
