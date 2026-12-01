/** Flashcards with spaced repetition (SM-2): decks, study sessions that show what is due, and CSV/TSV import and export (Anki-compatible text). */
import { useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface Card {
  readonly id: string;
  front: string;
  back: string;
  /** SM-2 state. */
  ease: number;
  interval: number;
  reps: number;
  due: number;
  lapses: number;
}
export interface Deck {
  readonly id: string;
  name: string;
  cards: Card[];
}

const DAY = 86400000;
export const newCard = (front: string, back: string, now = Date.now()): Card => ({ id: uid(), front, back, ease: 2.5, interval: 0, reps: 0, due: now, lapses: 0 });

/** SM-2: grade 0–5 (we use 1 again, 3 hard, 4 good, 5 easy). */
export function review(c: Card, grade: number, now = Date.now()): Card {
  if (grade < 3) return { ...c, reps: 0, interval: 0, lapses: c.lapses + 1, ease: Math.max(1.3, c.ease - 0.2), due: now + 10 * 60000 };
  const ease = Math.max(1.3, c.ease + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)));
  const interval = c.reps === 0 ? 1 : c.reps === 1 ? (grade === 5 ? 4 : 3) : Math.round(c.interval * ease * (grade === 3 ? 0.8 : grade === 5 ? 1.3 : 1));
  return { ...c, ease, interval, reps: c.reps + 1, due: now + interval * DAY };
}

export function parseCards(text: string): [string, string][] {
  const sep = text.includes('\t') ? '\t' : text.includes(';') && !text.includes(',') ? ';' : ',';
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const at = l.indexOf(sep);
      return at < 0
        ? [l, '']
        : [
            l.slice(0, at).trim().replace(/^"|"$/g, ''),
            l
              .slice(at + 1)
              .trim()
              .replace(/^"|"$/g, ''),
          ];
    });
}

const STARTER: Deck[] = [
  {
    id: 'd1',
    name: 'Physics units',
    cards: [
      ['SI unit of force', 'newton (N) = kg·m/s²'],
      ['SI unit of power', 'watt (W) = J/s'],
      ['SI unit of pressure', 'pascal (Pa) = N/m²'],
      ['SI unit of charge', 'coulomb (C) = A·s'],
      ['Speed of light in vacuum', '299 792 458 m/s'],
    ].map(([f, b]) => newCard(f as string, b as string)),
  },
];

