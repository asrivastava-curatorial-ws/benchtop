Benchtop's own PHP for Adminer is built into this folder, for one platform at a time, by
`pnpm vendor:php <target>` (scripts/vendor-php.mjs; targets: linux-x86_64, macos-aarch64,
macos-x86_64, windows-x64). The release workflow builds it for every installer; builds without it
fall back to the PHP installed on the computer. Nothing here is edited by hand.
