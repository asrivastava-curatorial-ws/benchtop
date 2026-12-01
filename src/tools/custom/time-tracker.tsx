/** Time tracker: start and stop a timer per project or task, add entries by hand, and see hours by project and day, with CSV export. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

export interface Entry {
  readonly id: string;
  project: string;
  task: string;
  start: number;
  end: number | null;
}

const hms = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
/** The local calendar day of a time, as YYYY-MM-DD. */
const day = (t: number) => new Date(t).toLocaleDateString('en-CA');

export function totals(entries: Entry[], now: number): { byProject: Map<string, number>; byDay: Map<string, number> } {
  const byProject = new Map<string, number>();
  const byDay = new Map<string, number>();
  for (const e of entries) {
    const ms = (e.end ?? now) - e.start;
    byProject.set(e.project, (byProject.get(e.project) ?? 0) + ms);
    byDay.set(day(e.start), (byDay.get(day(e.start)) ?? 0) + ms);
  }
  return { byProject, byDay };
}

function TimeTracker() {
  const [entries, setEntries, ready] = useDocument<Entry[]>(
    'time-tracker',
    () => [],
    (v) => (Array.isArray(v) ? (v as Entry[]) : null),
  );
  const [project, setProject] = useState('Exhibit maintenance');
  const [task, setTask] = useState('');
  const [now, setNow] = useState(Date.now());
  const running = entries.find((e) => e.end === null);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running?.id]);
  const week = useMemo(() => entries.filter((e) => e.start > Date.now() - 7 * 86400000), [entries]);
  const sums = useMemo(() => totals(week, now), [week, now]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const projects = [...new Set(entries.map((e) => e.project))];
  const stop = () => setEntries(entries.map((e) => (e.end === null ? { ...e, end: Date.now() } : e)));
  const start = () => {
    const t = Date.now();
    setEntries([{ id: uid(), project: project.trim() || 'General', task: task.trim(), start: t, end: null }, ...entries.map((e) => (e.end === null ? { ...e, end: t } : e))]);
    setNow(t);
  };
  const csv = () =>
    [
      'project,task,start,end,hours',
      ...entries.map((e) =>
        [e.project, e.task, new Date(e.start).toISOString(), e.end ? new Date(e.end).toISOString() : '', (((e.end ?? Date.now()) - e.start) / 3600000).toFixed(2)]
          .map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v))
          .join(','),
      ),
    ].join('\n');
  const max = Math.max(1, ...sums.byDay.values());
  return (
    <section class="ws-main" data-testid="time-tracker">
      <div class="ws-toolbar">
        <input value={project} list="tt-projects" aria-label="Project" placeholder="Project" onInput={(e) => setProject(e.currentTarget.value)} />
        <datalist id="tt-projects">
          {projects.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        <input class="grow" value={task} aria-label="Task" placeholder="What are you working on?" onInput={(e) => setTask(e.currentTarget.value)} />
        {running ? (
          <button type="button" class="button button-danger" onClick={stop} data-testid="tt-stop">
            Stop {hms(now - running.start)}
          </button>
        ) : (
          <button type="button" class="button button-primary" onClick={start} data-testid="tt-start">
            Start
          </button>
        )}
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('time-entries.csv', csv(), 'text/csv')}>
          CSV
        </button>
      </div>
      {running && (
        <p class="tool-note" data-testid="tt-running">
          Tracking {running.project}
          {running.task ? ` — ${running.task}` : ''} since {new Date(running.start).toLocaleTimeString()}
        </p>
      )}
      <div class="ws-grid2">
        <div class="ws-col">
          <strong>Last 7 days by project</strong>
          {[...sums.byProject]
            .sort((a, b) => b[1] - a[1])
            .map(([p, ms]) => (
              <div key={p} class="ws-toolbar">
                <span class="grow">{p}</span>
                <span class="mono">{(ms / 3600000).toFixed(2)} h</span>
              </div>
            ))}
        </div>
        <div class="ws-col">
          <strong>By day</strong>
          {[...sums.byDay].sort().map(([d, ms]) => (
            <div key={d} class="ws-toolbar">
              <span style={{ width: '7em' }}>{new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              <meter class="grow" min={0} max={max} value={ms} />
              <span class="mono">{(ms / 3600000).toFixed(1)} h</span>
            </div>
          ))}
        </div>
      </div>
      <table class="ws-table">
        <thead>
          <tr>
            <th>Project</th>
            <th>Task</th>
            <th>Start</th>
            <th>End</th>
            <th>Time</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.slice(0, 200).map((e) => (
            <tr key={e.id}>
              <td>{e.project}</td>
              <td>{e.task}</td>
              <td>{new Date(e.start).toLocaleString()}</td>
              <td>{e.end ? new Date(e.end).toLocaleTimeString() : 'running'}</td>
              <td class="mono">{hms((e.end ?? now) - e.start)}</td>
              <td>
                <button type="button" class="button button-small button-quiet" aria-label="Delete entry" onClick={() => setEntries(entries.filter((x) => x.id !== e.id))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="ws-muted">Entries are kept on this computer. Starting a new timer stops the running one.</p>
    </section>
  );
}

export default defineWorkspaceTool(TimeTracker);
