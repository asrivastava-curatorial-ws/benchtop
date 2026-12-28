/** Font Studio's pages for rules (ligatures, alternates, forms) and for looking at the finished font. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Checked, checkRules } from '../../lib/font/engine';
import { conjuncts, languages, READY, rulesFromNames, withFeature } from '../../lib/font/features';
import { byCode } from '../../lib/font/model';
import { fitting, TEXTS } from '../../lib/font/samples';
import { CodeEditor } from '../../ui/CodeEditor';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import type { Desk } from './_ft-state';
import { Check, Num, Splitter } from './_studio';

/** What programs call the features, for people. */
const NAMES: Readonly<Record<string, string>> = {
  aalt: 'All alternates',
  akhn: 'Conjuncts',
  blwf: 'Forms below',
  blwm: 'Marks below',
  abvm: 'Marks above',
  abvs: 'Signs above',
  blws: 'Signs below',
  calt: 'Alternates by their neighbours',
  case: 'With capitals',
  ccmp: 'Composing',
  cjct: 'Conjuncts',
  clig: 'Ligatures by neighbours',
  cpsp: 'Capital spacing',
  cswh: 'Swashes by neighbours',
  c2sc: 'Capitals to small capitals',
  dist: 'Distances',
  dlig: 'Rare ligatures',
  dnom: 'Denominators',
  fina: 'Ends of words',
  frac: 'Fractions',
  haln: 'Halant forms',
  half: 'Half forms',
  hist: 'Historical forms',
  init: 'Beginnings of words',
  kern: 'Distances',
  liga: 'Ligatures',
  lnum: 'Lining figures',
  locl: 'Forms for a language',
  mark: 'Marks on letters',
  medi: 'Middles of words',
  mkmk: 'Marks on marks',
  nukt: 'Nukta forms',
  numr: 'Numerators',
  onum: 'Old-style figures',
  ordn: 'Ordinals',
  pnum: 'Figures of their own widths',
  pres: 'Forms before the base',
  psts: 'Forms after the base',
  pstf: 'Forms after the base',
  rkrf: 'Rakar forms',
  rlig: 'Necessary ligatures',
  rphf: 'Reph',
  salt: 'Alternates',
  sinf: 'Scientific inferiors',
  smcp: 'Small capitals',
  subs: 'Subscripts',
  sups: 'Superscripts',
  swsh: 'Swashes',
  titl: 'For titles',
  tnum: 'Figures of one width',
  vatu: 'Vattu forms',
  zero: 'Nought with a stroke',
};
export const featureName = (t: string): string => {
  const [tag, ...rest] = t.split(' ');
  const set = /^ss(\d\d)$/.exec(tag);
  const variant = /^cv(\d\d)$/.exec(tag);
  return rest.join(' ') || NAMES[tag] || (set ? `Style set ${Number(set[1])}` : variant ? `Variant ${Number(variant[1])}` : tag);
};
/** Those a program always uses; people do not switch them. */
const ALWAYS = new Set('abvm abvs akhn blwf blwm blws ccmp cjct dist fina half haln init locl mark medi mkmk nukt pres pstf psts rclt rkrf rlig rphf rvrn vatu cfar aalt size'.split(' '));

