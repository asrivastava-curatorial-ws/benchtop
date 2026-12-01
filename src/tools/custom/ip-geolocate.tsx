/** IP location from a database file you import (DB-IP Lite or MaxMind GeoLite2, .mmdb): offline lookups for lists of addresses. */
import { gunzipSync } from 'fflate';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { Mmdb } from '../../lib/mmdb';
import { copyText, openLink, pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

type Rec = Record<string, unknown>;
const name = (v: unknown): string => {
  const names = (v as { names?: Record<string, string> } | undefined)?.names;
  return names?.en ?? (names ? (Object.values(names)[0] ?? '') : '');
};

export function describe(data: unknown): Record<string, string> {
  const d = (data ?? {}) as Rec;
  const loc = (d.location ?? {}) as Rec;
  const subs = (d.subdivisions as unknown[] | undefined) ?? [];
  return {
    country: name(d.country) || name(d.registered_country),
    code: String((d.country as Rec | undefined)?.iso_code ?? (d.registered_country as Rec | undefined)?.iso_code ?? ''),
    region: subs.map(name).filter(Boolean).join(', '),
    city: name(d.city),
    lat: loc.latitude !== undefined ? String(loc.latitude) : '',
    lon: loc.longitude !== undefined ? String(loc.longitude) : '',
    zone: String(loc.time_zone ?? ''),
    asn: d.autonomous_system_number ? `AS${d.autonomous_system_number} ${String(d.autonomous_system_organization ?? '')}` : '',
  };
}

function IpGeolocate() {
  const [db, setDb] = useState<Mmdb | null>(null);
  const [status, setStatus] = useState('Loading…');
  const [text, setText] = useState('8.8.8.8\n1.1.1.1\n2001:4860:4860::8888');
  useEffect(() => {
    void loadDocument<Uint8Array>('ip-geo-db').then((bytes) => {
      if (!bytes) return setStatus('No database yet.');
      try {
        setDb(new Mmdb(bytes));
        setStatus('');
      } catch (e) {
        setStatus(e instanceof Error ? e.message : String(e));
      }
    });
  }, []);
  const rows = useMemo(() => {
    if (!db) return [];
    return text
      .split(/[\s,;]+/)
      .filter(Boolean)
      .slice(0, 5000)
      .map((ip): Record<string, string> => {
        const empty = { country: '', code: '', region: '', city: '', lat: '', lon: '', zone: '', asn: '' };
        try {
          const hit = db.lookup(ip);
          return { ip, ...empty, ...(hit ? describe(hit.data) : { country: 'not in the database' }), prefix: hit ? `/${hit.prefix}` : '' };
        } catch (e) {
          return { ip, ...empty, country: e instanceof Error ? e.message : String(e), prefix: '' };
        }
      });
  }, [db, text]);
  const load = async () => {
    const f = await pickFile('.mmdb,.gz');
    if (!f) return;
    setStatus(`Reading ${f.name}…`);
    try {
      let bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
      const parsed = new Mmdb(bytes);
      await saveDocument('ip-geo-db', bytes);
      setDb(parsed);
      setStatus('');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  };
  const meta = db?.metadata ?? {};
  const csv = () =>
    [
      'ip,country,code,region,city,latitude,longitude,time_zone,asn',
      ...rows.map((r) =>
        [r.ip, r.country, r.code, r.region, r.city, r.lat, r.lon, r.zone, r.asn].map((v) => (/[",]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? ''))).join(','),
      ),
    ].join('\n');
  return (
    <section class="ws-main" data-testid="ip-geolocate">
      <div class="ws-toolbar">
        <button type="button" class="button" onClick={() => void load()} data-testid="geo-import">
          {db ? 'Replace the database…' : 'Import a database (.mmdb or .mmdb.gz)…'}
        </button>
        <button type="button" class="button button-quiet" onClick={() => void openLink('https://db-ip.com/db/lite.php')}>
          Get DB-IP Lite (free, CC BY 4.0)
        </button>
        <span class="grow ws-muted">
          {db ? `${String(meta.database_type ?? 'database')} · built ${new Date(Number(meta.build_epoch ?? 0) * 1000).toISOString().slice(0, 10)} · IPv${String(meta.ip_version ?? '')}` : status}
        </span>
      </div>
      {status && db && <p class="tool-note is-warning">{status}</p>}
      <textarea class="mono" rows={5} value={text} aria-label="IP addresses, one per line" onInput={(e) => setText(e.currentTarget.value)} data-testid="geo-ips" />
      {db && (
        <>
          <div class="ws-toolbar">
            <span class="grow">{rows.length} addresses</span>
            <button type="button" class="button button-small button-quiet" onClick={() => void copyText(csv())}>
              Copy CSV
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('ip-locations.csv', csv(), 'text/csv')}>
              Save CSV
            </button>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table class="ws-table" data-testid="geo-table">
              <thead>
                <tr>
                  {['IP', 'Network', 'Country', 'Region', 'City', 'Lat, lon', 'Time zone', 'Network owner'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td class="mono">{r.ip}</td>
                    <td class="mono">{r.prefix}</td>
                    <td>
                      {r.country} {r.code ? `(${r.code})` : ''}
                    </td>
                    <td>{r.region}</td>
                    <td>{r.city}</td>
                    <td class="mono">{r.lat ? `${r.lat}, ${r.lon}` : ''}</td>
                    <td>{r.zone}</td>
                    <td>{r.asn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p class="ws-muted">
        Lookups happen on this computer against the file you imported; no address is sent anywhere. City-level results are approximate. With DB-IP Lite, credit “IP Geolocation by DB-IP” (db-ip.com)
        where you publish results.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(IpGeolocate);
