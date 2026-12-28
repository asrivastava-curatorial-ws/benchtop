#!/bin/sh
# Builds DOSBox-X for the Linux installers (.deb, .rpm, AppImage): fetches the
# release named below, builds it the way its own project does (build-sdl2, with
# its own copies of SDL 2 and SDL_net linked in), and copies the program with
# its translations and shaders to the output folder.  With a second argument it
# also writes the complete source the program was built from, for the release.
#
#   sh dosbox-x-helper/ci-build.sh vendor-dist/dosbox-x [benchtop-dosbox-x-source.tar.xz]
#
# On Debian and Ubuntu it needs: apt install git build-essential automake
#   autoconf nasm pkg-config xz-utils libncurses-dev libfreetype-dev libpng-dev
#   zlib1g-dev libx11-dev libxext-dev libxrandr-dev libxkbfile-dev
#   libasound2-dev libgl1-mesa-dev
# and no libsdl2-dev: with it, the program would need SDL 2 on the computer it
# is installed on.  Set DOSBOX_X_WORK to keep the checkout between runs.
# (This script is Benchtop's, MIT.  DOSBox-X is GPL-2.0-or-later.)
set -eu
REPO=https://github.com/joncampbell123/dosbox-x
TAG=dosbox-x-v2026.12.01
COMMIT=9a9f97e98453ffc8fa5f270ad6a30b57c6f0a4fc
if command -v sdl2-config >/dev/null; then
  echo "sdl2-config is installed: remove libsdl2-dev first, so that SDL 2 is linked in." >&2
  exit 1
fi
# Paths are relative to where the script is run; the build changes directory.
mkdir -p "$1"
out=$(cd "$1" && pwd)
archive=${2:-}
case $archive in
  '' | /*) ;;
  *) archive="$(pwd)/$archive" ;;
esac
work=${DOSBOX_X_WORK:-$(mktemp -d)}
src="$work/dosbox-x"
mkdir -p "$work"
if [ ! -d "$src/.git" ]; then
  git init -q "$src"
  git -C "$src" fetch -q --depth 1 "$REPO" "refs/tags/$TAG"
  git -C "$src" checkout -q FETCH_HEAD
fi
[ "$(git -C "$src" rev-parse HEAD)" = "$COMMIT" ] || { echo "$TAG is no longer commit $COMMIT." >&2; exit 1; }
if [ -n "$archive" ]; then
  # Before anything is built: the tree as it was published.
  git -C "$src" archive --format=tar --prefix=benchtop-dosbox-x-source/ HEAD | xz -T0 -6 > "$archive"
  echo "Wrote $archive"
fi
cd "$src"
if [ ! -x src/dosbox-x ]; then
  ./build-sdl2 --disable-avcodec --disable-libfluidsynth --disable-libslirp --disable-gamelink
fi
[ -x src/dosbox-x ] || { echo "The build made no src/dosbox-x." >&2; exit 1; }
mkdir -p "$out/languages" "$out/glshaders"
cp src/dosbox-x "$out/dosbox-x"
strip "$out/dosbox-x"
cp contrib/translations/*/*.lng "$out/languages/"
cp contrib/glshaders/*.glsl "$out/glshaders/"
cp COPYING "$out/COPYING.txt"
"$out/dosbox-x" -version </dev/null || true
ls -l "$out/dosbox-x"
