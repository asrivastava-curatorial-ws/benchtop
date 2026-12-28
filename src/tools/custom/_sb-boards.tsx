/** All panels at a glance, scene by scene: order, copy, part and join. */
import { useState } from 'preact/hooks';
import {
  addPanels,
  addScene,
  type Board,
  joinScene,
  joinShot,
  movePanels,
  moveScene,
  newPanel,
  panelLabel,
  partScene,
  partShot,
  placesOf,
  removePanels,
  sceneNumber,
  wideOf,
} from '../../lib/storyboard/model';
import { minutes } from '../../lib/storyboard/time';
import { Thumb } from './_sb-parts';
import type { Desk } from './_sb-state';

/** Things one does with the chosen panels, for menus, keys and buttons. */
export function handsOf(desk: Desk) {
  const last = () => placesOf(desk.board).findLast((p) => desk.chosen.has(p.panel.id))?.panel.id ?? desk.at;
  const go = (name: string, change: (b: Board) => Board, show: string) => {
    desk.edit(name, change);
    desk.show(show);
  };
  return {
    panel: () => {
      const p = newPanel(wideOf(desk.board));
      go('New panel', (b) => addPanels(b, last(), [p], 'panel'), p.id);
    },
    shot: () => {
      const p = newPanel(wideOf(desk.board));
      go('New shot', (b) => addPanels(b, last(), [p], 'shot'), p.id);
    },
    scene: () => {
      const at = desk.place.sceneAt;
      desk.edit('New scene', (b) => addScene(b, last()));
      const made = desk.board.scenes[at + 1]?.shots[0]?.panels[0];
      if (made) desk.show(made.id);
    },
    twice: () => {
      desk.copyPanels();
      const list = desk.shelf;
      if (list.length) go(list.length > 1 ? 'Duplicate panels' : 'Duplicate the panel', (b) => addPanels(b, last(), list, 'panel'), list[0].id);
    },
    copy: () => desk.copyPanels(),
    cut: () => {
      desk.copyPanels();
      desk.edit('Cut', (b) => removePanels(b, desk.chosen));
    },
    paste: () => {
      const list = desk.shelf;
      if (list.length) go('Paste', (b) => addPanels(b, last(), list, 'panel'), list[0].id);
    },
    remove: () => desk.edit(desk.chosen.size > 1 ? 'Remove panels' : 'Remove the panel', (b) => removePanels(b, desk.chosen)),
    part: () => desk.edit('A shot begins here', (b) => partShot(b, desk.at)),
    join: () => desk.edit('Join with the shot before', (b) => joinShot(b, desk.at)),
    partScene: () => desk.edit('A scene begins here', (b) => partScene(b, desk.at)),
    joinScene: () => desk.edit('Join with the scene before', (b) => joinScene(b, desk.at)),
    all: () => {
      desk.chosen = new Set(placesOf(desk.board).map((p) => p.panel.id));
      desk.tell();
    },
  };
}

