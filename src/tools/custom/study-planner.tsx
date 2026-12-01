/** Exam and study planner: list exams with dates and difficulty, set daily study hours, and get a day-by-day revision plan, a weekly timetable and an .ics calendar. */
import { useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';

export interface Exam {
  readonly id: string;
  subject: string;
  date: string;
  difficulty: number;
  hours: number;
}
interface Plan {
  exams: Exam[];
  hoursPerDay: number;
  restDay: number;
  start: string;
  timetable: Record<string, string>;
}

/** Today's date where the user is (toISOString would give the UTC date). */
const today = () => new Date().toLocaleDateString('en-CA');
/** Calendar arithmetic in UTC, so a time zone ahead of UTC cannot land on the same date again. */
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SLOTS = ['08:00', '09:00', '10:00', '11:00', '12:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'];

/** Shares each study day's hours between the exams still ahead, weighted by remaining need and nearness. */
export function schedule(exams: Exam[], start: string, hoursPerDay: number, restDay: number): { date: string; blocks: { subject: string; hours: number }[] }[] {
  const left = new Map(exams.map((e) => [e.id, e.hours]));
  const last = [start, ...exams.map((e) => e.date)].sort().pop() ?? start;
  const out: { date: string; blocks: { subject: string; hours: number }[] }[] = [];
  for (let d = start; d < last; d = addDays(d, 1)) {
    const weekday = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    if (weekday === restDay) {
      out.push({ date: d, blocks: [] });
      continue;
    }
    const open = exams.filter((e) => e.date > d && (left.get(e.id) ?? 0) > 0);
    const weight = (e: Exam) => ((left.get(e.id) ?? 0) * (0.6 + 0.2 * e.difficulty)) / Math.max(1, (Date.parse(`${e.date}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000);
    const total = open.reduce((s, e) => s + weight(e), 0);
    const blocks: { subject: string; hours: number }[] = [];
    let budget = hoursPerDay;
    for (const e of [...open].sort((a, b) => weight(b) - weight(a))) {
      const share = Math.min(left.get(e.id) ?? 0, budget, Math.max(0.5, Math.round(((hoursPerDay * weight(e)) / (total || 1)) * 2) / 2));
      if (share <= 0) continue;
      blocks.push({ subject: e.subject, hours: share });
      left.set(e.id, (left.get(e.id) ?? 0) - share);
      budget -= share;
      if (budget <= 0) break;
    }
    out.push({ date: d, blocks });
  }
  return out;
}

function StudyPlanner() {
  const [plan, setPlan, ready] = useDocument<Plan>(
    'study-planner',
    () => ({
      exams: [
        { id: uid(), subject: 'Physics', date: addDays(today(), 12), difficulty: 4, hours: 18 },
        { id: uid(), subject: 'Chemistry', date: addDays(today(), 15), difficulty: 3, hours: 14 },
        { id: uid(), subject: 'Mathematics', date: addDays(today(), 19), difficulty: 5, hours: 22 },
      ],
      hoursPerDay: 5,
      restDay: 6,
      start: today(),
      timetable: {},
    }),
    (v) => (v && Array.isArray((v as Plan).exams) ? (v as Plan) : null),
  );
  const [view, setView] = useState<'plan' | 'week'>('plan');
  const days = useMemo(() => (ready ? schedule(plan.exams, plan.start, plan.hoursPerDay, plan.restDay) : []), [plan, ready]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const setExam = (id: string, patch: Partial<Exam>) => setPlan({ ...plan, exams: plan.exams.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  const shortfall = plan.exams
    .map((e) => ({ e, planned: days.reduce((s, d) => s + d.blocks.filter((b) => b.subject === e.subject).reduce((x, b) => x + b.hours, 0), 0) }))
    .filter(({ e, planned }) => planned + 0.01 < e.hours);
  const ics = () => {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
    const events = [
      ...plan.exams.map((e) => `BEGIN:VEVENT\r\nUID:${e.id}@benchtop\r\nDTSTAMP:${stamp}Z\r\nDTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}\r\nSUMMARY:Exam: ${e.subject}\r\nEND:VEVENT`),
      ...days.flatMap((d) =>
        d.blocks.map(
          (b, i) => `BEGIN:VEVENT\r\nUID:${d.date}-${i}@benchtop\r\nDTSTAMP:${stamp}Z\r\nDTSTART;VALUE=DATE:${d.date.replace(/-/g, '')}\r\nSUMMARY:Study ${b.subject} (${b.hours} h)\r\nEND:VEVENT`,
        ),
      ),
    ];
    return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Benchtop//Study planner//EN\r\n${events.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
  };
  return (
    <section class="ws-main" data-testid="study-planner">
      <div class="ws-toolbar">
        <Segmented
          value={view}
          onChange={setView}
          label="View"
          choices={[
            { value: 'plan', label: 'Exam revision plan' },
            { value: 'week', label: 'Weekly timetable' },
          ]}
        />
        <span class="grow" />
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('study-plan.ics', ics(), 'text/calendar')}>
          Calendar (.ics)
        </button>
      </div>
      {view === 'plan' ? (
        <>
          <table class="ws-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Exam date</th>
                <th>Difficulty (1–5)</th>
                <th>Hours needed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {plan.exams.map((e) => (
                <tr key={e.id}>
                  <td>
                    <input value={e.subject} aria-label="Subject" onInput={(ev) => setExam(e.id, { subject: ev.currentTarget.value })} />
                  </td>
                  <td>
                    <input type="date" value={e.date} aria-label="Exam date" onInput={(ev) => setExam(e.id, { date: ev.currentTarget.value })} />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={e.difficulty}
                      style={{ width: '4em' }}
                      aria-label="Difficulty"
                      onInput={(ev) => setExam(e.id, { difficulty: Number(ev.currentTarget.value) || 3 })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={e.hours}
                      style={{ width: '5em' }}
                      aria-label="Hours needed"
                      onInput={(ev) => setExam(e.id, { hours: Number(ev.currentTarget.value) || 1 })}
                    />
                  </td>
                  <td>
                    <button type="button" class="button button-small button-quiet" aria-label="Remove exam" onClick={() => setPlan({ ...plan, exams: plan.exams.filter((x) => x.id !== e.id) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div class="ws-toolbar">
            <button
              type="button"
              class="button button-small"
              onClick={() => setPlan({ ...plan, exams: [...plan.exams, { id: uid(), subject: 'Subject', date: addDays(today(), 14), difficulty: 3, hours: 10 }] })}
              data-testid="sp-add"
            >
              Add exam
            </button>
            <label class="ws-toolbar">
              Start
              <input type="date" value={plan.start} onInput={(e) => setPlan({ ...plan, start: e.currentTarget.value })} />
            </label>
            <label class="ws-toolbar">
              Hours a day
              <input
                type="number"
                min={1}
                max={16}
                step={0.5}
                value={plan.hoursPerDay}
                style={{ width: '4.5em' }}
                onInput={(e) => setPlan({ ...plan, hoursPerDay: Number(e.currentTarget.value) || 1 })}
              />
            </label>
            <label class="ws-toolbar">
              Rest day
              <select value={plan.restDay} onChange={(e) => setPlan({ ...plan, restDay: Number(e.currentTarget.value) })}>
                <option value={-1}>none</option>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {shortfall.map(({ e, planned }) => (
            <p key={e.id} class="tool-note is-warning">
              {e.subject}: only {planned} of {e.hours} hours fit before the exam — start earlier, study more each day, or lower the hours.
            </p>
          ))}
          <div class="sp-days" data-testid="sp-days">
            {days.map((d) => (
              <div key={d.date} class={`sp-day${d.blocks.length ? '' : ' is-rest'}`}>
                <strong>{new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
                {plan.exams
                  .filter((e) => e.date === addDays(d.date, 1))
                  .map((e) => (
                    <span key={e.id} class="ws-pill is-warn">
                      {e.subject} exam tomorrow
                    </span>
                  ))}
                {d.blocks.length ? d.blocks.map((b) => <span key={b.subject}>{`${b.subject} ${b.hours} h`}</span>) : <span class="ws-muted">rest</span>}
              </div>
            ))}
          </div>
        </>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table class="ws-table sp-week">
            <thead>
              <tr>
                <th />
                {DAYS.map((d) => (
                  <th key={d}>{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SLOTS.map((s) => (
                <tr key={s}>
                  <th>{s}</th>
                  {DAYS.map((d) => (
                    <td key={d}>
                      <input
                        value={plan.timetable[`${d} ${s}`] ?? ''}
                        aria-label={`${d} ${s}`}
                        onInput={(e) => setPlan({ ...plan, timetable: { ...plan.timetable, [`${d} ${s}`]: e.currentTarget.value } })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default defineWorkspaceTool(StudyPlanner);
