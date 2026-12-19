#!/bin/sh
# Install only the Linux package. Keep the program apart from the user's
# boxes, Chromium profile, passwords, XDG configuration and cache.
set -eu
image=${1:?Usage: desktop/install-linux.sh FILE.AppImage}
test -f "$image"
base="$HOME/.local/opt/yhwh-cloud"
bin="$HOME/.local/bin"
menu="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
name=yhwh-cloud-desktop
mkdir -p "$base" "$menu" "$bin"
for file in "$bin/$name" "$menu/$name.desktop"; do
    if test -L "$file" || { test -e "$file" && ! grep -qx '# Installed by YHWH Cloud' "$file"; }; then
        echo "Keeping existing launcher: $file" >&2
        exit 1
    fi
done
runner=''
if test -e /etc/NIXOS; then
    runner=$(command -v appimage-run || echo "$(nix-build '<nixpkgs>' -A appimage-run --no-out-link)/bin/appimage-run")
    test -x "$runner"
fi
install -m 755 "$image" "$base/YHWH-Cloud.AppImage.new"
mv -f "$base/YHWH-Cloud.AppImage.new" "$base/YHWH-Cloud.AppImage"
install -m 644 client/images/logo-dock.png "$base/logo.png"
# Use the Nix store path while present, with a fallback after collection.
printf '%s\n' "$runner" >"$base/runner"
cat >"$bin/$name" <<'SCRIPT'
#!/bin/sh
# Installed by YHWH Cloud
set -eu
base="$HOME/.local/opt/yhwh-cloud"
image="$base/YHWH-Cloud.AppImage"
if test -e /etc/NIXOS; then
    runner=$(cat "$base/runner")
    if ! test -x "$runner"; then
        runner=$(command -v appimage-run || echo "$(nix-build '<nixpkgs>' -A appimage-run --no-out-link)/bin/appimage-run")
    fi
    exec "$runner" "$image" "$@"
fi
exec "$image" "$@"
SCRIPT
chmod 755 "$bin/$name"
cat >"$menu/$name.desktop" <<ENTRY
[Desktop Entry]
# Installed by YHWH Cloud
Type=Application
Name=YHWH Cloud
Comment=Write Markdown offline and sync folders over WebDAV
Exec="$bin/$name"
Icon=$base/logo.png
Terminal=false
Categories=Utility;TextEditor;
Keywords=Markdown;Notes;WebDAV;Boxes;
ENTRY
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$menu/$name.desktop"; fi
printf 'Installed %s\n' "$menu/$name.desktop"
