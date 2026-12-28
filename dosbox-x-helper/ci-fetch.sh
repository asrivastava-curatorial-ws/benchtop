#!/bin/sh
# DOSBox-X for the Windows and macOS installers: its project's own builds of
# the release that ci-build.sh builds for Linux, checked against the sums below.
#
#   sh dosbox-x-helper/ci-fetch.sh windows|macos vendor-dist/dosbox-x
#
# Left out are three large fonts for Chinese and Japanese DOS.  On a Mac the
# program is signed again (ad hoc) after that, or it would not start.
# (This script is Benchtop's, MIT.  DOSBox-X is GPL-2.0-or-later.)
set -eu
FROM=https://github.com/joncampbell123/dosbox-x/releases/download/dosbox-x-v2026.12.01
mkdir -p "$2"
out=$(cd "$2" && pwd)
work=$(mktemp -d)
fetch() {
  curl -fsSL --retry 3 -o "$work/$1" "$FROM/$1"
  if command -v sha256sum >/dev/null; then sum=$(sha256sum "$work/$1"); else sum=$(shasum -a 256 "$work/$1"); fi
  [ "${sum%% *}" = "$2" ] || { echo "$1 is not the file it was." >&2; exit 1; }
}
case $1 in
  windows)
    zip=dosbox-x-vsbuild-win64-2026.12.01-portable.zip
    fetch $zip 631ec7d088e60695bedf567b02d586fc0d8217b6b144588a3992064200141ab6
    # GitHub's Windows machines may have no unzip in this shell: Windows' own tar, or 7-Zip, does it there.
    (
      cd "$work"
      tar="${SYSTEMROOT:-C:/Windows}/System32/tar.exe"
      if command -v unzip >/dev/null; then
        unzip -q "$zip"
      elif [ -x "$tar" ]; then
        "$tar" -xf "$zip"
      else
        7z x -y "$zip" >/dev/null
      fi
    )
    from="$work/bin/x64/Release SDL2"
    rm -f "$from/SarasaGothicFixed.ttf" "$from"/wqy_*.bdf "$from/dosbox-x.conf"
    rm -rf "$from/scripts"
    cp -R "$from/." "$out/"
    test -f "$out/dosbox-x.exe"
    ;;
  macos)
    for one in arm64:e385123cfcba32b843a24c54012a961d6a1b98e9d42144c204f51bc956b9977b x86_64:77f83fb139675022ea5956c59aeacd2d7ba12c13030172436a74657afa7c5036; do
      arch=${one%%:*}
      zip=dosbox-x-macosx-$arch-2026.12.01.zip
      fetch $zip "${one#*:}"
      rm -rf "$work/dosbox-x-sdl2"
      unzip -q "$work/$zip" 'dosbox-x-sdl2/*' -d "$work"
      app="$out/dosbox-x-$arch.app"
      rm -rf "$app"
      cp -R "$work/dosbox-x-sdl2/dosbox-x.app" "$app"
      cp "$work/dosbox-x-sdl2/COPYING.txt" "$out/COPYING.txt"
      rm -f "$app/Contents/Resources/SarasaGothicFixed.ttf" "$app/Contents/Resources"/wqy_*.bdf
      chmod +x "$app/Contents/MacOS/dosbox-x"
      codesign --force --deep --sign - "$app"
    done
    ;;
  *)
    echo "windows or macos?" >&2
    exit 1
    ;;
esac
rm -rf "$work"
du -sh "$out"
