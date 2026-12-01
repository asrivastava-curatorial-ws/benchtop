import { defineTextTool, type Field } from '../types';

const yamlList = (items: string[], indent: string): string => items.map((i) => `${indent}- ${i}`).join('\n');
/** A GitHub Actions expression such as ${{ matrix.os }}. */
const gh = (expr: string): string => `\${{ ${expr} }}`;

export default defineTextTool({
  input: false,
  output: { label: 'Build and release files' },
  options: [
    {
      key: 'framework',
      label: 'App built with',
      type: 'segmented',
      choices: [
        { value: 'tauri', label: 'Tauri 2' },
        { value: 'electron', label: 'Electron (electron-builder)' },
        { value: 'binary', label: 'A plain binary (nFPM)' },
      ],
      default: 'tauri',
    },
    { key: 'name', label: 'Product name', type: 'text', default: 'Gallery Guide' },
    { key: 'id', label: 'Identifier (reverse DNS)', type: 'text', default: 'org.example.galleryguide', mono: true },
    { key: 'version', label: 'Version', type: 'text', default: '1.0.0', mono: true },
    { key: 'publisher', label: 'Publisher', type: 'text', default: 'Example Museum' },
    { key: 'description', label: 'Short description', type: 'text', default: 'Offline guide for gallery visitors' },
    { key: 'binary', label: 'Executable name', type: 'text', default: 'gallery-guide', mono: true },
    { key: 'licence', label: 'Licence (SPDX)', type: 'text', default: 'GPL-3.0-or-later', mono: true },
    { key: 'homepage', label: 'Homepage', type: 'text', default: 'https://github.com/example/gallery-guide', mono: true },
    {
      key: 'linux',
      label: 'Linux packages',
      type: 'select',
      choices: [
        { value: 'deb,rpm,appimage', label: '.deb, .rpm and AppImage' },
        { value: 'deb,rpm', label: '.deb and .rpm' },
        { value: 'deb', label: '.deb only' },
        { value: 'appimage', label: 'AppImage only' },
        { value: 'none', label: 'No Linux build' },
      ],
      default: 'deb,rpm,appimage',
    },
    {
      key: 'windows',
      label: 'Windows installer',
      type: 'segmented',
      choices: [
        { value: 'nsis', label: 'NSIS .exe' },
        { value: 'msi', label: 'MSI' },
        { value: 'none', label: 'None' },
      ],
      default: 'nsis',
    },
    {
      key: 'mac',
      label: 'macOS',
      type: 'segmented',
      choices: [
        { value: 'dmg', label: '.dmg' },
        { value: 'none', label: 'None' },
      ],
      default: 'dmg',
    },
    { key: 'flatpak', label: 'Also write a Flatpak manifest', type: 'toggle', default: true },
    { key: 'ci', label: 'Also write a GitHub Actions release workflow', type: 'toggle', default: true },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const files: [string, string][] = [];
    const warnings: string[] = [];
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/i.test(o.id)) warnings.push('The identifier should be reverse DNS with at least three parts, such as org.example.app (Flatpak and macOS need it).');
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(o.version)) warnings.push('Use a semantic version such as 1.2.3; MSI and some stores reject other forms.');
    if (o.windows === 'msi' && /-/.test(o.version)) warnings.push('MSI versions cannot have a pre-release suffix such as -beta.');
    const linux = o.linux === 'none' ? [] : o.linux.split(',');
    const bin = o.binary.trim() || 'app';
    if (o.framework === 'tauri') {
      const targets = [...linux, ...(o.windows !== 'none' ? [o.windows] : []), ...(o.mac !== 'none' ? ['app', 'dmg'] : [])];
      files.push([
        'src-tauri/tauri.conf.json (bundle section)',
        JSON.stringify(
          {
            productName: o.name,
            version: o.version,
            identifier: o.id,
            bundle: {
              active: true,
              targets,
              publisher: o.publisher,
              homepage: o.homepage,
              license: o.licence,
              shortDescription: o.description,
              category: 'Education',
              icon: ['icons/32x32.png', 'icons/128x128.png', 'icons/128x128@2x.png', 'icons/icon.icns', 'icons/icon.ico'],
              linux: { deb: { depends: [] }, rpm: { release: '1' }, appimage: { bundleMediaFramework: false } },
              windows: { ...(o.windows === 'nsis' ? { nsis: { installMode: 'currentUser' } } : { wix: { language: 'en-US' } }), digestAlgorithm: 'sha256' },
              macOS: { minimumSystemVersion: '10.15' },
            },
          },
          null,
          2,
        ),
      ]);
      files.push([
        'Build commands',
        [
          'npm run tauri icon path/to/icon-1024.png   # makes every icon size',
          'npm run tauri build                          # on each operating system',
          '# Outputs: src-tauri/target/release/bundle/',
        ].join('\n'),
      ]);
    } else if (o.framework === 'electron') {
      const lines = [
        `appId: ${o.id}`,
        `productName: ${o.name}`,
        'copyright: Copyright © ' + `${new Date().getFullYear()} ${o.publisher}`,
        'directories:',
        '  output: dist',
        '  buildResources: build',
        'files:',
        '  - "out/**/*"',
        '  - package.json',
      ];
      if (linux.length)
        lines.push(
          'linux:',
          '  target:',
          yamlList(
            linux.map((t) => (t === 'appimage' ? 'AppImage' : t)),
            '    ',
          ),
          '  category: Education',
          `  maintainer: ${o.publisher}`,
          `  synopsis: ${o.description}`,
        );
      if (o.windows !== 'none')
        lines.push('win:', '  target:', `    - ${o.windows}`, ...(o.windows === 'nsis' ? ['nsis:', '  oneClick: false', '  perMachine: false', '  allowToChangeInstallationDirectory: true'] : []));
      if (o.mac !== 'none') lines.push('mac:', '  target:', '    - dmg', '  category: public.app-category.education', '  hardenedRuntime: true');
      lines.push('publish: null   # offline builds; upload the files yourself');
      files.push(['electron-builder.yml', lines.join('\n')]);
      files.push(['Build commands', 'npx electron-builder --linux --win --mac   # each platform builds best on its own OS']);
    } else {
      const arch = 'amd64';
      files.push([
        'nfpm.yaml',
        [
          `name: ${bin}`,
          `arch: ${arch}`,
          'platform: linux',
          `version: ${o.version}`,
          'section: misc',
          'priority: optional',
          `maintainer: ${o.publisher}`,
          `description: ${o.description}`,
          `vendor: ${o.publisher}`,
          `homepage: ${o.homepage}`,
          `license: ${o.licence}`,
          'contents:',
          `  - src: ./build/${bin}`,
          `    dst: /usr/bin/${bin}`,
          '    file_info:',
          '      mode: 0755',
          `  - src: ./packaging/${o.id}.desktop`,
          `    dst: /usr/share/applications/${o.id}.desktop`,
          `  - src: ./packaging/icon-256.png`,
          `    dst: /usr/share/icons/hicolor/256x256/apps/${o.id}.png`,
        ].join('\n'),
      ]);
      files.push([
        'Build commands',
        linux
          .filter((t) => t !== 'appimage')
          .map((t) => `nfpm package --packager ${t} --target dist/`)
          .join('\n') || '# No nFPM package formats selected',
      ]);
    }
    files.push([
      `packaging/${o.id}.desktop`,
      ['[Desktop Entry]', 'Type=Application', `Name=${o.name}`, `Comment=${o.description}`, `Exec=${bin} %U`, `Icon=${o.id}`, 'Terminal=false', 'Categories=Education;'].join('\n'),
    ]);
    files.push([
      `packaging/${o.id}.metainfo.xml`,
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<component type="desktop-application">',
        `  <id>${o.id}</id>`,
        `  <name>${o.name}</name>`,
        `  <summary>${o.description}</summary>`,
        '  <metadata_license>CC0-1.0</metadata_license>',
        `  <project_license>${o.licence}</project_license>`,
        `  <developer id="${o.id.split('.').slice(0, 2).join('.')}"><name>${o.publisher}</name></developer>`,
        `  <url type="homepage">${o.homepage}</url>`,
        `  <launchable type="desktop-id">${o.id}.desktop</launchable>`,
        '  <releases>',
        `    <release version="${o.version}" date="${new Date().toISOString().slice(0, 10)}"/>`,
        '  </releases>',
        '  <content_rating type="oars-1.1"/>',
        '</component>',
      ].join('\n'),
    ]);
    if (o.flatpak) {
      files.push([
        `packaging/${o.id}.yml (Flatpak)`,
        [
          `id: ${o.id}`,
          'runtime: org.gnome.Platform',
          "runtime-version: '47'",
          'sdk: org.gnome.Sdk',
          `command: ${bin}`,
          'finish-args:',
          '  - --share=ipc',
          '  - --socket=wayland',
          '  - --socket=fallback-x11',
          '  - --device=dri',
          '  - --filesystem=xdg-documents',
          'modules:',
          `  - name: ${bin}`,
          '    buildsystem: simple',
          '    build-commands:',
          `      - install -Dm755 ${bin} /app/bin/${bin}`,
          `      - install -Dm644 ${o.id}.desktop /app/share/applications/${o.id}.desktop`,
          `      - install -Dm644 ${o.id}.metainfo.xml /app/share/metainfo/${o.id}.metainfo.xml`,
          `      - install -Dm644 icon-256.png /app/share/icons/hicolor/256x256/apps/${o.id}.png`,
          '    sources:',
          '      - type: dir',
          '        path: ../build',
        ].join('\n'),
      ]);
      files.push(['Flatpak commands', `flatpak-builder --user --install --force-clean build-dir packaging/${o.id}.yml\nflatpak build-bundle ~/.local/share/flatpak/repo ${bin}.flatpak ${o.id}`]);
    }
    if (o.ci) {
      const runners = [...(linux.length ? ['ubuntu-22.04'] : []), ...(o.windows !== 'none' ? ['windows-latest'] : []), ...(o.mac !== 'none' ? ['macos-latest'] : [])];
      const build = o.framework === 'tauri' ? 'npx tauri build' : o.framework === 'electron' ? 'npx electron-builder --publish never' : `make build && nfpm package --packager deb --target dist/`;
      const artifacts = o.framework === 'tauri' ? 'src-tauri/target/release/bundle/**/*' : 'dist/*';
      files.push([
        '.github/workflows/release.yml',
        [
          'name: Release',
          'on:',
          '  push:',
          "    tags: ['v*']",
          'permissions:',
          '  contents: write',
          'jobs:',
          '  build:',
          '    strategy:',
          '      fail-fast: false',
          '      matrix:',
          `        os: [${runners.join(', ')}]`,
          `    runs-on: ${gh('matrix.os')}`,
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: actions/setup-node@v4',
          '        with: { node-version: 22 }',
          ...(o.framework === 'tauri'
            ? [
                '      - uses: dtolnay/rust-toolchain@stable',
                "      - if: runner.os == 'Linux'",
                '        run: sudo apt-get update && sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf rpm',
              ]
            : []),
          '      - run: npm ci',
          `      - run: ${build}`,
          '      - uses: actions/upload-artifact@v4',
          '        with:',
          `          name: ${gh('matrix.os')}`,
          `          path: ${artifacts}`,
          '  release:',
          '    needs: build',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/download-artifact@v4',
          '      - run: gh release create "$GITHUB_REF_NAME" --draft --generate-notes $(find . -type f \\( -name "*.deb" -o -name "*.rpm" -o -name "*.AppImage" -o -name "*.exe" -o -name "*.msi" -o -name "*.dmg" \\))',
          '        env:',
          `          GH_TOKEN: ${gh('github.token')}`,
          `          GH_REPO: ${gh('github.repository')}`,
        ].join('\n'),
      ]);
    }
    if (o.windows !== 'none') warnings.push('Unsigned Windows installers trigger SmartScreen warnings; sign them with a code-signing certificate.');
    if (o.mac !== 'none') warnings.push('macOS apps must be signed and notarised to open without warnings, which needs an Apple Developer account.');
    const fields: Field[] = [
      { label: 'Files', value: String(files.filter(([name]) => !/commands$/i.test(name)).length) },
      { label: 'Targets', value: [...linux, o.windows !== 'none' ? o.windows : '', o.mac !== 'none' ? 'dmg' : ''].filter(Boolean).join(', ') || 'none' },
    ];
    return { output: files.map(([name, body]) => `==> ${name} <==\n${body}`).join('\n\n'), fields, warnings };
  },
});
