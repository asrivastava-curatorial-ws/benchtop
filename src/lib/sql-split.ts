/** Splits an SQL script into statements, respecting quotes, comments and trigger bodies. */
export function splitSql(script: string): string[] {
  const statements: string[] = [];
  let current = '';
  let depth = 0;
  let i = 0;
  const n = script.length;
  while (i < n) {
    const c = script.charAt(i);
    const next = script.charAt(i + 1);
    if (c === '-' && next === '-') {
      const end = script.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      current += script.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = script.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      current += script.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < n) {
        if (script.charAt(j) === close) {
          if (close !== ']' && script.charAt(j + 1) === close) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      current += script.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '$' && /^\$[A-Za-z_]*\$/.test(script.slice(i))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(script.slice(i))?.[0] ?? '$$';
      const end = script.indexOf(tag, i + tag.length);
      const stop = end === -1 ? n : end + tag.length;
      current += script.slice(i, stop);
      i = stop;
      continue;
    }
    if (/[A-Za-z]/.test(c) && !/[\w$]/.test(script.charAt(i - 1))) {
      const word = /^[A-Za-z_]+/.exec(script.slice(i))?.[0] ?? c;
      const upper = word.toUpperCase();
      if (upper === 'BEGIN' && /\bCREATE\s+(TEMP\w*\s+)?TRIGGER\b/i.test(current)) depth++;
      else if (upper === 'END' && depth > 0 && !/^END\s+(IF|LOOP|CASE)\b/i.test(script.slice(i))) depth--;
      current += word;
      i += word.length;
      continue;
    }
    if (c === ';' && depth === 0) {
      if (current.trim()) statements.push(current.trim());
      current = '';
      i++;
      continue;
    }
    current += c;
    i++;
  }
  if (current.trim()) statements.push(current.trim());
  return statements.filter((statement) => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim() !== '');
}
