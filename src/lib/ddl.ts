/**
 * Reads CREATE TABLE / INDEX / VIEW statements (SQLite, PostgreSQL, MySQL),
 * compares two schemas and writes the statements that turn one into the other.
 */
import { ToolError } from './errors';
import { splitSql } from './sql-split';

export type Dialect = 'sqlite' | 'postgres' | 'mysql';

export interface Column {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
  readonly default?: string;
  readonly primaryKey: boolean;
  readonly unique: boolean;
  readonly references?: string;
  readonly autoIncrement: boolean;
  /** The column definition as written. */
  readonly raw: string;
}

export interface Table {
  readonly name: string;
  readonly columns: Column[];
  readonly primaryKey: string[];
  readonly constraints: string[];
  readonly raw: string;
}

export interface Index {
  readonly name: string;
  readonly table: string;
  readonly columns: string;
  readonly unique: boolean;
  readonly raw: string;
}

export interface Schema {
  readonly tables: Map<string, Table>;
  readonly indexes: Map<string, Index>;
  readonly views: Map<string, string>;
}

const unquote = (name: string): string => name.trim().replace(/^[`"[]|[`"\]]$/g, '');
const key = (name: string): string => unquote(name).toLowerCase();
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Splits on commas that are not inside parentheses or quotes. */
export function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const c of text) {
    if (quote) {
      current += c;
      if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += c;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const NAME = String.raw`(?:"[^"]+"|\`[^\`]+\`|\[[^\]]+\]|[\w$]+)(?:\.(?:"[^"]+"|\`[^\`]+\`|\[[^\]]+\]|[\w$]+))?`;
const CONSTRAINT_WORDS = /^(NOT|NULL|DEFAULT|PRIMARY|UNIQUE|REFERENCES|CHECK|COLLATE|GENERATED|AUTO_INCREMENT|AUTOINCREMENT|CONSTRAINT|ON|COMMENT|IDENTITY|AS)\b/i;

function parseColumn(definition: string): Column {
  const match = new RegExp(`^(${NAME})\\s*([\\s\\S]*)$`).exec(definition);
  const name = unquote(match?.[1] ?? definition);
  const rest = match?.[2] ?? '';
  const words = rest.split(/\s+/);
  const typeWords: string[] = [];
  let depth = 0;
  for (const word of words) {
    if (depth === 0 && CONSTRAINT_WORDS.test(word)) break;
    depth += (word.match(/\(/g) ?? []).length - (word.match(/\)/g) ?? []).length;
    typeWords.push(word);
  }
  const type = squash(typeWords.join(' '));
  const tail = rest.slice(typeWords.join(' ').length);
  const defaultMatch = /\bDEFAULT\s+('(?:[^']|'')*'|\([^)]*\)|[^\s,]+(?:\([^)]*\))?)/i.exec(tail);
  const references = /\bREFERENCES\s+([\s\S]+)$/i.exec(tail)?.[1];
  return {
    name,
    type: type
      .toUpperCase()
      .replace(/\s*\(\s*/g, '(')
      .replace(/\s*,\s*/g, ',')
      .replace(/\s*\)/g, ')'),
    notNull: /\bNOT\s+NULL\b/i.test(tail) || /\bPRIMARY\s+KEY\b/i.test(tail),
    ...(defaultMatch?.[1] ? { default: defaultMatch[1] } : {}),
    primaryKey: /\bPRIMARY\s+KEY\b/i.test(tail),
    unique: /\bUNIQUE\b/i.test(tail),
    ...(references ? { references: squash(references) } : {}),
    autoIncrement: /\b(AUTO_?INCREMENT|IDENTITY)\b/i.test(tail) || /^(BIG|SMALL)?SERIAL$/i.test(type),
    raw: squash(definition),
  };
}

function parseTable(statement: string): Table | null {
  const head = new RegExp(`^CREATE\\s+(?:(?:GLOBAL\\s+|LOCAL\\s+)?(?:TEMP|TEMPORARY|UNLOGGED)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${NAME})\\s*\\(`, 'i').exec(statement);
  if (!head?.[1]) return null;
  const start = head[0].length;
  let depth = 1;
  let end = start;
  for (; end < statement.length && depth > 0; end++) {
    if (statement.charAt(end) === '(') depth++;
    if (statement.charAt(end) === ')') depth--;
  }
  const body = statement.slice(start, end - 1);
  const columns: Column[] = [];
  const constraints: string[] = [];
  let primaryKey: string[] = [];
  for (const part of splitTop(body)) {
    if (/^(CONSTRAINT\s+\S+\s+)?(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK|EXCLUDE|KEY|INDEX|FULLTEXT)\b/i.test(part)) {
      const pk = /PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(part);
      if (pk?.[1]) primaryKey = pk[1].split(',').map((column) => unquote(column.trim().split(/\s+/)[0] ?? ''));
      else constraints.push(squash(part));
      continue;
    }
    columns.push(parseColumn(part));
  }
  if (primaryKey.length === 0) primaryKey = columns.filter((column) => column.primaryKey).map((column) => column.name);
  return { name: unquote(head[1].split('.').pop() ?? head[1]), columns, primaryKey, constraints, raw: statement.trim() };
}

export function parseSchema(script: string): Schema {
  const schema: Schema = { tables: new Map(), indexes: new Map(), views: new Map() };
  for (const statement of splitSql(script)) {
    const clean = statement
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    if (/^CREATE\s+(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\b/i.test(clean)) {
      const table = parseTable(clean);
      if (table) schema.tables.set(key(table.name), table);
      continue;
    }
    const index = new RegExp(
      `^CREATE\\s+(UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(${NAME})\\s+ON\\s+(?:ONLY\\s+)?(${NAME})\\s*(?:USING\\s+\\w+\\s*)?\\(([\\s\\S]*)\\)`,
      'i',
    ).exec(clean);
    if (index?.[2] && index[3] && index[4] !== undefined) {
      const name = unquote(index[2].split('.').pop() ?? index[2]);
      schema.indexes.set(key(name), { name, table: unquote(index[3].split('.').pop() ?? index[3]), columns: squash(index[4]).replace(/"/g, ''), unique: Boolean(index[1]), raw: clean });
      continue;
    }
    const view = new RegExp(`^CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMP\\w*\\s+)?(?:MATERIALIZED\\s+)?VIEW\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${NAME})`, 'i').exec(clean);
    if (view?.[1]) schema.views.set(key(view[1].split('.').pop() ?? view[1]), clean);
  }
  return schema;
}

export interface ColumnChange {
  readonly name: string;
  readonly before: Column;
  readonly after: Column;
  readonly what: string[];
}

export interface TableDiff {
  readonly name: string;
  readonly added: Column[];
  readonly removed: Column[];
  readonly changed: ColumnChange[];
  readonly renamed: { from: Column; to: Column }[];
  readonly primaryKey?: { before: string[]; after: string[] };
  readonly constraintsAdded: string[];
  readonly constraintsRemoved: string[];
  readonly before: Table;
  readonly after: Table;
}

export interface SchemaDiff {
  readonly tablesAdded: Table[];
  readonly tablesRemoved: Table[];
  readonly tables: TableDiff[];
  readonly indexesAdded: Index[];
  readonly indexesRemoved: Index[];
  readonly viewsAdded: [string, string][];
  readonly viewsRemoved: [string, string][];
  readonly viewsChanged: [string, string][];
}

const sameDefault = (a?: string, b?: string): boolean => (a ?? '').replace(/^\(|\)$/g, '').toLowerCase() === (b ?? '').replace(/^\(|\)$/g, '').toLowerCase();

export function diffSchemas(before: Schema, after: Schema, detectRenames = true): SchemaDiff {
  const tables: TableDiff[] = [];
  for (const [name, newTable] of after.tables) {
    const oldTable = before.tables.get(name);
    if (!oldTable) continue;
    const oldCols = new Map(oldTable.columns.map((column) => [key(column.name), column]));
    const newCols = new Map(newTable.columns.map((column) => [key(column.name), column]));
    let added = newTable.columns.filter((column) => !oldCols.has(key(column.name)));
    let removed = oldTable.columns.filter((column) => !newCols.has(key(column.name)));
    const renamed: TableDiff['renamed'] = [];
    if (detectRenames) {
      for (const gone of [...removed]) {
        const twin = added.find((column) => column.type === gone.type && column.notNull === gone.notNull && sameDefault(column.default, gone.default));
        if (twin && added.length === removed.length) {
          renamed.push({ from: gone, to: twin });
          added = added.filter((column) => column !== twin);
          removed = removed.filter((column) => column !== gone);
        }
      }
    }
    const changed: ColumnChange[] = [];
    for (const [columnKey, column] of newCols) {
      const old = oldCols.get(columnKey);
      if (!old) continue;
      const what: string[] = [];
      if (old.type !== column.type) what.push(`type ${old.type} → ${column.type}`);
      if (old.notNull !== column.notNull) what.push(column.notNull ? 'now NOT NULL' : 'now allows NULL');
      if (!sameDefault(old.default, column.default)) what.push(`default ${old.default ?? 'none'} → ${column.default ?? 'none'}`);
      if (old.unique !== column.unique) what.push(column.unique ? 'now UNIQUE' : 'no longer UNIQUE');
      if ((old.references ?? '') !== (column.references ?? '')) what.push(`reference ${old.references ?? 'none'} → ${column.references ?? 'none'}`);
      if (what.length) changed.push({ name: column.name, before: old, after: column, what });
    }
    const oldConstraints = new Set(oldTable.constraints.map((c) => c.toLowerCase()));
    const newConstraints = new Set(newTable.constraints.map((c) => c.toLowerCase()));
    const pkChanged = oldTable.primaryKey.join(',').toLowerCase() !== newTable.primaryKey.join(',').toLowerCase();
    const diff: TableDiff = {
      name: newTable.name,
      added,
      removed,
      changed,
      renamed,
      ...(pkChanged ? { primaryKey: { before: oldTable.primaryKey, after: newTable.primaryKey } } : {}),
      constraintsAdded: newTable.constraints.filter((c) => !oldConstraints.has(c.toLowerCase())),
      constraintsRemoved: oldTable.constraints.filter((c) => !newConstraints.has(c.toLowerCase())),
      before: oldTable,
      after: newTable,
    };
    if (added.length || removed.length || changed.length || renamed.length || pkChanged || diff.constraintsAdded.length || diff.constraintsRemoved.length) tables.push(diff);
  }
  const sameIndex = (a: Index, b: Index): boolean => a.unique === b.unique && key(a.table) === key(b.table) && a.columns.toLowerCase() === b.columns.toLowerCase();
  const indexesAdded: Index[] = [];
  const indexesRemoved: Index[] = [];
  for (const [name, index] of after.indexes) {
    const old = before.indexes.get(name);
    if (!old || !sameIndex(old, index)) indexesAdded.push(index);
  }
  for (const [name, index] of before.indexes) {
    const now = after.indexes.get(name);
    if (!now || !sameIndex(now, index)) indexesRemoved.push(index);
  }
  const viewsAdded: [string, string][] = [];
  const viewsChanged: [string, string][] = [];
  for (const [name, sql] of after.views) {
    const old = before.views.get(name);
    if (old === undefined) viewsAdded.push([name, sql]);
    else if (squash(old).toLowerCase() !== squash(sql).toLowerCase()) viewsChanged.push([name, sql]);
  }
  return {
    tablesAdded: [...after.tables].filter(([name]) => !before.tables.has(name)).map(([, table]) => table),
    tablesRemoved: [...before.tables].filter(([name]) => !after.tables.has(name)).map(([, table]) => table),
    tables,
    indexesAdded,
    indexesRemoved,
    viewsAdded,
    viewsRemoved: [...before.views].filter(([name]) => !after.views.has(name)),
    viewsChanged,
  };
}

export function isEmptyDiff(diff: SchemaDiff): boolean {
  return Object.values(diff).every((part) => Array.isArray(part) && part.length === 0);
}

const quote = (name: string, dialect: Dialect): string => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : dialect === 'mysql' ? `\`${name}\`` : `"${name}"`);

function columnSql(column: Column, dialect: Dialect): string {
  const parts = [quote(column.name, dialect), column.type || 'TEXT'];
  if (column.notNull && !column.primaryKey) parts.push('NOT NULL');
  if (column.default !== undefined) parts.push(`DEFAULT ${column.default}`);
  if (column.unique) parts.push('UNIQUE');
  if (column.references) parts.push(`REFERENCES ${column.references}`);
  return parts.join(' ');
}

export interface Migration {
  readonly statements: string[];
  /** Changes that can lose data or fail on existing rows. */
  readonly risks: string[];
}

function rebuildSqlite(diff: TableDiff, schema: Schema): string[] {
  const table = diff.after;
  const temp = `${table.name}__new`;
  const kept = table.columns.filter((column) => diff.before.columns.some((old) => key(old.name) === key(column.name)));
  const renamedTo = diff.renamed.map((pair) => pair.to);
  const targets = [...kept, ...renamedTo].map((column) => quote(column.name, 'sqlite'));
  const sources = [...kept.map((column) => quote(column.name, 'sqlite')), ...diff.renamed.map((pair) => quote(pair.from.name, 'sqlite'))];
  const create = table.raw.replace(new RegExp(`(TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)(${NAME})`, 'i'), `$1${quote(temp, 'sqlite')}`);
  const indexes = [...schema.indexes.values()].filter((index) => key(index.table) === key(table.name)).map((index) => `${index.raw};`);
  return [
    `${create};`,
    `INSERT INTO ${quote(temp, 'sqlite')} (${targets.join(', ')}) SELECT ${sources.join(', ')} FROM ${quote(table.name, 'sqlite')};`,
    `DROP TABLE ${quote(table.name, 'sqlite')};`,
    `ALTER TABLE ${quote(temp, 'sqlite')} RENAME TO ${quote(table.name, 'sqlite')};`,
    ...indexes,
  ];
}

/** Statements that turn the `before` schema into the `after` one. */
export function migrate(diff: SchemaDiff, after: Schema, dialect: Dialect): Migration {
  const out: string[] = [];
  const risks: string[] = [];
  const q = (name: string): string => quote(name, dialect);
  for (const [name] of [...diff.viewsRemoved, ...diff.viewsChanged]) out.push(`DROP VIEW IF EXISTS ${q(name)};`);
  for (const index of diff.indexesRemoved) out.push(dialect === 'mysql' ? `DROP INDEX ${q(index.name)} ON ${q(index.table)};` : `DROP INDEX IF EXISTS ${q(index.name)};`);
  for (const table of diff.tablesRemoved) {
    out.push(`DROP TABLE ${q(table.name)};`);
    risks.push(`Dropping table ${table.name} deletes all of its rows.`);
  }
  for (const table of diff.tablesAdded) out.push(`${table.raw.replace(/;\s*$/, '')};`);
  const rebuilt = new Set<string>();
  for (const t of diff.tables) {
    const name = q(t.name);
    for (const column of t.removed) risks.push(`Dropping ${t.name}.${column.name} deletes its data.`);
    for (const change of t.changed) {
      if (change.what.some((w) => w.startsWith('type'))) risks.push(`${t.name}.${change.name}: changing the type (${change.before.type} → ${change.after.type}) can fail or truncate existing values.`);
      if (change.after.notNull && !change.before.notNull && change.after.default === undefined)
        risks.push(`${t.name}.${change.name} becomes NOT NULL without a default; existing NULLs must be filled first.`);
    }
    for (const column of t.added)
      if (column.notNull && column.default === undefined && !column.autoIncrement) risks.push(`${t.name}.${column.name} is added as NOT NULL without a default; this fails if the table has rows.`);
    const needsRebuild =
      dialect === 'sqlite' &&
      (t.changed.length > 0 ||
        t.primaryKey !== undefined ||
        t.constraintsAdded.length > 0 ||
        t.constraintsRemoved.length > 0 ||
        t.added.some((column) => column.primaryKey || column.unique || (column.notNull && column.default === undefined)));
    if (needsRebuild) {
      out.push(`-- ${t.name}: SQLite cannot alter these columns in place, so the table is rebuilt.`, ...rebuildSqlite(t, after));
      rebuilt.add(key(t.name));
      continue;
    }
    for (const pair of t.renamed) out.push(`ALTER TABLE ${name} RENAME COLUMN ${q(pair.from.name)} TO ${q(pair.to.name)};`);
    for (const column of t.added) out.push(`ALTER TABLE ${name} ADD COLUMN ${columnSql(column, dialect)};`);
    for (const column of t.removed) out.push(`ALTER TABLE ${name} DROP COLUMN ${q(column.name)};`);
    for (const change of t.changed) {
      const column = q(change.name);
      if (dialect === 'mysql') {
        out.push(`ALTER TABLE ${name} MODIFY COLUMN ${columnSql(change.after, dialect)};`);
        continue;
      }
      if (change.before.type !== change.after.type) out.push(`ALTER TABLE ${name} ALTER COLUMN ${column} TYPE ${change.after.type} USING ${column}::${change.after.type};`);
      if (change.before.notNull !== change.after.notNull) out.push(`ALTER TABLE ${name} ALTER COLUMN ${column} ${change.after.notNull ? 'SET' : 'DROP'} NOT NULL;`);
      if (!sameDefault(change.before.default, change.after.default))
        out.push(change.after.default === undefined ? `ALTER TABLE ${name} ALTER COLUMN ${column} DROP DEFAULT;` : `ALTER TABLE ${name} ALTER COLUMN ${column} SET DEFAULT ${change.after.default};`);
      if (change.before.unique !== change.after.unique)
        out.push(change.after.unique ? `ALTER TABLE ${name} ADD UNIQUE (${column});` : `-- ${t.name}.${change.name}: drop its UNIQUE constraint by name (the name depends on the database).`);
    }
    if (t.primaryKey) {
      if (dialect === 'mysql') out.push(`ALTER TABLE ${name} DROP PRIMARY KEY, ADD PRIMARY KEY (${t.primaryKey.after.map(q).join(', ')});`);
      else out.push(`ALTER TABLE ${name} DROP CONSTRAINT ${q(`${t.name}_pkey`)};`, `ALTER TABLE ${name} ADD PRIMARY KEY (${t.primaryKey.after.map(q).join(', ')});`);
    }
    for (const constraint of t.constraintsRemoved) out.push(`-- ${t.name}: remove constraint ${constraint} (drop it by its name).`);
    for (const constraint of t.constraintsAdded) out.push(`ALTER TABLE ${name} ADD ${constraint};`);
  }
  for (const index of diff.indexesAdded) if (!rebuilt.has(key(index.table))) out.push(`${index.raw.replace(/;\s*$/, '')};`);
  for (const [, sql] of [...diff.viewsAdded, ...diff.viewsChanged]) out.push(`${sql.replace(/;\s*$/, '')};`);
  if (dialect === 'sqlite' && out.some((line) => line.startsWith('-- ') && line.includes('rebuilt'))) {
    out.unshift('PRAGMA foreign_keys = OFF;', 'BEGIN;');
    out.push('COMMIT;', 'PRAGMA foreign_keys = ON;');
  }
  return { statements: out, risks };
}

export function requireSchema(text: string, which: string): Schema {
  const schema = parseSchema(text);
  if (text.trim() && schema.tables.size + schema.indexes.size + schema.views.size === 0) throw new ToolError(`No CREATE TABLE, CREATE INDEX or CREATE VIEW statements were found in ${which}.`);
  return schema;
}

export function describeDiff(diff: SchemaDiff): string[] {
  const lines: string[] = [];
  for (const table of diff.tablesAdded) lines.push(`+ table ${table.name} (${table.columns.length} columns)`);
  for (const table of diff.tablesRemoved) lines.push(`- table ${table.name}`);
  for (const t of diff.tables) {
    lines.push(`~ table ${t.name}`);
    for (const column of t.added) lines.push(`    + ${column.raw}`);
    for (const column of t.removed) lines.push(`    - ${column.raw}`);
    for (const pair of t.renamed) lines.push(`    ~ ${pair.from.name} → ${pair.to.name} (looks like a rename: same type and nullability)`);
    for (const change of t.changed) lines.push(`    ~ ${change.name}: ${change.what.join('; ')}`);
    if (t.primaryKey) lines.push(`    ~ primary key (${t.primaryKey.before.join(', ')}) → (${t.primaryKey.after.join(', ')})`);
    for (const constraint of t.constraintsAdded) lines.push(`    + ${constraint}`);
    for (const constraint of t.constraintsRemoved) lines.push(`    - ${constraint}`);
  }
  for (const index of diff.indexesAdded) lines.push(`+ index ${index.name} on ${index.table} (${index.columns})${index.unique ? ' unique' : ''}`);
  for (const index of diff.indexesRemoved) lines.push(`- index ${index.name} on ${index.table} (${index.columns})`);
  for (const [name] of diff.viewsAdded) lines.push(`+ view ${name}`);
  for (const [name] of diff.viewsRemoved) lines.push(`- view ${name}`);
  for (const [name] of diff.viewsChanged) lines.push(`~ view ${name}`);
  return lines;
}
