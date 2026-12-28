/** The list of shots: everything one needs on the day of filming, to change in place, to sort, and to take along. */
import { useState } from 'preact/hooks';
import { toCsv } from '../../lib/money';
import { ANGLES, MOVES, SHOT_SIZES, type Shot, SUPPORTS } from '../../lib/storyboard/model';
import { COLUMNS, type ShotRow, shotRows, tableOf } from '../../lib/storyboard/out';
import { minutes } from '../../lib/storyboard/time';
import { writeXlsx } from '../../lib/xlsx-write';
import { saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { safe } from './_as-export';
import { Thumb } from './_sb-parts';
import { STATES } from './_sb-side';
import type { Desk } from './_sb-state';
import { Pick } from './_studio';

const GROUPS: readonly (readonly [string, string])[] = [
  ['scene', 'Scene'],
  ['place', 'Place'],
  ['day', 'Day'],
  ['size', 'Size'],
  ['camera', 'Camera'],
  ['state', 'State'],
  ['none', 'As in the film'],
];
const groupOf = (r: ShotRow, by: string): string => {
  if (by === 'scene') return r.heading || 'Without a heading';
  if (by === 'place') return r.heading.replace(/^(?:INT|EXT|EST|I\/E)[^ ]*\s+/i, '').replace(/\s+[-–—]\s+[^-–—]*$/, '') || 'Without a place';
  if (by === 'day') return r.shot.day || 'Without a day';
  if (by === 'size') return SHOT_SIZES.find(([k]) => k === r.shot.size)?.[1] ?? 'Without a size';
  if (by === 'camera') return r.shot.camera || 'Without a camera';
  if (by === 'state') return STATES.find(([k]) => k === r.shot.state)?.[1] ?? '';
  return '';
};
export async function saveList(desk: Desk, as: 'xlsx' | 'csv'): Promise<void> {
  const rows = tableOf(desk.board);
  const name = `${safe(desk.board.name)} shot list.${as}`;
  const bytes =
    as === 'csv'
      ? new TextEncoder().encode(`\uFEFF${toCsv([[...COLUMNS], ...rows])}`)
      : writeXlsx([
          {
            name: 'Shots',
            freezeHeader: true,
            widths: [8, 26, 16, 12, 14, 8, 10, 8, 40, 36, 20, 20, 20, 14, 10, 9, 9, 9, 28],
            rows: [COLUMNS.map((c) => ({ value: c, bold: true })), ...rows.map((r) => r.map((v) => ({ value: v === '' ? null : v })))],
          },
        ]);
  const s = await saveFile(name, new Blob([bytes as BlobPart], { type: as === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), '');
  if (s.saved) notify(`Saved as ${s.location}.`);
}

export function ShotsView({ desk, onDraw }: { desk: Desk; onDraw: () => void }) {
  const [by, setBy] = useState('scene');
  const rows = shotRows(desk.board);
  const groups = new Map<string, ShotRow[]>();
  for (const r of rows) {
    const g = groupOf(r, by);
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  const set = (r: ShotRow, name: string, change: Partial<Shot>, key = '') => desk.setShot(name, change, key, new Set([r.id]));
  const field = (r: ShotRow, name: string, k: 'lens' | 'camera' | 'people' | 'props' | 'day' | 'notes', wide: number) => (
    <td>
      <input
        class="input"
        style={{ width: `${wide}px` }}
        aria-label={`${name}, shot ${r.label}`}
        value={r.shot[k]}
        onInput={(e) => set(r, name, { [k]: e.currentTarget.value }, k)}
        onBlur={() => desk.pause()}
      />
    </td>
  );
  const pick = (r: ShotRow, name: string, value: string, options: readonly (readonly [string, string])[], change: (v: string) => Partial<Shot>) => (
    <td>
      <select class="select" aria-label={`${name}, shot ${r.label}`} value={value} onChange={(e) => set(r, name, change(e.currentTarget.value))}>
        {(options.some(([v]) => v === value) ? options : [[value, value] as const, ...options]).map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </select>
    </td>
  );
  const same = (list: readonly string[]) => [['', '–'] as const, ...list.map((x) => [x, x] as const)];
  const done = rows.filter((r) => r.shot.state === 'done').length;
  const open = rows.filter((r) => r.shot.state === 'open');
  const left = open.reduce((n, r) => n + r.shot.minutes, 0);
  return (
    <div class="sb-shots">
      <div class="es-bar">
        <Pick label="Together by" value={by} options={GROUPS} onChange={setBy} />
        <span class="is-muted">
          {rows.length} {rows.length === 1 ? 'shot' : 'shots'}, {done} done
          {left > 0 && `, ${Math.floor(left / 60)} h ${left % 60} min of filming left`}
        </span>
        <span class="is-gap" />
        <button type="button" class="button button-small" onClick={() => attempt(() => saveList(desk, 'xlsx'))}>
          Save as Excel
        </button>
        <button type="button" class="button button-small" onClick={() => attempt(() => saveList(desk, 'csv'))}>
          Save as CSV
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
      <section class="sb-table" aria-label="Shots" tabIndex={0}>
        <table class="data-table">
          <thead>
            <tr>
              {['Shot', 'Picture', 'State', 'Size', 'Angle', 'Movement', 'Support', 'Lens', 'Camera', 'What happens', 'People', 'Props', 'Day', 'Minutes', 'Seconds', 'Notes'].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          {[...groups].map(([name, list]) => (
            <tbody key={name}>
              {name && (
                <tr class="sb-group">
                  <th colSpan={16} scope="rowgroup">
                    {name} <span class="is-muted">{minutes(list.reduce((n, r) => n + r.seconds, 0))}</span>
                  </th>
                </tr>
              )}
              {list.map((r) => (
                <tr key={r.id} class={r.shot.state === 'dropped' ? 'is-dropped' : ''}>
                  <th scope="row">{r.label}</th>
                  <td>
                    <button
                      type="button"
                      class="sb-shot-picture"
                      aria-label={`Draw shot ${r.label}`}
                      onClick={() => {
                        desk.show(r.shot.panels[0].id);
                        onDraw();
                      }}
                    >
                      <Thumb desk={desk} panel={r.shot.panels[0]} height={54} />
                    </button>
                  </td>
                  {pick(r, 'State', r.shot.state, STATES, (v) => ({ state: v as Shot['state'] }))}
                  {pick(r, 'Size', r.shot.size, [['', '–'], ...SHOT_SIZES.map(([k, n]) => [k, `${k}, ${n.toLowerCase()}`] as const)], (v) => ({ size: v }))}
                  {pick(r, 'Angle', r.shot.angle, same(ANGLES), (v) => ({ angle: v }))}
                  {pick(r, 'Movement', r.shot.move, same(MOVES), (v) => ({ move: v }))}
                  {pick(r, 'Support', r.shot.support, same(SUPPORTS), (v) => ({ support: v }))}
                  {field(r, 'Lens', 'lens', 64)}
                  {field(r, 'Camera', 'camera', 56)}
                  <td class="sb-what">{r.what || r.said}</td>
                  {field(r, 'People', 'people', 120)}
                  {field(r, 'Props', 'props', 120)}
                  {field(r, 'Day', 'day', 72)}
                  <td>
                    <input
                      class="input"
                      type="number"
                      min={0}
                      style={{ width: '64px' }}
                      aria-label={`Minutes, shot ${r.label}`}
                      value={r.shot.minutes || ''}
                      onInput={(e) => set(r, 'Minutes to film', { minutes: Math.max(0, Number(e.currentTarget.value) || 0) }, 'minutes')}
                    />
                  </td>
                  <td>{Math.round(r.seconds * 10) / 10}</td>
                  {field(r, 'Notes', 'notes', 160)}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </section>
    </div>
  );
}
