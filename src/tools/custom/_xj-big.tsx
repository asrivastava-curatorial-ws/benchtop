/** Looking into files of any size without opening them whole: what is inside, single records, search, and splitting. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { type BigIndex, findRecords, indexBig, kindOfBig, type Records, readAround, readRecord, recordReader, splitRecords, standalone } from '../../lib/xj/bigfile';
import { readXml } from '../../lib/xj/dom';
import { pretty } from '../../lib/xj/edit';
import { runXPath } from '../../lib/xj/query';
import { truth } from '../../lib/xj/xpath/eval';
import { saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { notify } from '../../ui/toast';

const size = (n: number) => (n < 1e6 ? `${Math.round(n / 1000)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const many = (n: number) => n.toLocaleString('en-IN');

/** Whether a record answers a question: XPath for XML, JSONata for JSON. */
async function fits(index: BigIndex, record: string, question: string): Promise<boolean> {
  if (index.kind === 'xml') {
    const read = readXml(standalone(index, record));
    return truth(runXPath(read, question, { version: '3.1', defaultNs: true }, read.doc.documentElement ?? undefined));
  }
  const { default: jsonata } = await import('jsonata');
  const v: unknown = await jsonata(question).evaluate(JSON.parse(record));
  return Array.isArray(v) ? v.length > 0 : Boolean(v);
}

