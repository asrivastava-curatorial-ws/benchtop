import { findAll, parseAxml, parseXml, toXmlText, type XmlElement } from '../../lib/axml';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.example.gallery" android:versionCode="12" android:versionName="1.4.0">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34" />
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.CAMERA" />
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
  <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
  <uses-feature android:name="android.hardware.camera" android:required="false" />
  <application android:label="Gallery Guide" android:allowBackup="true" android:usesCleartextTraffic="true">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
    <activity android:name=".ScanActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.VIEW" />
        <data android:scheme="gallery" />
      </intent-filter>
    </activity>
    <service android:name=".SyncService" android:exported="false" />
    <receiver android:name=".BootReceiver" android:exported="true">
      <intent-filter><action android:name="android.intent.action.BOOT_COMPLETED" /></intent-filter>
    </receiver>
    <provider android:name=".ExhibitProvider" android:authorities="org.example.gallery.exhibits" android:exported="true" />
  </application>
</manifest>`;

/** Runtime ("dangerous") permissions and a few signature-level ones worth flagging. */
const DANGEROUS: Record<string, string> = {
  ACCESS_FINE_LOCATION: 'precise location',
  ACCESS_COARSE_LOCATION: 'approximate location',
  ACCESS_BACKGROUND_LOCATION: 'location in the background',
  CAMERA: 'camera',
  RECORD_AUDIO: 'microphone',
  READ_CONTACTS: 'read contacts',
  WRITE_CONTACTS: 'change contacts',
  GET_ACCOUNTS: 'accounts on the device',
  READ_CALENDAR: 'read calendar',
  WRITE_CALENDAR: 'change calendar',
  READ_PHONE_STATE: 'phone status and identity',
  READ_PHONE_NUMBERS: 'phone numbers',
  CALL_PHONE: 'make calls',
  READ_CALL_LOG: 'read call log',
  WRITE_CALL_LOG: 'change call log',
  SEND_SMS: 'send SMS',
  RECEIVE_SMS: 'receive SMS',
  READ_SMS: 'read SMS',
  READ_EXTERNAL_STORAGE: 'read shared storage',
  WRITE_EXTERNAL_STORAGE: 'write shared storage',
  READ_MEDIA_IMAGES: 'photos',
  READ_MEDIA_VIDEO: 'videos',
  READ_MEDIA_AUDIO: 'audio files',
  BODY_SENSORS: 'body sensors',
  ACTIVITY_RECOGNITION: 'physical activity',
  BLUETOOTH_SCAN: 'find nearby Bluetooth devices',
  BLUETOOTH_CONNECT: 'connect to Bluetooth devices',
  NEARBY_WIFI_DEVICES: 'nearby Wi-Fi devices',
  POST_NOTIFICATIONS: 'show notifications',
  SYSTEM_ALERT_WINDOW: 'draw over other apps (special)',
  REQUEST_INSTALL_PACKAGES: 'install other apps (special)',
  MANAGE_EXTERNAL_STORAGE: 'all files (special)',
  BIND_ACCESSIBILITY_SERVICE: 'accessibility service (special)',
  QUERY_ALL_PACKAGES: 'see every installed app (restricted on Play)',
  READ_PRIVILEGED_PHONE_STATE: 'privileged phone state (system only)',
};

export function inspectManifest(manifest: XmlElement) {
  const a = (el: XmlElement, key: string): string | undefined => el.attrs[`android:${key}`] ?? el.attrs[key];
  const app = findAll(manifest, 'application')[0];
  const sdk = findAll(manifest, 'uses-sdk')[0];
  const target = Number(sdk ? a(sdk, 'targetSdkVersion') : '0') || 0;
  const permissions = [...findAll(manifest, 'uses-permission'), ...findAll(manifest, 'uses-permission-sdk-23')].map((p) => a(p, 'name') ?? '');
  const components = (['activity', 'activity-alias', 'service', 'receiver', 'provider'] as const).flatMap((kind) =>
    findAll(manifest, kind).map((el) => {
      const filters = el.children.filter((c) => c.name === 'intent-filter');
      const explicit = a(el, 'exported');
      const exported = explicit !== undefined ? explicit === 'true' : filters.length > 0 && target < 31;
      return {
        kind,
        name: a(el, 'name') ?? '?',
        exported,
        explicit: explicit !== undefined,
        filters: filters.flatMap((f) => f.children.filter((c) => c.name === 'action').map((c) => (a(c, 'name') ?? '').replace('android.intent.action.', ''))),
        permission: a(el, 'permission'),
        schemes: filters.flatMap((f) =>
          f.children
            .filter((c) => c.name === 'data')
            .map((c) => a(c, 'scheme'))
            .filter(Boolean),
        ) as string[],
      };
    }),
  );
  const warnings: string[] = [];
  if (app && a(app, 'debuggable') === 'true') warnings.push('android:debuggable="true": anyone with the device can attach a debugger.');
  if (app && a(app, 'allowBackup') !== 'false') warnings.push('Backups are allowed (android:allowBackup is not "false"); app data can be copied off the device with adb.');
  if (app && a(app, 'usesCleartextTraffic') === 'true') warnings.push('Cleartext HTTP is allowed (android:usesCleartextTraffic="true").');
  if (target && target < 33) warnings.push(`targetSdkVersion ${target} is old; Google Play requires recent targets for new apps and updates.`);
  for (const c of components) {
    if (c.exported && !c.permission && c.kind !== 'activity' && c.kind !== 'activity-alias') warnings.push(`${c.kind} ${c.name} is exported without a permission, so any app can reach it.`);
    if (c.filters.length && !c.explicit && target >= 31) warnings.push(`${c.kind} ${c.name} has an intent filter but no android:exported; Android 12+ refuses to install such an app.`);
  }
  return {
    packageName: manifest.attrs.package ?? '',
    version: `${a(manifest, 'versionName') ?? '?'} (${a(manifest, 'versionCode') ?? '?'})`,
    minSdk: sdk ? a(sdk, 'minSdkVersion') : undefined,
    target,
    permissions,
    components,
    warnings,
  };
}

export default defineTextTool({
  input: { label: 'APK file, or AndroidManifest.xml (text or binary)', binary: true, accept: '.apk,.aab,.xml', sample: SAMPLE },
  output: { label: 'Permissions and components' },
  options: [
    {
      key: 'view',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'report', label: 'Report' },
        { value: 'manifest', label: 'Decoded manifest' },
        { value: 'files', label: 'Files in the APK' },
      ],
      default: 'report',
    },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    let manifest: XmlElement;
    const extra: Field[] = [];
    let files: string[] = [];
    if (bytes && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const { unzipSync } = await import('fflate');
      const listing: { name: string; size: number }[] = [];
      const entries = unzipSync(bytes, {
        filter: (f) => {
          listing.push({ name: f.name, size: f.originalSize });
          return f.name === 'AndroidManifest.xml' || f.name === 'base/manifest/AndroidManifest.xml';
        },
      });
      files = listing.map((f) => `${String(f.size).padStart(10)}  ${f.name}`);
      const raw = entries['AndroidManifest.xml'] ?? entries['base/manifest/AndroidManifest.xml'];
      if (!raw) throw new ToolError('The archive has no AndroidManifest.xml.');
      if (raw[0] === 0x03 && raw[1] === 0x00) manifest = parseAxml(raw);
      else if (entries['base/manifest/AndroidManifest.xml']) throw new ToolError('App bundles (.aab) store the manifest as a protocol buffer; open the APK built from it instead.');
      else manifest = parseXml(new TextDecoder().decode(raw));
      const names = listing.map((f) => f.name);
      const v1 = names.filter((n) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/.test(n));
      const tail = bytes.subarray(Math.max(0, bytes.length - 2_000_000));
      const block = new TextDecoder('latin1').decode(tail).includes('APK Sig Block 42');
      extra.push({ label: 'Signatures', value: [v1.length ? `v1 (${v1.map((n) => n.split('/').pop()).join(', ')})` : '', block ? 'v2+ signing block' : ''].filter(Boolean).join(', ') || 'unsigned' });
      extra.push({ label: 'Native code', value: [...new Set(names.filter((n) => n.startsWith('lib/')).map((n) => n.split('/')[1]))].join(', ') || 'none' });
      extra.push({ label: 'DEX files', value: String(names.filter((n) => /^classes\d*\.dex$/.test(n)).length) });
    } else if (bytes && bytes[0] === 0x03 && bytes[1] === 0x00) manifest = parseAxml(bytes);
    else manifest = parseXml(bytes ? new TextDecoder().decode(bytes) : input);
    if (manifest.name !== 'manifest') throw new ToolError('This XML is not an Android manifest (the top element is not <manifest>).');
    const info = inspectManifest(manifest);
    const fields: Field[] = [
      { label: 'Package', value: info.packageName || '—' },
      { label: 'Version', value: info.version },
      { label: 'SDK', value: `min ${info.minSdk ?? '?'}, target ${info.target || '?'}` },
      { label: 'Permissions', value: String(info.permissions.length) },
      { label: 'Exported components', value: String(info.components.filter((c) => c.exported).length) },
      ...extra,
    ];
    if (o.view === 'manifest') return { output: toXmlText(manifest), language: 'xml', fields, warnings: info.warnings };
    if (o.view === 'files') return { output: files.length ? files.join('\n') : 'Open an .apk file to list its contents.', fields };
    const lines = [
      'Permissions:',
      ...info.permissions.map((p) => {
        const short = p.replace(/^android\.permission\./, '');
        const risky = DANGEROUS[short];
        return `  ${risky ? '⚠' : ' '} ${p}${risky ? `  — ${risky}` : ''}`;
      }),
    ];
    lines.push(
      '',
      'Components:',
      ...info.components.map(
        (c) =>
          `  ${c.exported ? 'exported ' : 'internal '} ${c.kind.padEnd(14)} ${c.name}${c.filters.length ? `  [${c.filters.join(', ')}]` : ''}${c.schemes.length ? `  scheme ${c.schemes.join(', ')}` : ''}${c.permission ? `  needs ${c.permission}` : ''}`,
      ),
    );
    const dangerous = info.permissions.filter((p) => DANGEROUS[p.replace(/^android\.permission\./, '')]).length;
    fields.splice(4, 0, { label: 'Sensitive permissions', value: String(dangerous) });
    return { output: lines.join('\n'), fields, warnings: info.warnings };
  },
});
