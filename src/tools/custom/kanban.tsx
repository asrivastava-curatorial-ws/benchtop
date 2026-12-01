/** A kanban board with work-in-progress limits, card details and a Pomodoro focus timer that logs time on cards. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface Card {
  readonly id: string;
  title: string;
  notes: string;
  priority: 'low' | 'medium' | 'high';
  due: string;
  tags: string;
  spent: number;
}

export interface Column {
  readonly id: string;
  title: string;
  limit: number;
  cards: Card[];
}

interface Board {
  title: string;
  columns: Column[];
}

const card = (title: string, priority: Card['priority'] = 'medium'): Card => ({ id: uid(), title, notes: '', priority, due: '', tags: '', spent: 0 });

function starter(): Board {
  return {
    title: 'My board',
    columns: [
      { id: uid(), title: 'To do', limit: 0, cards: [card('Plan the gallery refresh', 'high'), card('Order new labels')] },
      { id: uid(), title: 'Doing', limit: 3, cards: [card('Write exhibit text')] },
      { id: uid(), title: 'Done', limit: 0, cards: [] },
    ],
  };
}

const minutes = (ms: number): string => `${Math.floor(ms / 3_600_000) ? `${Math.floor(ms / 3_600_000)} h ` : ''}${Math.round((ms % 3_600_000) / 60_000)} min`;

/** Moves a card to another column at an index; returns a new board. */
export function moveCard(board: Board, cardId: string, toColumn: string, index = Number.POSITIVE_INFINITY): Board {
  const copy = structuredClone(board);
  let moving: Card | undefined;
  for (const c of copy.columns) {
    const i = c.cards.findIndex((k) => k.id === cardId);
    if (i !== -1) moving = c.cards.splice(i, 1)[0];
  }
  const target = copy.columns.find((c) => c.id === toColumn);
  if (moving && target) target.cards.splice(Math.min(index, target.cards.length), 0, moving);
  return copy;
}

