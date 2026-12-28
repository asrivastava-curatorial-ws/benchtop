# DOSBox-X in the installers

The tool DOSBox-X starts [DOSBox-X](https://dosbox-x.com) as a program of its
own: Benchtop writes a settings file and runs it, nothing more. All installers
carry it, release `dosbox-x-v2026.12.01`:

| Installer            | Where it comes from                                                         |
| -------------------- | --------------------------------------------------------------------------- |
| .deb, .rpm, AppImage | `ci-build.sh` builds it from its source, with SDL 2 and SDL_net linked in   |
| Windows              | `ci-fetch.sh windows`: its project's own 64-bit SDL 2 build                 |
| macOS                | `ci-fetch.sh macos`: its project's own SDL 2 builds, one for each processor |

They end up in `vendor-dist/dosbox-x`, which the installers take along. If one of
these steps fails, the installer is made without DOSBox-X, and the tool uses the
one installed on the computer (also the Flatpak), or says where to get it.
`BENCHTOP_DOSBOX_X` names another program to use.

DOSBox-X is GPL-2.0-or-later, and so are js-dos's emulators, which run DOS
programs in Benchtop's window. Every release offers their complete source beside
the installers: `benchtop-dosbox-x-source.tar.xz` (written by `ci-build.sh`; the
official builds for Windows and macOS are made from the same source) and
`benchtop-js-dos-source.tar.xz` (`js-dos-source.sh`).
