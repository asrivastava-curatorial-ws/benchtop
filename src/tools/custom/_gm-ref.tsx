/** Phaser's reference beside the code, and the words the editor offers while one writes. */
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript, javascriptLanguage, tsxLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { xml } from '@codemirror/lang-xml';
import { indentUnit } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { firstOf, type Hit, isCall, type Member, type Reference, spread } from '../../lib/game/docs';
import { extOf, type GameFile } from '../../lib/game/project';

/* ------------------------------------------------------------------- while one writes -- */

/** Names under which the game's files are loaded: in scenes, and in the lists of the scene editor. */
export function keysOf(files: readonly GameFile[]): string[] {
  const all = new Set<string>();
  for (const f of files) {
    if (!f.text) continue;
    if (/\.[jt]sx?$/.test(f.path)) for (const m of f.text.matchAll(/\bload\s*\.\s*\w+\(\s*(["'`])([^"'`$]+)\1/g)) all.add(m[2]);
    else if (/\.json$/.test(f.path) && /"files"\s*:/.test(f.text)) for (const m of f.text.matchAll(/"key"\s*:\s*"([^"]+)"/g)) all.add(m[1]);
  }
  return [...all].sort();
}
const card = (m: Member) => () => {
  const el = document.createElement('div');
  el.className = 'gm-info';
  const how = document.createElement('code');
  how.textContent = m.how;
  el.append(how);
  const first = firstOf(m.text);
  if (first) {
    const p = document.createElement('p');
    p.textContent = first;
    el.append(p);
  }
  return el;
};
export function habits(ref: { current: Reference | null }, files: { current: readonly GameFile[] }): (name: string) => Extension {
  const words = (c: CompletionContext): CompletionResult | null => {
    const above = c.state.sliceDoc(Math.max(0, c.pos - 300_000), c.pos);
    const line = above.slice(above.lastIndexOf('\n') + 1);
    const text = /(["'`])([^"'`]*)$/.exec(line);
    // Inside a text: names of what is loaded, or the files there are to load.
    if (text && (line.slice(0, text.index).match(/["'`]/g)?.length ?? 0) % 2 === 0) {
      const lead = line.slice(0, text.index);
      const from = c.pos - text[2].length;
      if (/\bload\s*\.\s*\w+\([^)]*,\s*\[?\s*$/.test(lead))
        return {
          from,
          options: files.current.filter((f) => !/\.(?:[jt]sx?|scene)$/.test(f.path)).map((f) => ({ label: f.path.replace(/^(?:public|static)\//, ''), type: 'text' })),
          validFor: /^[^"'`]*$/,
        };
      if (/\b(?:add|make|sound|physics\.add|matter\.add|anims)\s*\.\s*\w+\(|\bset(?:Texture|Frame)\(|\btexture\s*:|\bkey\s*:/.test(lead))
        return { from, options: keysOf(files.current).map((k) => ({ label: k, type: 'constant' })), validFor: /^[^"'`]*$/ };
      return null;
    }
    const a = ref.current?.after(above);
    if (!a) return null;
    return {
      from: c.pos - (above.length - a.from),
      options: a.list.map((m): Completion => ({ label: m.name, type: isCall(m) ? 'method' : /^(?:class|namespace|type|enum|interface)$/.test(m.how) ? 'class' : 'property', info: card(m) })),
      validFor: /^[\w$]*$/,
    };
  };
  const common = [autocompletion({ activateOnTypingDelay: 60 }), EditorState.tabSize.of(2), indentUnit.of('  ')];
  return (name) => {
    const ext = extOf(name);
    if (/^(?:[cm]?js|jsx|tsx?)$/.test(ext)) {
      const ts = ext.startsWith('ts');
      return [
        ...common,
        javascript({ typescript: ts, jsx: ext.endsWith('x') }),
        // One of them is the language of this file; the others are never asked.
        javascriptLanguage.data.of({ autocomplete: words }),
        typescriptLanguage.data.of({ autocomplete: words }),
        tsxLanguage.data.of({ autocomplete: words }),
      ];
    }
    const other =
      ext === 'json' || ext === 'scene' || ext === 'components'
        ? json()
        : ext === 'css'
          ? css()
          : /^html?$/.test(ext)
            ? html()
            : /^(?:svg|xml|fnt|tmx)$/.test(ext)
              ? xml()
              : ext === 'md'
                ? markdown()
                : [];
    return [...common, other];
  };
}

/* ------------------------------------------------------------------------ the reference -- */

const BEGIN: readonly (readonly [string, string])[] = [
  ['Phaser.Scene', 'A scene: this.add, this.load, this.input and the others are parts of it'],
  ['Phaser.Loader.LoaderPlugin', 'this.load: pictures, sounds, letters and data'],
  ['Phaser.GameObjects.GameObjectFactory', 'this.add: pictures, texts, shapes, particles'],
  ['Phaser.GameObjects.Sprite', 'A picture that can be animated'],
  ['Phaser.GameObjects.Text', 'Written words'],
  ['Phaser.GameObjects.Graphics', 'Drawing with lines and fills'],
  ['Phaser.Physics.Arcade.Factory', 'this.physics.add: things that fall, bounce and touch'],
  ['Phaser.Physics.Arcade.Body', 'The body of a thing: speed, gravity, size'],
  ['Phaser.Physics.Matter.Factory', 'this.matter.add: physics with real shapes and joints'],
  ['Phaser.Input.InputPlugin', 'this.input: mouse and touch'],
  ['Phaser.Input.Keyboard.KeyboardPlugin', 'this.input.keyboard: keys'],
  ['Phaser.Tweens.TweenManager', 'this.tweens: movement from one state to another'],
  ['Phaser.Animations.AnimationManager', 'this.anims: pictures one after the other'],
  ['Phaser.Cameras.Scene2D.Camera', 'this.cameras.main: scrolling, zoom, fading'],
  ['Phaser.Time.Clock', 'this.time: something later, or again and again'],
  ['Phaser.Sound.WebAudioSoundManager', 'this.sound: music and noises'],
  ['Phaser.Math', 'Random numbers, distances, angles'],
  ['Phaser.Types.Core.GameConfig', 'What new Phaser.Game({ … }) is told'],
];
const short = (name: string): string => name.replace(/^Phaser\./, '');

/** Text of the reference: paragraphs, code between ``` or `, and what the arguments are. */
function Said({ text }: { text: string }) {
  const at = text.search(/^@/m);
  const main = (at < 0 ? text : text.slice(0, at)).trim();
  const tags = at < 0 ? [] : text.slice(at).split(/\n(?=@)/);
  const line = (t: string) => t.split(/(`[^`\n]+`)/).map((p, i) => (p.startsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p));
  return (
    <>
      {main.split(/(```[\s\S]*?```)/).flatMap((part, i) =>
        part.startsWith('```')
          ? [<pre key={i}>{part.replace(/^```\w*\n?|\n?```$/g, '')}</pre>]
          : part
              .split(/\n\s*\n/)
              .filter((p) => p.trim())
              .map((p, k) => (/^(?: {2,}|\t)/m.test(p) && /[{}();=]/.test(p) ? <pre key={`${i}-${k}`}>{p}</pre> : <p key={`${i}-${k}`}>{line(p)}</p>)),
      )}
      {tags.some((t) => /^@param\b/.test(t)) && (
        <dl class="gm-args">
          {tags
            .filter((t) => /^@param\b/.test(t))
            .map((t, i) => {
              const m = /^@param\s+(\S+)\s*([\s\S]*)$/.exec(t);
              return (
                <div key={i}>
                  <dt>{m?.[1]}</dt>
                  <dd>{line(m?.[2] ?? '')}</dd>
                </div>
              );
            })}
        </dl>
      )}
      {tags
        .filter((t) => /^@returns?\s+\S/.test(t))
        .map((t, i) => (
          <p key={i}>Gives: {line(t.replace(/^@returns?\s+/, ''))}</p>
        ))}
    </>
  );
}

export interface Place {
  readonly type: string;
  readonly member?: string;
}
export function ReferenceView({
  reference,
  failed,
  question,
  onQuestion,
  place,
  onPlace,
}: {
  reference: Reference | null;
  failed: string;
  question: string;
  onQuestion: (q: string) => void;
  place: Place | null;
  onPlace: (p: Place | null) => void;
}) {
  const [all, setAll] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const hits = useMemo((): readonly Hit[] => (reference && question.trim() ? reference.find(question, 60) : []), [reference, question]);
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    const m = place?.member ? el.querySelector(`#${CSS.escape(`gm-m-${place.member}`)}`) : null;
    if (m) m.scrollIntoView({ block: 'start' });
    else el.scrollTop = 0;
  }, [place, reference]);
  if (failed) return <p class="tool-note dw-hint">{failed}</p>;
  if (!reference) return <p class="tool-loading">Reading Phaser’s reference…</p>;
  const type = place ? reference.type(place.type) : null;
  const known = (name: string) => reference.type(name) !== null;
  /** Names of classes lead there. */
  const linked = (text: string) =>
    text.split(/(Phaser(?:\.\w+)+)/).map((p, i) =>
      i % 2 && known(p) ? (
        <button key={i} type="button" class="cl-link" onClick={() => onPlace({ type: p })}>
          {short(p)}
        </button>
      ) : (
        p
      ),
    );
  const own = type ? type.members.filter((m) => all || !m.name.startsWith('_')) : [];
  const from = type ? reference.members(type.name).filter((m) => m.of !== type.name && m.name !== 'constructor' && !m.name.startsWith('_')) : [];
  const inside = place && type?.kind !== 'class' ? reference.inside(place.type) : [];
  return (
    <div class="gm-ref">
      <div class="gm-ref-find">
        <input
          class="input"
          type="search"
          aria-label="Look something up in Phaser"
          placeholder="Look up: sprite, setVelocityX, load.image…"
          value={question}
          onInput={(e) => {
            onQuestion(e.currentTarget.value);
            if (place) onPlace(null);
          }}
        />
        {place && (
          <button type="button" class="button button-small" onClick={() => onPlace(null)}>
            {question.trim() ? 'Back to what was found' : 'Back to the beginning'}
          </button>
        )}
        <span class="gm-ref-version">Phaser {reference.version}</span>
      </div>
      <div class="gm-ref-page" ref={page} data-testid="reference">
        {place ? (
          <article>
            <h2>{short(place.type)}</h2>
            {type?.above && <p class="gm-above">Has everything of {linked(type.above)} too.</p>}
            {type?.text && <Said text={type.text} />}
            {inside.length > 0 && (
              <ul class="gm-inside">
                {inside.map((t) => (
                  <li key={t.name}>
                    <button type="button" class="cl-link" onClick={() => onPlace({ type: t.name })}>
                      {t.name.slice(place.type.length + 1)}
                    </button>{' '}
                    {firstOf(t.text)}
                  </li>
                ))}
              </ul>
            )}
            {own.map((m, i) => (
              <section key={`${m.name}-${i}`} id={`gm-m-${m.name}`} class={place.member === m.name ? 'is-at' : undefined}>
                <h3>{m.name}</h3>
                <pre class="gm-how">{linked(spread(m.how))}</pre>
                <Said text={m.text} />
              </section>
            ))}
            {!all && type?.members.some((m) => m.name.startsWith('_')) && (
              <button type="button" class="button button-small" onClick={() => setAll(true)}>
                Show the inner parts too
              </button>
            )}
            {from.length > 0 && (
              <section>
                <h3>From {short(type?.above ?? '')}</h3>
                <p class="gm-from">
                  {from.map((m) => (
                    <button key={m.name} type="button" class="cl-link" onClick={() => onPlace({ type: m.of, member: m.name })}>
                      {m.name}
                    </button>
                  ))}
                </p>
              </section>
            )}
          </article>
        ) : question.trim() ? (
          hits.length ? (
            <ul class="gm-hits">
              {hits.map((h, i) => (
                <li key={i}>
                  <button type="button" class="dw-starter" onClick={() => onPlace({ type: h.type, ...(h.member ? { member: h.member } : {}) })}>
                    <strong>{h.member ?? short(h.type)}</strong>
                    <span>
                      {h.member ? `${short(h.type)}: ` : ''}
                      {firstOf(h.text) || h.how}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p class="tool-note">Nothing by this name. One word is often enough: tween, gravity, pointer.</p>
          )
        ) : (
          <ul class="gm-hits">
            {BEGIN.filter(([n]) => known(n) || reference.inside(n).length).map(([n, what]) => (
              <li key={n}>
                <button type="button" class="dw-starter" onClick={() => onPlace({ type: n })}>
                  <strong>{short(n)}</strong>
                  <span>{what}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