function Kanban() {
  const [board, setBoard, ready] = useDocument<Board>('kanban-board', starter, (v) => (v && typeof v === 'object' && Array.isArray((v as Board).columns) ? (v as Board) : null));
  const [selected, setSelected] = useState('');
  const [over, setOver] = useState('');
  const [filter, setFilter] = useState('');
  const [focus, setFocus] = useState<{ cardId: string; until: number; kind: 'focus' | 'break' } | null>(null);
  const [now, setNow] = useState(Date.now());
  const drag = useRef('');
  useEffect(() => {
    if (!focus) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [focus]);
  useEffect(() => {
    if (!focus || now < focus.until) return;
    if (focus.kind === 'focus') {
      update((b) => {
        for (const c of b.columns) for (const k of c.cards) if (k.id === focus.cardId) k.spent += 25 * 60_000;
      });
      setFocus({ cardId: focus.cardId, until: Date.now() + 5 * 60_000, kind: 'break' });
    } else setFocus(null);
  }, [now, focus]);
  const update = (fn: (b: Board) => void): void =>
    setBoard((previous) => {
      const copy = structuredClone(previous);
      fn(copy);
      return copy;
    });
  const all = board.columns.flatMap((c) => c.cards.map((k) => ({ card: k, column: c })));
  const current = all.find((x) => x.card.id === selected);
  const matches = (k: Card): boolean => !filter.trim() || `${k.title} ${k.tags} ${k.notes}`.toLowerCase().includes(filter.trim().toLowerCase());
  const editCard = (patch: Partial<Card>): void =>
    update((b) => {
      for (const c of b.columns) for (const k of c.cards) if (k.id === selected) Object.assign(k, patch);
    });
  const exportMarkdown = async (): Promise<void> => {
    const md = `# ${board.title}\n\n${board.columns.map((c) => `## ${c.title}\n\n${c.cards.map((k) => `- [${c === board.columns[board.columns.length - 1] ? 'x' : ' '}] ${k.title}${k.due ? ` (due ${k.due})` : ''}${k.tags ? ` — ${k.tags}` : ''}`).join('\n') || '_empty_'}\n`).join('\n')}`;
    await saveFile('board.md', md, 'text/markdown');
  };
  const importJson = async (): Promise<void> => {
    const file = await pickFile('.json');
    if (!file) return;
    const data = JSON.parse(await file.text()) as Board;
    if (Array.isArray(data.columns)) setBoard(data);
  };
  if (!ready) return <p class="ws-muted">Opening your board…</p>;
  const left = focus ? Math.max(0, focus.until - now) : 0;
  return (
    <section class="ws-main" data-testid="kanban">
      <div class="ws-toolbar">
        <input
          class="ws-title"
          style={{ maxWidth: '22rem' }}
          value={board.title}
          onInput={(e) =>
            update((b) => {
              b.title = e.currentTarget.value;
            })
          }
          aria-label="Board name"
        />
        <input type="search" placeholder="Filter cards" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} aria-label="Filter cards" />
        <span class="grow" />
        <button
          type="button"
          class="button button-small"
          data-testid="kanban-add-column"
          onClick={() =>
            update((b) => {
              b.columns.push({ id: uid(), title: 'New column', limit: 0, cards: [] });
            })
          }
        >
          Add column
        </button>
        <button type="button" class="button button-small" onClick={() => void exportMarkdown()}>
          Export Markdown
        </button>
        <button type="button" class="button button-small" onClick={() => void saveFile('board.json', JSON.stringify(board, null, 2), 'application/json')}>
          Save .json
        </button>
        <button type="button" class="button button-small" onClick={() => void importJson()}>
          Open .json
        </button>
      </div>
      {focus && (
        <p class={`tool-note${focus.kind === 'break' ? '' : ' is-warning'}`} data-testid="kanban-focus">
          {focus.kind === 'focus' ? 'Focus' : 'Break'}: {String(Math.floor(left / 60_000)).padStart(2, '0')}:{String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')} —{' '}
          {all.find((x) => x.card.id === focus.cardId)?.card.title}{' '}
          <button type="button" class="button button-small button-quiet" onClick={() => setFocus(null)}>
            Stop
          </button>
        </p>
      )}
      <div class="ws-columns">
        {board.columns.map((column, ci) => {
          const overLimit = column.limit > 0 && column.cards.length > column.limit;
          return (
            <div
              key={column.id}
              class={`ws-column${over === column.id ? ' is-over' : ''}`}
              data-testid="kanban-column"
              onDragOver={(e) => {
                e.preventDefault();
                setOver(column.id);
              }}
              onDragLeave={() => setOver('')}
              onDrop={(e) => {
                e.preventDefault();
                setOver('');
                if (drag.current) setBoard(moveCard(board, drag.current, column.id));
              }}
            >
              <h4>
                <input
                  value={column.title}
                  onInput={(e) =>
                    update((b) => {
                      (b.columns[ci] as Column).title = e.currentTarget.value;
                    })
                  }
                  aria-label="Column name"
                  style={{ flex: 1, minWidth: 0 }}
                />
                <span class={`ws-pill${overLimit ? ' is-bad' : ''}`} title="Cards (work-in-progress limit)">
                  {column.cards.length}
                  {column.limit ? `/${column.limit}` : ''}
                </span>
              </h4>
              {column.cards.filter(matches).map((k) => (
                <div
                  key={k.id}
                  class="ws-card"
                  data-tone={k.priority}
                  draggable
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: cards are picked and moved between columns with the keyboard
                  tabIndex={0}
                  data-testid="kanban-card"
                  onDragStart={() => {
                    drag.current = k.id;
                  }}
                  onClick={() => setSelected(k.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      const target = board.columns[ci + (e.key === 'ArrowRight' ? 1 : -1)];
                      if (target) setBoard(moveCard(board, k.id, target.id));
                    }
                    if (e.key === 'Enter') setSelected(k.id);
                  }}
                  style={selected === k.id ? { outline: '2px solid var(--focus)' } : undefined}
                >
                  {k.title}
                  {(k.due || k.tags || k.spent > 0) && <span class="ws-muted">{[k.due && `due ${k.due}`, k.tags, k.spent > 0 && `⏱ ${minutes(k.spent)}`].filter(Boolean).join(' · ')}</span>}
                </div>
              ))}
              <button
                type="button"
                class="button button-small button-quiet"
                data-testid="kanban-add-card"
                onClick={() => {
                  const k = card('New card');
                  update((b) => {
                    (b.columns[ci] as Column).cards.push(k);
                  });
                  setSelected(k.id);
                }}
              >
                + Card
              </button>
            </div>
          );
        })}
      </div>
      {current && (
        <div class="ws-side" data-testid="kanban-details">
          <input class="ws-title" value={current.card.title} onInput={(e) => editCard({ title: e.currentTarget.value })} aria-label="Card title" />
          <div class="ws-grid2">
            <label>
              Priority{' '}
              <select value={current.card.priority} onChange={(e) => editCard({ priority: e.currentTarget.value as Card['priority'] })}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
            <label>
              Due <input type="date" value={current.card.due} onInput={(e) => editCard({ due: e.currentTarget.value })} />
            </label>
            <label>
              Tags <input value={current.card.tags} onInput={(e) => editCard({ tags: e.currentTarget.value })} placeholder="design, print" />
            </label>
            <label>
              Column limit{' '}
              <input
                type="number"
                min={0}
                value={current.column.limit}
                onInput={(e) =>
                  update((b) => {
                    (b.columns.find((c) => c.id === current.column.id) as Column).limit = Number(e.currentTarget.value) || 0;
                  })
                }
              />
            </label>
          </div>
          <textarea class="ws-text" style={{ minHeight: '100px' }} value={current.card.notes} onInput={(e) => editCard({ notes: e.currentTarget.value })} placeholder="Notes" aria-label="Card notes" />
          <div class="ws-toolbar">
            <button type="button" class="button button-small" data-testid="kanban-focus-start" onClick={() => setFocus({ cardId: current.card.id, until: Date.now() + 25 * 60_000, kind: 'focus' })}>
              Focus 25 min on this card
            </button>
            <span class="ws-muted">Time logged: {minutes(current.card.spent)}</span>
            <span class="grow" />
            <Sure
              class="button button-small button-quiet"
              sure="Delete this card?"
              onConfirm={() => {
                update((b) => {
                  for (const c of b.columns) c.cards = c.cards.filter((k) => k.id !== current.card.id);
                });
                setSelected('');
              }}
            >
              Delete card
            </Sure>
          </div>
        </div>
      )}
      <p class="ws-muted">Drag cards between columns, or select one and press ← or →. The board is saved on this computer.</p>
    </section>
  );
}

export default defineWorkspaceTool(Kanban);