function Flashcards() {
  const [decks, setDecks, ready] = useDocument<Deck[]>(
    'flashcards',
    () => STARTER,
    (v) => (Array.isArray(v) ? (v as Deck[]) : null),
  );
  const [deckId, setDeckId] = useState('d1');
  const [studying, setStudying] = useState(false);
  const [shown, setShown] = useState(false);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [now, setNow] = useState(Date.now());
  const deck = decks.find((d) => d.id === deckId) ?? decks[0];
  const due = useMemo(() => (deck ? deck.cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due) : []), [deck, now]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const setDeck = (patch: Partial<Deck>) => deck && setDecks(decks.map((d) => (d.id === deck.id ? { ...d, ...patch } : d)));
  const current = due[0];
  const grade = (g: number) => {
    if (!deck || !current) return;
    setDeck({ cards: deck.cards.map((c) => (c.id === current.id ? review(c, g) : c)) });
    setShown(false);
    setNow(Date.now());
  };
  const nextDue = deck?.cards.reduce((m, c) => Math.min(m, c.due), Infinity) ?? Infinity;
  return (
    <section class="ws" data-testid="flashcards">
      <aside class="ws-side">
        <ul class="ws-tree">
          {decks.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                class={d.id === deck?.id ? 'is-active' : ''}
                onClick={() => {
                  setDeckId(d.id);
                  setStudying(false);
                }}
              >
                {d.name}{' '}
                <span class="ws-muted">
                  {d.cards.filter((c) => c.due <= now).length} due · {d.cards.length}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          class="button button-small"
          onClick={() => {
            const d = { id: uid(), name: `Deck ${decks.length + 1}`, cards: [] };
            setDecks([...decks, d]);
            setDeckId(d.id);
          }}
        >
          New deck
        </button>
      </aside>
      <div class="ws-main">
        {deck && (
          <>
            <div class="ws-toolbar">
              <input class="ws-title grow" value={deck.name} aria-label="Deck name" onInput={(e) => setDeck({ name: e.currentTarget.value })} />
              <button
                type="button"
                class="button button-primary"
                disabled={!due.length}
                data-testid="fc-study"
                onClick={() => {
                  setNow(Date.now());
                  setStudying(true);
                  setShown(false);
                }}
              >
                Study {due.length} due
              </button>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() =>
                  void pickFile('.csv,.tsv,.txt').then(async (f) => {
                    if (f) setDeck({ cards: [...deck.cards, ...parseCards(await f.text()).map(([a, b]) => newCard(a, b))] });
                  })
                }
              >
                Import CSV/TSV
              </button>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => void saveFile(`${deck.name}.tsv`, deck.cards.map((c) => `${c.front.replace(/\t/g, ' ')}\t${c.back.replace(/\t/g, ' ')}`).join('\n'), 'text/tab-separated-values')}
              >
                Export TSV
              </button>
              <Sure
                class="button button-small button-quiet"
                sure="Delete this deck?"
                onConfirm={() => {
                  setDecks(decks.filter((d) => d.id !== deck.id));
                  setDeckId(decks[0]?.id ?? '');
                }}
              >
                Delete deck
              </Sure>
            </div>
            {studying && current ? (
              <div class="fc-card" data-testid="fc-card">
                <p class="fc-front">{current.front}</p>
                {shown ? (
                  <>
                    <p class="fc-back">{current.back}</p>
                    <div class="ws-toolbar">
                      <button type="button" class="button" onClick={() => grade(1)}>
                        Again
                      </button>
                      <button type="button" class="button" onClick={() => grade(3)}>
                        Hard
                      </button>
                      <button type="button" class="button button-primary" onClick={() => grade(4)} data-testid="fc-good">
                        Good
                      </button>
                      <button type="button" class="button" onClick={() => grade(5)}>
                        Easy
                      </button>
                    </div>
                  </>
                ) : (
                  <button type="button" class="button button-primary" onClick={() => setShown(true)} data-testid="fc-show">
                    Show answer
                  </button>
                )}
                <p class="ws-muted">{due.length} left in this session</p>
              </div>
            ) : studying ? (
              <p class="tool-note">Done for now. {Number.isFinite(nextDue) ? `Next card due ${new Date(nextDue).toLocaleString()}.` : ''}</p>
            ) : null}
            <form
              class="ws-toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                if (!front.trim()) return;
                setDeck({ cards: [...deck.cards, newCard(front.trim(), back.trim())] });
                setFront('');
                setBack('');
              }}
            >
              <input class="grow" value={front} placeholder="Front (question)" aria-label="Front" onInput={(e) => setFront(e.currentTarget.value)} />
              <input class="grow" value={back} placeholder="Back (answer)" aria-label="Back" onInput={(e) => setBack(e.currentTarget.value)} />
              <button type="submit" class="button button-small">
                Add card
              </button>
            </form>
            <table class="ws-table">
              <thead>
                <tr>
                  <th>Front</th>
                  <th>Back</th>
                  <th>Next review</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {deck.cards.map((c) => (
                  <tr key={c.id}>
                    <td>{c.front}</td>
                    <td>{c.back}</td>
                    <td class="ws-muted">{c.due <= now ? 'due' : `in ${Math.max(1, Math.round((c.due - now) / DAY))} d`}</td>
                    <td>
                      <button type="button" class="button button-small button-quiet" aria-label="Delete card" onClick={() => setDeck({ cards: deck.cards.filter((x) => x.id !== c.id) })}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}

export default defineWorkspaceTool(Flashcards);
