import { calendarToCron, cronToCalendar, nextElapses, normalForm, parseCalendar } from '../../lib/systemd-calendar';
import { defineTextTool, type Field } from '../types';

const unitName = (name: string): string =>
  name
    .trim()
    .replace(/\.(timer|service)$/, '')
    .replace(/[^A-Za-z0-9:_.\\-]/g, '-') || 'job';

export default defineTextTool({
  input: false,
  output: { label: 'Units and next runs' },
  options: [
    {
      key: 'from',
      label: 'Schedule written as',
      type: 'segmented',
      choices: [
        { value: 'calendar', label: 'systemd OnCalendar=' },
        { value: 'cron', label: 'cron (5 fields)' },
      ],
      default: 'calendar',
    },
    { key: 'expr', label: 'Schedule', type: 'text', default: 'Mon..Fri *-*-* 09:30:00', mono: true, wide: true, placeholder: 'daily · Mon..Fri 09:30 · *:0/15 · *-*-01 03:00 · 30 2 * * 1-5' },
    { key: 'name', label: 'Unit name', type: 'text', default: 'backup', mono: true },
    { key: 'command', label: 'Command to run', type: 'text', default: '/usr/local/bin/backup.sh', mono: true, wide: true },
    { key: 'description', label: 'Description', type: 'text', default: 'Nightly backup of the collection database' },
    {
      key: 'scope',
      label: 'Install as',
      type: 'segmented',
      choices: [
        { value: 'system', label: 'System unit (root)' },
        { value: 'user', label: 'User unit' },
      ],
      default: 'system',
    },
    { key: 'persistent', label: 'Catch up runs missed while powered off (Persistent=)', type: 'toggle', default: true },
    { key: 'delay', label: 'Random delay (RandomizedDelaySec=)', type: 'number', default: 0, min: 0, max: 86400, step: 60, unit: 's' },
    { key: 'boot', label: 'Also run after boot (OnBootSec=)', type: 'number', default: 0, min: 0, max: 86400, step: 60, unit: 's' },
    { key: 'utc', label: 'Show times in UTC', type: 'toggle', default: false },
    { key: 'count', label: 'Next runs to list', type: 'number', default: 8, min: 1, max: 100, step: 1 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const warnings: string[] = [];
    let calendar = o.expr.trim();
    let cronForm: string | null = null;
    if (o.from === 'cron') {
      const converted = cronToCalendar(calendar);
      warnings.push(...converted.warnings);
      calendar = converted.calendar;
      cronForm = o.expr.trim();
    }
    const fields: Field[] = [];
    const lines: string[] = [];
    let normal = '';
    if (calendar) {
      const spec = parseCalendar(calendar);
      normal = normalForm(spec);
      cronForm ??= calendarToCron(spec);
      const utc = o.utc || spec.utc;
      const next = nextElapses(spec, new Date(), o.count, utc);
      const format = (d: Date): string =>
        utc
          ? `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`
          : d.toLocaleString('en-GB', { weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      fields.push({ label: 'Normalized form', value: normal }, { label: 'cron equivalent', value: cronForm ?? 'none (uses seconds, years or "~")' });
      if (next[0]) fields.push({ label: 'Next run', value: format(next[0]) });
      if (next[0] && next[1]) {
        const gap = (next[1].getTime() - next[0].getTime()) / 1000;
        fields.push({
          label: 'Then every',
          value:
            gap >= 86400
              ? `${(gap / 86400).toFixed(gap % 86400 ? 2 : 0)} days`
              : gap >= 3600
                ? `${(gap / 3600).toFixed(gap % 3600 ? 2 : 0)} hours`
                : gap >= 60
                  ? `${gap / 60} minutes`
                  : `${gap} seconds`,
        });
      }
      lines.push(
        `# systemd-analyze calendar '${calendar}'`,
        `  Original form: ${calendar}`,
        `Normalized form: ${normal}`,
        ...next.map((d, i) => `${i === 0 ? '    Next elapse' : `       Iter. #${i + 1}`}: ${format(d)}`),
        '',
      );
      if (spec.zone) warnings.push(`Times are shown in ${utc ? 'UTC' : 'this computer’s zone'}, not ${spec.zone}.`);
      if (next.length === 0) warnings.push('This schedule never fires in the next 30 years.');
    }
    const name = unitName(o.name);
    const dir = o.scope === 'user' ? '~/.config/systemd/user' : '/etc/systemd/system';
    const ctl = o.scope === 'user' ? 'systemctl --user' : 'sudo systemctl';
    const timer = [
      '[Unit]',
      `Description=Timer for ${o.description || name}`,
      '',
      '[Timer]',
      ...(normal ? [`OnCalendar=${normal}`] : []),
      ...(o.boot > 0 ? [`OnBootSec=${o.boot}s`] : []),
      ...(o.persistent && normal ? ['Persistent=true'] : []),
      ...(o.delay > 0 ? [`RandomizedDelaySec=${o.delay}s`] : []),
      `Unit=${name}.service`,
      '',
      '[Install]',
      'WantedBy=timers.target',
    ];
    const service = [
      '[Unit]',
      `Description=${o.description || name}`,
      '',
      '[Service]',
      'Type=oneshot',
      `ExecStart=${o.command}`,
      ...(o.scope === 'system' ? ['# User=museum', 'Nice=10', 'IOSchedulingClass=idle'] : []),
    ];
    lines.push(
      `# ${dir}/${name}.timer`,
      ...timer,
      '',
      `# ${dir}/${name}.service`,
      ...service,
      '',
      '# Install and start:',
      `${ctl} daemon-reload`,
      `${ctl} enable --now ${name}.timer`,
      `${ctl} list-timers ${name}.timer`,
      `journalctl ${o.scope === 'user' ? '--user ' : ''}-u ${name}.service`,
    );
    if (cronForm) lines.push('', '# The same schedule as a crontab line:', `${cronForm} ${o.command}`);
    if (!/^\//.test(o.command.trim())) warnings.push('ExecStart= needs an absolute path to the program (or a name found in systemd’s default search path).');
    return { output: lines.join('\n'), fields, warnings };
  },
});
