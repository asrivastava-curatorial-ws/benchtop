/** RSS Studio: looks a feed over, and writes it anew without its mistakes. */
import { EditorView } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { checkFeed, type Level } from '../../lib/rss/check';
import { addressOf } from '../../lib/rss/find';
import { parseFeed } from '../../lib/rss/read';
import { newWritten, toAtom, toJsonFeed, toRss } from '../../lib/rss/write';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt } from '../../ui/toast';
import type { Rss } from './_rs-state';
import { fetchPage } from './rss-studio';

const EXAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Science Centre News</title>
    <link>www.science-centre.example</link>
    <description>What is on at the centre</description>
    <item>
      <title>Night sky watching & telescope making</title>
      <link>https://science-centre.example/night</link>
      <pubDate>2026-12-26</pubDate>
      <author>Asha Rao</author>
      <description><p>Bring a jacket.</p></description>
    </item>
  </channel>
</rss>
`;

const WORDS: Record<Level, string> = { error: 'Mistake', warning: 'Better', note: 'Note' };

export function CheckView({ rss }: { rss: Rss }) {
  const [text, setText] = useState(rss.checked?.text ?? '');
  const [name, setName] = useState(rss.checked?.name ?? '');
  const [from, setFrom] = useState<{ url?: string; type?: string }>({ url: rss.checked?.url, type: rss.checked?.type });
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const view = useRef<EditorView | null>(null);
  useEffect(() => {
    if (!rss.checked) return;
    setText(rss.checked.text);
    setName(rss.checked.name);
    setFrom({ url: rss.checked.url, type: rss.checked.type });
  }, [rss.checked]);
  const report = useMemo(() => (text.trim() ? checkFeed(text, from) : null), [text, from]);
  const counts = (level: Level) => report?.findings.filter((f) => f.level === level).length ?? 0;
  const go = (offset: number) => {
    const v = view.current;
    if (!v) return;
    const at = Math.min(offset, v.state.doc.length);
    v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    v.focus();
  };
  const load = () =>
    void attempt(async () => {
      const url = addressOf(typed);
      if (!url) throw new Error('Type the address of a feed.');
      setBusy(true);
      try {
        const got = await fetchPage(url);
        if (got.status > 299) throw new Error(`The site answered HTTP ${got.status}.`);
        setText(got.text);
        setName(new URL(got.url).hostname);
        setFrom({ url: got.url, type: got.kind });
      } finally {
        setBusy(false);
      }
    });
  const anew = (kind: 'xml' | 'atom' | 'json') =>
    void attempt(async () => {
      const f = parseFeed(text, from.url ?? '');
      const w = newWritten({
        title: f.title,
        link: f.link,
        description: f.description,
        image: f.image,
        language: /<language>\s*([\w-]+)/.exec(text)?.[1] ?? '',
        items: f.items.map((i) => ({ ...i })),
      });
      const out = kind === 'xml' ? toRss(w, { self: from.url }) : kind === 'atom' ? toAtom(w, { self: from.url }) : toJsonFeed(w, { self: from.url });
      await saveFile(
        `${(name || 'feed').replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/\.(xml|rss|atom|json)$/i, '')}.${kind === 'xml' ? 'rss.xml' : kind === 'atom' ? 'atom.xml' : 'json'}`,
        out,
        kind === 'json' ? 'application/feed+json' : 'application/xml',
      );
    });
  return (
    <div class="rs-check">
      <form
        class="rs-row"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <button
          type="button"
          class="button"
          onClick={() =>
            void attempt(async () => {
              const f = await pickFile('.xml,.rss,.atom,.json,.rdf');
              if (!f) return;
              setText(await readTextFile(f));
              setName(f.name);
              setFrom({});
            })
          }
        >
          Open a file
        </button>
        <label class="rs-grow">
          Or its address
          <input class="input" value={typed} placeholder="https://example.org/feed" onInput={(e) => setTyped(e.currentTarget.value)} />
        </label>
        <button type="submit" class="button" disabled={busy}>
          {busy ? 'Fetching…' : 'Fetch'}
        </button>
        {!text.trim() && (
          <button
            type="button"
            class="button"
            onClick={() => {
              setText(EXAMPLE);
              setName('example');
              setFrom({});
            }}
          >
            Example
          </button>
        )}
      </form>
      <div class="rs-check-two">
        <CodeEditor value={text} onChange={setText} language="xml" label="The feed" viewRef={view} testId="rs-check-text" />
        <div class="rs-findings">
          {report ? (
            <>
              <p class="rs-verdict" role="status" data-testid="rs-verdict">
                <strong>{report.version || 'Not a feed'}</strong>
                {report.kind !== 'unknown' && `, ${report.items} item${report.items === 1 ? '' : 's'}`}
                {report.podcast && ', a podcast'}. {counts('error') ? `${counts('error')} mistake${counts('error') === 1 ? '' : 's'}.` : 'No mistakes.'}
              </p>
              <ul>
                {report.findings.map((f) => (
                  <li key={`${f.offset} ${f.message}`} class={`is-${f.level}`}>
                    <button type="button" onClick={() => go(f.offset)}>
                      <span class="rs-level">{WORDS[f.level]}</span>
                      <span>
                        {f.message} <span class="is-muted">{`Line ${f.line}${f.times > 1 ? `, and ${f.times - 1} more like it` : ''}`}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {report.kind !== 'unknown' && report.items > 0 && (
                <div class="rs-row">
                  <span>Write it anew, without these mistakes:</span>
                  <button type="button" class="button button-small" onClick={() => anew('xml')}>
                    RSS
                  </button>
                  <button type="button" class="button button-small" onClick={() => anew('atom')}>
                    Atom
                  </button>
                  <button type="button" class="button button-small" onClick={() => anew('json')}>
                    JSON Feed
                  </button>
                </div>
              )}
            </>
          ) : (
            <p class="is-muted">
              Paste a feed, open one or give its address. It is held against the rules of RSS, Atom, JSON Feed and Apple Podcasts, and each mistake comes with what to do about it.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
