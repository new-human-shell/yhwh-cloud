# The phone and desktop share exactly the same local editor bundle.
.PHONY: desktop desktop-test appimage desktop-package
desktop/node_modules/.yhwh-installed: desktop/package-lock.json desktop/package.json
	cd desktop && npm ci
	touch $@

desktop: box-ui desktop/node_modules/.yhwh-installed
	node desktop/start.cjs $(ARGS)

desktop-test: desktop/node_modules/.yhwh-installed
	cd desktop && npm test

appimage: box-ui desktop/node_modules/.yhwh-installed
	cd desktop && npm run package -- --linux AppImage --publish never

# On macOS this makes a DMG, on Windows a portable .exe.
desktop-package: box-ui desktop/node_modules/.yhwh-installed
	cd desktop && npm run package -- --publish never

.PHONY: desktop-ui desktop-windows desktop-mac
desktop-ui: box-ui desktop/node_modules/.yhwh-installed
	node desktop/test/electron.cjs

desktop-windows: box-ui desktop/node_modules/.yhwh-installed
	cd desktop && npm run package -- --win portable --x64 --publish never

desktop-mac: box-ui desktop/node_modules/.yhwh-installed
	cd desktop && npm run package -- --mac zip --arm64 --x64 --publish never

.PHONY: install-desktop
install-desktop:
	@set -eu; image="dist/desktop/YHWH-Cloud-$$(node -p "require('./desktop/package.json').version")-x86_64.AppImage"; \
	test -f "$$image" || $(MAKE) appimage; \
	./desktop/install-linux.sh "$$image"
