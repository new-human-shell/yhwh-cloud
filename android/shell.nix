{ pkgs ? import <nixpkgs> { config = { allowUnfree = true; android_sdk.accept_license = true; }; } }:
let
  android = (pkgs.androidenv.composeAndroidPackages {
    platformVersions = [ "36" ];
    buildToolsVersions = [ "36.0.0" ];
    toolsVersion = null;
    cmakeVersions = [];
    includeNDK = false;
    includeEmulator = false;
    includeSystemImages = false;
  }).androidsdk;
in pkgs.mkShell {
  packages = [ pkgs.jdk17 pkgs.gnumake pkgs.openssl android ];
  JAVA_HOME = pkgs.jdk17.home;
  ANDROID_HOME = "${android}/libexec/android-sdk";
  ANDROID_SDK_ROOT = "${android}/libexec/android-sdk";
  GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${android}/libexec/android-sdk/build-tools/36.0.0/aapt2";
}
