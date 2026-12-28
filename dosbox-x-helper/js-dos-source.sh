#!/bin/sh
# The complete source of the emulators inside Benchtop's window (js-dos's
# DOSBox and DOSBox-X, npm package "emulators"), for the release:
#
#   sh dosbox-x-helper/js-dos-source.sh benchtop-js-dos-source.tar.xz
#
# Benchtop takes the package as it is published, unchanged.
# (This script is Benchtop's, MIT.  The emulators are GPL-2.0.)
set -eu
TAG=v8.5.3
COMMIT=e6f4e5449a5b17ae3ea0fdccfd453c8d299e9ea5
out=$(pwd)/$1
work=$(mktemp -d)
src="$work/benchtop-js-dos-source"
git init -q "$src"
cd "$src"
git fetch -q --depth 1 https://github.com/js-dos/emulators "refs/tags/$TAG"
git checkout -q FETCH_HEAD
[ "$(git rev-parse HEAD)" = "$COMMIT" ] || { echo "$TAG is no longer commit $COMMIT." >&2; exit 1; }
# Its parts are named by addresses that want a key; the same are there without one.
# (gl4es is named too, but this version has no copy of it; sokol-tools-bin holds only programs.)
git submodule --quiet init native/dosbox native/dosbox-x native/sokol-lib
git config submodule.native/dosbox.url https://github.com/js-dos/dosbox.git
git config submodule.native/dosbox-x.url https://github.com/js-dos/dosbox-x.git
git submodule --quiet update --depth 1
cd "$work"
tar --exclude=.git -cf - benchtop-js-dos-source | xz -T0 -6 > "$out"
rm -rf "$work"
ls -l "$out"