export function BigView({ file, close, keep }: { file: File; close: () => void; keep: (name: string, text: string) => void }) {
  const [index, setIndex] = useState<BigIndex | null>(null);
  const [records, setRecords] = useState<Records | null>(null);
  const [busy, setBusy] = useState<{ what: string; part: number } | null>(null);
  const [wrong, setWrong] = useState('');
  const [at, setAt] = useState(0);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState('');
  const [found, setFound] = useState<number[] | null>(null);
  const [each, setEach] = useState(1000);
  const signal = useRef({ cancelled: false });

  const work = async (what: string, job: (progress: (part: number) => void) => Promise<void>) => {
    signal.current = { cancelled: false };
    setBusy({ what, part: 0 });
    setWrong('');
    try {
      await job((part) => setBusy({ what, part }));
    } catch (error) {
      if ((error as Error).message !== 'Stopped.') setWrong((error as Error).message);
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    void work('Reading the file', async (progress) => {
      const kind = await kindOfBig(file, file.name);
      const made = await indexBig(file, kind, { progress, signal: signal.current });
      setIndex(made);
      const best = made.paths.filter((p) => p.count > 1).sort((a, b) => a.path.split('/').length - b.path.split('/').length || b.count - a.count)[0];
      if (best) setRecords(await findRecords(made, best.path, { progress, signal: signal.current }));
    });
    return () => {
      signal.current.cancelled = true;
    };
  }, [file]);
  const list = found ?? null;
  const total = list ? list.length : (records?.count ?? 0);
  const number = list ? list[at] : at;
  useEffect(() => {
    if (!index || !records || !total) return setText('');
    let live = true;
    void readRecord(index, records, number).then((t) => {
      if (!live) return;
      try {
        setText(index.kind === 'xml' ? pretty(readXml(standalone(index, t))) : JSON.stringify(JSON.parse(t), null, 2));
      } catch {
        setText(t);
      }
    });
    return () => {
      live = false;
    };
  }, [index, records, number, total]);

  const choose = (path: string) =>
    void work('Finding the records', async (progress) => {
      if (!index) return;
      setFound(null);
      setAt(0);
      setRecords(await findRecords(index, path, { progress, signal: signal.current }));
    });
  const search = () =>
    void work('Asking every record', async (progress) => {
      if (!index || !records) return;
      if (!question.trim()) return setFound(null);
      const hits: number[] = [];
      const read = recordReader(index, records);
      let shown = performance.now();
      for (let i = 0; i < records.count; i++) {
        if (signal.current.cancelled) break;
        if (await fits(index, await read(i), question)) hits.push(i);
        if (performance.now() - shown > 60) {
          // The window gets a moment to draw and to hear "Stop".
          progress(i / records.count);
          await new Promise((done) => setTimeout(done));
          shown = performance.now();
        }
      }
      setFound(hits);
      setAt(0);
    });
  const split = (picked: readonly number[] | undefined, per: number) =>
    void work('Writing', async (progress) => {
      if (!index || !records) return;
      const all = picked?.length ?? records.count;
      const files = Math.ceil(all / per);
      if (files > 200) throw new Error(`That would be ${files} files. Put more records in each.`);
      const ext = index.kind === 'jsonl' ? 'jsonl' : index.kind;
      const base = file.name.replace(/\.[^.]*$/, '');
      let n = 0;
      if (files === 1) {
        for await (const part of splitRecords(index, records, per, picked)) await saveFile(`${base}-part.${ext}`, part.text, 'text/plain');
        return;
      }
      const { zipSync, strToU8 } = await import('fflate');
      const out: Record<string, Uint8Array> = {};
      for await (const part of splitRecords(index, records, per, picked)) {
        if (signal.current.cancelled) return;
        out[`${base}-${String(++n).padStart(String(files).length, '0')}.${ext}`] = strToU8(part.text);
        progress(n / files);
      }
      await saveFile(`${base}-parts.zip`, zipSync(out, { level: 6 }), 'application/zip');
      notify(`${n} files were made.`);
    });
  return (
    <div class="xj-big">
      <div class="xj-bar">
        <strong>{file.name}</strong>
        <span class="is-muted">{size(file.size)}, read in pieces</span>
        <span class="xj-gap" />
        <button type="button" class="button button-small" onClick={close}>
          Close
        </button>
      </div>
      {busy && (
        <div class="xj-bar" role="status">
          <progress value={busy.part} max={1} aria-label={busy.what} />
          <span>
            {busy.what}: {Math.round(busy.part * 100)}%
          </span>
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              signal.current.cancelled = true;
            }}
          >
            Stop
          </button>
        </div>
      )}
      {wrong && <p class="tool-note is-error">{wrong}</p>}
      {index && (
        <>
          {index.mistake ? (
            <p class="tool-note is-error" data-testid="xj-big-mistake">
              {index.mistake.message}, {size(index.mistake.at)} into the file.{' '}
              <button type="button" class="xj-link" onClick={() => void readAround(index, index.mistake?.at ?? 0).then((r) => setText(r.text))}>
                Show the text there
              </button>
            </p>
          ) : (
            <p class="is-ok">{index.kind === 'xml' ? 'Well-formed' : index.kind === 'json' ? 'Whole' : 'One value on each line'}: every part was read.</p>
          )}
          <div class="xj-two">
            <div class="xj-out">
              <h3>What is inside</h3>
              <table class="xj-list">
                <thead>
                  <tr>
                    <th scope="col">Path</th>
                    <th scope="col">Times</th>
                    <th scope="col">
                      <span class="sr-only">Show</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {index.paths.slice(0, 400).map((p) => (
                    <tr key={p.path} class={records?.path === p.path ? 'is-selected' : ''}>
                      <td>
                        <code>{p.path}</code>
                      </td>
                      <td>{many(p.count)}</td>
                      <td>
                        <button type="button" class="button button-small" disabled={!!busy} onClick={() => choose(p.path)} aria-label={`Show each ${p.path}`}>
                          Show each
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div class="xj-out">
              {records && (
                <>
                  <div class="xj-bar">
                    <button type="button" class="button button-small" disabled={at <= 0} onClick={() => setAt(at - 1)}>
                      Back
                    </button>
                    <label class="xj-field">
                      Record
                      <input
                        class="input xj-number"
                        type="number"
                        min={1}
                        max={total}
                        value={total ? at + 1 : 0}
                        onChange={(e) => setAt(Math.min(total - 1, Math.max(0, Number(e.currentTarget.value) - 1)))}
                      />
                    </label>
                    <span data-testid="xj-records">
                      of {many(total)}
                      {list ? ` that fit (number ${total ? many(number + 1) : '-'} in the file)` : ''}
                    </span>
                    <button type="button" class="button button-small" disabled={at >= total - 1} onClick={() => setAt(at + 1)}>
                      Next
                    </button>
                    <span class="xj-gap" />
                    <button type="button" class="button button-small" disabled={!total} onClick={() => keep(`record-${number + 1}.${index.kind === 'xml' ? 'xml' : 'json'}`, text)}>
                      Keep in the project
                    </button>
                  </div>
                  <div class="xj-bar">
                    <input
                      class="input input-mono xj-url"
                      type="text"
                      aria-label="Find records where"
                      placeholder={index.kind === 'xml' ? 'Find records where… price > 100 and @lang = "kn"' : 'Find records where… price > 100 and lang = "kn"'}
                      value={question}
                      onInput={(e) => setQuestion(e.currentTarget.value)}
                      onKeyDown={(e) => e.key === 'Enter' && search()}
                    />
                    <button type="button" class="button button-small" disabled={!!busy} onClick={search}>
                      Find
                    </button>
                  </div>
                  <div class="xj-bar">
                    <label class="xj-field">
                      Records in each file
                      <input class="input xj-number" type="number" min={1} value={each} onChange={(e) => setEach(Math.max(1, Number(e.currentTarget.value) || 1))} />
                    </label>
                    <button type="button" class="button button-small" disabled={!!busy || !total} onClick={() => split(list ?? undefined, each)}>
                      Split {list ? 'those found' : 'the file'}
                    </button>
                    {list && (
                      <button type="button" class="button button-small" disabled={!!busy || !total} onClick={() => split(list, Math.max(1, list.length))}>
                        Save those found as one file
                      </button>
                    )}
                  </div>
                </>
              )}
              {text && (
                <CodeEditor value={text.length > 2_000_000 ? `${text.slice(0, 2_000_000)}\n…` : text} language={index.kind === 'xml' ? 'xml' : 'json'} readOnly label="Record" testId="xj-record" />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
