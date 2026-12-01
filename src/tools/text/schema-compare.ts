import { type Dialect, describeDiff, diffSchemas, isEmptyDiff, migrate, requireSchema } from '../../lib/ddl';
import { defineTextTool, type Field } from '../types';

export const OLD_SCHEMA = `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT,
  created TEXT
);
CREATE INDEX users_email ON users(email);
CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, body TEXT);`;

export const NEW_SCHEMA = `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX users_email ON users(email);
CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL);
CREATE VIEW recent_users AS SELECT * FROM users ORDER BY created DESC LIMIT 50;`;

export default defineTextTool({
  input: { label: 'Current schema (SQL)', language: 'sql', sample: OLD_SCHEMA, accept: '.sql,.txt' },
  input2: { label: 'Target schema (SQL)', language: 'sql', sample: NEW_SCHEMA, accept: '.sql,.txt' },
  output: { label: 'Differences' },
  options: [
    {
      key: 'dialect',
      label: 'SQL for',
      type: 'segmented',
      choices: [
        { value: 'sqlite', label: 'SQLite' },
        { value: 'postgres', label: 'PostgreSQL' },
        { value: 'mysql', label: 'MySQL / MariaDB' },
      ],
      default: 'postgres',
    },
    { key: 'renames', label: 'Treat a dropped and an added column of the same type as a rename', type: 'toggle', default: true },
    { key: 'script', label: 'Append the ALTER script', type: 'toggle', default: true },
  ],
  run(input, o, ctx) {
    if (!input.trim() && !ctx.input2.trim()) return { output: '', info: 'Paste the current schema on the left and the target schema on the right.' };
    const before = requireSchema(input, 'the current schema');
    const after = requireSchema(ctx.input2, 'the target schema');
    const diff = diffSchemas(before, after, o.renames);
    if (isEmptyDiff(diff)) return { output: 'The two schemas define the same tables, columns, indexes and views.', fields: [{ label: 'Differences', value: '0' }] };
    const lines = describeDiff(diff);
    const plan = migrate(diff, after, o.dialect as Dialect);
    const fields: Field[] = [
      { label: 'Tables added', value: String(diff.tablesAdded.length) },
      { label: 'Tables removed', value: String(diff.tablesRemoved.length) },
      { label: 'Tables changed', value: String(diff.tables.length) },
      { label: 'Indexes changed', value: String(diff.indexesAdded.length + diff.indexesRemoved.length) },
      { label: 'Views changed', value: String(diff.viewsAdded.length + diff.viewsRemoved.length + diff.viewsChanged.length) },
    ];
    const output = o.script ? `${lines.join('\n')}\n\n-- ALTER script (${o.dialect})\n${plan.statements.join('\n')}` : lines.join('\n');
    return { output, fields, warnings: plan.risks };
  },
});
