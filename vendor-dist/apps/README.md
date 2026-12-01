The web applications Benchtop bundles (editors, studios, players) are built into this folder by
`pnpm vendor` (scripts/vendor-apps.mjs). Their sources are pinned in vendor/apps-lock.json and the
script itself; nothing here is edited by hand. The desktop app serves this folder as
benchtopapp://localhost/; the web build copies it to dist/apps/.