export function BoardsView({ desk, onDraw }: { desk: Desk; onDraw: () => void }) {
  const { board } = desk;
  const [size, setSize] = useState(200);
  const [drop, setDrop] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const hands = handsOf(desk);
  const list = placesOf(board);
  const at = desk.place;
  const button = (name: string, run: () => void, off = false) => (
    <button type="button" class="button button-small" disabled={off} onClick={run}>
      {name}
    </button>
  );
  return (
    <div class="sb-boards">
      <div class="es-bar">
        {button('New panel', hands.panel)}
        {button('New shot', hands.shot)}
        {button('New scene', hands.scene)}
        {button('Duplicate', hands.twice)}
        {button('Shot begins here', hands.part, !at.panelAt)}
        {button('Join with the shot before', hands.join, !at.shotAt)}
        {button('Scene begins here', hands.partScene, !at.shotAt && !at.panelAt)}
        {button('Remove', hands.remove)}
        <span class="is-gap" />
        <label class="sb-scale">
          <span class="visually-hidden">Size of the pictures</span>
          <input type="range" min={110} max={420} value={size} onInput={(e) => setSize(Number(e.currentTarget.value))} />
        </label>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
      <section class="sb-all" aria-label="All panels" tabIndex={0}>
        {board.scenes.map((s, i) => {
          const own = list.filter((p) => p.scene.id === s.id);
          return (
            <section key={s.id} class="sb-scene" aria-label={`Scene ${sceneNumber(s, i)}`}>
              <header>
                <b>{sceneNumber(s, i)}</b>
                <input
                  class="input"
                  aria-label={`Heading of scene ${sceneNumber(s, i)}`}
                  placeholder="INT. PLACE - DAY"
                  value={s.heading}
                  onInput={(e) => {
                    const v = e.currentTarget.value;
                    desk.edit('Heading', (b) => ({ ...b, scenes: b.scenes.map((x) => (x.id === s.id ? { ...x, heading: v } : x)) }), `heading ${s.id}`);
                  }}
                  onBlur={() => desk.pause()}
                />
                <span class="is-muted">
                  {own.length} {own.length === 1 ? 'panel' : 'panels'}, {minutes(own.reduce((n, p) => n + p.panel.seconds, 0))}
                </span>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  disabled={!i}
                  aria-label={`Scene ${sceneNumber(s, i)} earlier`}
                  onClick={() => desk.edit('Scene earlier', (b) => moveScene(b, s.id, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  disabled={i === board.scenes.length - 1}
                  aria-label={`Scene ${sceneNumber(s, i)} later`}
                  onClick={() => desk.edit('Scene later', (b) => moveScene(b, s.id, 1))}
                >
                  ↓
                </button>
              </header>
              {s.synopsis && <p class="is-muted">{s.synopsis}</p>}
              <ul class="sb-cards" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
                {own.map((p) => {
                  const id = p.panel.id;
                  return (
                    <li key={id} class={`${desk.chosen.has(id) ? 'is-chosen' : ''}${p.panelAt === 0 ? ' is-first' : ''}${drop?.id === id ? ` is-${drop.side}` : ''}`}>
                      <button
                        type="button"
                        draggable
                        aria-pressed={desk.chosen.has(id)}
                        onClick={(e) => desk.show(id, e.shiftKey ? 'to' : e.ctrlKey || e.metaKey ? 'add' : 'one')}
                        onDblClick={onDraw}
                        onDragStart={(e) => {
                          e.dataTransfer?.setData('text/x-benchtop-panel', id);
                          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                          if (!desk.chosen.has(id)) desk.show(id);
                        }}
                        onDragOver={(e) => {
                          if (!e.dataTransfer?.types.includes('text/x-benchtop-panel')) return;
                          e.preventDefault();
                          const r = e.currentTarget.getBoundingClientRect();
                          const side = e.clientX < r.left + r.width / 2 ? 'before' : 'after';
                          if (drop?.id !== id || drop.side !== side) setDrop({ id, side });
                        }}
                        onDragEnd={() => setDrop(null)}
                        onDrop={(e) => {
                          if (!e.dataTransfer?.types.includes('text/x-benchtop-panel') || !drop) return;
                          e.preventDefault();
                          e.stopPropagation();
                          const ids = desk.chosen;
                          setDrop(null);
                          desk.edit(ids.size > 1 ? 'Move panels' : 'Move a panel', (b) => movePanels(b, ids, drop.id, drop.side));
                        }}
                      >
                        <Thumb desk={desk} panel={p.panel} height={Math.round((size * 1.2 * board.aspect[1]) / board.aspect[0])} />
                        <span class="sb-card-name">
                          {p.panel.mark && <i style={{ background: p.panel.mark }} />}
                          <b>
                            <span class="visually-hidden">Panel </span>
                            {panelLabel(board, p)}
                          </b>
                          <span>{Math.round(p.panel.seconds * 10) / 10} s</span>
                        </span>
                        {p.panel.action && <span class="sb-card-text">{p.panel.action}</span>}
                        {p.panel.dialogue && (
                          <span class="sb-card-text is-said">
                            {p.panel.speaker && `${p.panel.speaker}: `}
                            {p.panel.dialogue}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </section>
    </div>
  );
}
