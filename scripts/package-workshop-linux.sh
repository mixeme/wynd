#!/usr/bin/env bash
# Пакеты Linux-версии «Wynd Мастерская» (план 45): .deb и AppImage.
# Требует уже собранный dist/wynd-workshop и dpkg-deb; AppImage — appimagetool
# (в CI скачивается закреплённой версии).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(sed -n 's/^[[:space:]]*const WorkshopVersion = "\(.*\)"/\1/p' internal/workshop/version.go | head -1)"
if [ -z "$VERSION" ]; then
	echo "ERROR: не прочитал workshop.WorkshopVersion" >&2
	exit 1
fi
if [ ! -x dist/wynd-workshop ]; then
	echo "ERROR: нет dist/wynd-workshop — сначала scripts/build-workshop-linux.sh" >&2
	exit 1
fi

BUILD="cmd/wynd-workshop/build/linux"
STAGE="dist/linux-package"
rm -rf "$STAGE"
mkdir -p "$STAGE"

install_common() {
	local root="$1"
	install -Dm755 dist/wynd-workshop "$root/usr/bin/wynd-workshop"
	install -Dm644 "$BUILD/wynd-workshop.desktop" "$root/usr/share/applications/wynd-workshop.desktop"
	install -Dm644 "$BUILD/wynd-workshop.metainfo.xml" "$root/usr/share/metainfo/wynd-workshop.metainfo.xml"
	install -Dm644 "$BUILD/README-linux.txt" "$root/usr/share/doc/wynd-workshop/README-linux.txt"
	# Полный текст AGPL — рядом с README, под именем, которое ждёт Debian.
	install -Dm644 LICENSE "$root/usr/share/doc/wynd-workshop/copyright"
	for size in 48 64 128 256; do
		install -Dm644 "$BUILD/icons/hicolor/${size}x${size}/apps/wynd-workshop.png" \
			"$root/usr/share/icons/hicolor/${size}x${size}/apps/wynd-workshop.png"
	done
}

# .deb
DEB="$STAGE/wynd-workshop_${VERSION}_amd64"
install_common "$DEB"
mkdir -p "$DEB/DEBIAN"
cat > "$DEB/DEBIAN/control" <<EOF
Package: wynd-workshop
Version: $VERSION
Section: net
Priority: optional
Architecture: amd64
Maintainer: Wynd
Description: Wynd Мастерская — установка и обслуживание сервера Wynd
Depends: libgtk-3-0 | libgtk-3-0t64, libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libsoup-3.0-0, xdg-utils
Recommends: gnome-keyring, xdg-desktop-portal, pkexec
EOF
cat > "$DEB/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
	update-desktop-database -q /usr/share/applications || true
fi
exit 0
EOF
cp "$DEB/DEBIAN/postinst" "$DEB/DEBIAN/prerm"
chmod 755 "$DEB/DEBIAN/postinst" "$DEB/DEBIAN/prerm"
dpkg-deb --root-owner-group --build "$DEB" "dist/wynd-workshop_${VERSION}_amd64.deb"

# AppImage
APPDIR="$STAGE/Wynd-Workshop.AppDir"
install_common "$APPDIR"
install -Dm644 "$BUILD/wynd-workshop.desktop" "$APPDIR/wynd-workshop.desktop"
install -Dm644 "$BUILD/icons/hicolor/256x256/apps/wynd-workshop.png" "$APPDIR/wynd-workshop.png"
cat > "$APPDIR/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/bin/wynd-workshop" "$@"
EOF
chmod 755 "$APPDIR/AppRun"

APPIMAGETOOL="${APPIMAGETOOL:-appimagetool}"
if ! command -v "$APPIMAGETOOL" >/dev/null 2>&1; then
	echo "ERROR: appimagetool не найден (APPIMAGETOOL=... или в PATH)" >&2
	exit 1
fi
APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGETOOL" --no-appstream "$APPDIR" \
	"dist/Wynd-Workshop-${VERSION}-x86_64.AppImage"

(
	cd dist
	sha256sum "wynd-workshop_${VERSION}_amd64.deb" "Wynd-Workshop-${VERSION}-x86_64.AppImage" > SHA256SUMS
)

ls -lh "dist/wynd-workshop_${VERSION}_amd64.deb" "dist/Wynd-Workshop-${VERSION}-x86_64.AppImage" dist/SHA256SUMS