export function RulesView({ desk }: { desk: Desk }) {
  const f = desk.font;
  const [state, setState] = useState<Checked | null>(null);
  const [side, setSide] = useState(330);
  const timer = useRef(0);
  useEffect(() => {
    clearTimeout(timer.current);
    let live = true;
    timer.current = window.setTimeout(() => {
      void checkRules(f).then(
        (r) => live && setState(r),
        (e) => live && setState({ error: String((e as Error).message ?? e), line: 0 }),
      );
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer.current);
    };
  }, [f.rules, f.order, f.pairs, f.groups]);
  const put = (tag: string, text: string) => desk.edit('Add rules', (x) => ({ ...x, rules: withFeature(x.rules, tag, text) }));
  const found = [...rulesFromNames(f), ...[conjuncts(f)].flatMap((c) => (c ? [c] : []))];
  return (
    <div class="ft-rules" style={{ '--side': `${side}px` }}>
      <div class="ft-middle">
        <div class="ft-bar">
          <span class={`ft-note${state?.error ? ' tone-bad' : ''}`} role="status">
            {state === null
              ? 'Checking…'
              : state.error
                ? `${state.line ? `Line ${state.line}: ` : 'In the distances or anchors: '}${state.error}`
                : f.rules.trim()
                  ? 'The rules are good.'
                  : 'No rules of your own yet.'}
          </span>
        </div>
        <div class="ft-code">
          <CodeEditor
            label="Rules of the font"
            value={f.rules}
            onChange={(rules) => desk.edit('Rules', (x) => ({ ...x, rules }), 'rules')}
            placeholder={'feature liga {\n  sub f i by f_i;\n} liga;'}
            errorLine={state?.error ? state.line || undefined : undefined}
            testId="ft-rules"
          />
        </div>
      </div>
      <Splitter label="Width of the settings" value={side} min={260} max={520} onChange={setSide} side="after" />
      <div class="ft-side">
        <section class="ft-sec">
          <h2>From the names of letters</h2>
          {found.length ? (
            found.map((r) => (
              <div key={r.tag} class="ft-rule-row">
                <span>
                  {r.about}{' '}
                  <small>
                    {r.tag}, {r.text.split('\n').length - 3} rules
                  </small>
                </span>
                <button type="button" class="button button-small" onClick={() => put(r.tag, r.text)}>
                  {f.rules.includes(`feature ${r.tag}`) ? 'Renew' : 'Add'}
                </button>
              </div>
            ))
          ) : (
            <p class="ft-hint">
              Name letters so that their use is plain, and the rules write themselves: f_i for a ligature, a.sc for a small capital, one.onum for an old-style figure, a.ss01 for a style set, a.alt for
              a second form.
            </p>
          )}
        </section>
        <section class="ft-sec">
          <h2>Ready to change</h2>
          <div class="ft-rule-row">
            <span>Scripts the font is for</span>
            <button
              type="button"
              class="button button-small"
              onClick={() => desk.edit('Scripts', (x) => ({ ...x, rules: `${languages(x)}\n${x.rules.replace(/^\s*languagesystem[^;]*;[ \t]*\n?/gm, '').trimStart()}` }))}
            >
              Add
            </button>
          </div>
          {READY.map((r) => (
            <div key={r.tag} class="ft-rule-row" title={r.about}>
              <span>{r.name}</span>
              <button
                type="button"
                class="button button-small"
                onClick={() => {
                  const text = r.make(f);
                  if (text) put(r.tag, text);
                  else notify(r.about, 'info');
                }}
              >
                Add
              </button>
            </div>
          ))}
        </section>
        {f.baseRules.length > 0 && (
          <section class="ft-sec">
            <h2>What the opened font does</h2>
            <p class="ft-hint">Its own rules stay; yours come after them.</p>
            <ul class="ft-tags">
              {f.baseRules.map((r) => (
                <li key={r} title={r}>
                  {featureName(r)}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section class="ft-sec">
          <h2>How rules are written</h2>
          <dl class="ft-help">
            <dt>sub f i by f_i;</dt>
            <dd>two letters become one</dd>
            <dt>sub a by a.alt;</dt>
            <dd>another form</dd>
            <dt>sub [A B C]' by [A.x B.x C.x];</dt>
            <dd>each of a list by its own; the marked ones change</dd>
            <dt>sub T h' by h.alt;</dt>
            <dd>only after T</dd>
            <dt>pos A V -40;</dt>
            <dd>a distance</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------- proof -- */

let faces = 0;
/** The font as the browser shows it: made when something has changed, and a moment has passed. */
export function useProof(desk: Desk): { family: string; busy: boolean; why: string; bytes: Uint8Array | null } {
  const [state, setState] = useState<{ family: string; busy: boolean; why: string; bytes: Uint8Array | null }>({ family: '', busy: true, why: '', bytes: null });
  const face = useRef<FontFace | null>(null);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(async () => {
      try {
        const bytes = await desk.file();
        if (!live) return;
        const family = `Font Studio ${++faces}`;
        const next = new FontFace(family, bytes.slice().buffer as ArrayBuffer);
        await next.load();
        if (!live) return;
        document.fonts.add(next);
        const old = face.current;
        face.current = next;
        setState({ family, busy: false, why: '', bytes });
        setTimeout(() => old && document.fonts.delete(old), 300);
      } catch (e) {
        if (live) setState((s) => ({ ...s, busy: false, why: String((e as Error).message ?? e) }));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [desk.font, desk.base]);
  useEffect(
    () => () => {
      if (face.current) document.fonts.delete(face.current);
    },
    [],
  );
  return state;
}
const SIZES = [72, 48, 36, 28, 22, 18, 15, 13, 11];
const WATER = 'Hamburgefonts 1234';

export function ProofView({ desk }: { desk: Desk }) {
  const f = desk.font;
  const proof = useProof(desk);
  const have = byCode(f);
  const samples = useMemo(() => fitting((c) => have.has(c)), [f.glyphs]);
  const [own, setOwn] = useState('');
  const [id, setId] = useState('');
  const [size, setSize] = useState(34);
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState<readonly string[]>([]);
  useEffect(() => {
    let live = true;
    void checkRules(f).then(
      (r) => live && setChecked(r.features ?? []),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [f.rules, f.order]);
  const tags = [...new Map([...f.baseRules, ...checked].map((r) => [r.split(' ')[0], r])).values()]
    .filter((r) => !ALWAYS.has(r.split(' ')[0]))
    .sort((a, b) => featureName(a).localeCompare(featureName(b)));
  const sample = samples.find((s) => s.id === id) ?? samples[0] ?? TEXTS[0];
  const text = own || sample.text;
  const settings =
    Object.entries(on)
      .map(([t, v]) => `"${t}" ${v ? 1 : 0}`)
      .join(', ') || 'normal';
  const missing = [...new Set([...text].filter((c) => c.trim() && !have.has(c.codePointAt(0) as number)))];
  const water = fitting((c) => have.has(c)).some((s) => s.id === 'en') ? WATER : text.slice(0, 26);
  const print = () =>
    attempt(async () => {
      if (!proof.bytes) throw new Error(proof.why || 'The font is still being made.');
      let binary = '';
      for (let i = 0; i < proof.bytes.length; i += 32768) binary += String.fromCharCode(...proof.bytes.subarray(i, i + 32768));
      const safe = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
      const letters = f.order
        .filter((n) => f.glyphs[n].codes.some((c) => c > 0x20))
        .slice(0, 1200)
        .map((n) => String.fromCodePoint(f.glyphs[n].codes.find((c) => c > 0x20) as number));
      printDocument(`<!doctype html><html><head><meta charset="utf-8"><title>${safe(f.info.family)} ${safe(f.info.style)}</title><style>
@font-face{font-family:proof;src:url(data:font/${f.baseKind === 'otf' ? 'otf' : 'ttf'};base64,${btoa(binary)})}
@page{size:A4;margin:14mm}body{font-family:proof;font-feature-settings:${settings};color:#000;margin:0}
h1{font-size:44pt;font-weight:400;margin:0 0 2mm}p{margin:0 0 5mm;line-height:1.35}small{font:8pt sans-serif;color:#555;display:block;margin:3mm 0 1mm}
div{display:flex;flex-wrap:wrap;gap:0}span{width:13mm;height:14mm;font-size:22pt;text-align:center;line-height:14mm;border:.2mm solid #ddd;margin:0 -.2mm -.2mm 0}section{break-before:page}
</style></head><body><h1>${safe(f.info.family)}</h1><small>${safe(f.info.style)}, version ${safe(f.info.version)}, ${f.order.length} letters</small>
${SIZES.slice(1)
  .map((s) => `<small>${s * 0.75} pt</small><p style="font-size:${s * 0.75}pt">${safe(s > 20 ? text.slice(0, Math.round(1500 / s)) : text)}</p>`)
  .join('')}
<section><small>All letters</small><div>${letters.map((c) => `<span>${/^\p{M}/u.test(c) ? '&#9676;' : ''}${safe(c)}</span>`).join('')}</div></section></body></html>`);
    });
  return (
    <div class="ft-proof">
      <div class="ft-bar">
        <select
          class="select"
          aria-label="Text"
          value={own ? '' : sample.id}
          onChange={(e) => {
            setId(e.currentTarget.value);
            setOwn('');
          }}
        >
          {own && <option value="">Own text</option>}
          {samples.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <Num label="Size" value={size} min={8} max={300} unit="px" onChange={setSize} />
        <button type="button" class="button button-small" onClick={print} disabled={!proof.bytes}>
          Print, or save as PDF…
        </button>
        <span class={`ft-note${proof.why ? ' tone-bad' : ''}`} role="status">
          {proof.why || (proof.busy ? 'Making the font…' : missing.length ? `Not in this font: ${missing.slice(0, 20).join(' ')}` : 'As programs show it.')}
        </span>
      </div>
      {tags.length > 0 && (
        <fieldset class="ft-features">
          <legend class="visually-hidden">Features</legend>
          {tags.map((r) => {
            const tag = r.split(' ')[0];
            const usual = ['kern', 'liga', 'calt', 'clig'].includes(tag);
            return <Check key={tag} label={featureName(r)} title={tag} on={on[tag] ?? usual} onChange={(v) => setOn((o) => ({ ...o, [tag]: v }))} />;
          })}
        </fieldset>
      )}
      <div class="ft-sheet" style={{ fontFamily: proof.family ? `"${proof.family}"` : 'inherit', fontFeatureSettings: settings, opacity: proof.busy ? 0.7 : 1 }}>
        <textarea
          class="ft-own"
          aria-label="Text to try: write here"
          spellcheck={false}
          value={text}
          style={{ fontSize: `${size}px` }}
          onInput={(e) => setOwn(e.currentTarget.value)}
          ref={(el) => {
            if (!el) return;
            el.style.height = '0';
            el.style.height = `${el.scrollHeight + 4}px`;
          }}
          data-testid="ft-own"
        />
        <div class="ft-water">
          {SIZES.map((s) => (
            <p key={s} style={{ fontSize: `${s}px` }}>
              <small>{s}</small>
              {water}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
