/** Parts every studio is made of: a menu bar, dialogs, tabs, number fields and sliders. */
import type { ComponentChildren, TargetedPointerEvent } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { openToolWindow } from '../../platform/apps';
import { attempt } from '../../ui/toast';
import { clamp } from './_shared';

/* ------------------------------------------------------------------------- menus -- */

export interface MenuItem {
  label: string;
  /** The keys that do the same. */
  keys?: string;
  run?: () => void;
  off?: boolean;
  /** For things that are on or off. */
  on?: boolean;
  items?: readonly (MenuItem | null)[];
}
export interface Menu {
  label: string;
  items: readonly (MenuItem | null)[];
}

const things = (menu: HTMLElement): HTMLElement[] =>
  [...menu.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"], :scope > .st-sub > [role^="menuitem"]')].filter((e) => !(e as HTMLButtonElement).disabled);

function MenuList({ label, items, close, back }: { label: string; items: Menu['items']; close: () => void; back?: () => void }) {
  const [open, setOpen] = useState(-1);
  const me = useRef<HTMLDivElement>(null);
  // Near the window's edge a list opens to the other side.
  useLayoutEffect(() => {
    const el = me.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth - 4) el.classList.add('is-left');
    if (r.bottom > innerHeight - 4) el.style.maxHeight = `${Math.max(120, innerHeight - r.top - 8)}px`;
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    const list = me.current;
    if (!list) return;
    const all = things(list);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'ArrowLeft' && back) back();
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) {
      const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((x) => x.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()));
      if (!next) return;
      next.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div class="st-menu" role="menu" aria-label={label} ref={me} onKeyDown={onKeyDown} tabIndex={-1}>
      {items.map((item, i) => {
        if (!item) return <hr key={`line-${i}`} class="st-menu-line" />;
        if (item.items)
          return (
            <div key={item.label} class="st-sub" onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(i)} onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(-1)}>
              <button
                type="button"
                role="menuitem"
                class="st-menu-item"
                aria-haspopup="menu"
                aria-expanded={open === i}
                tabIndex={-1}
                disabled={item.off}
                onClick={() => setOpen(open === i ? -1 : i)}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowRight' && e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  e.stopPropagation();
                  const own = e.currentTarget.parentElement;
                  setOpen(i);
                  setTimeout(() => own?.querySelector<HTMLElement>('.st-menu [role^="menuitem"]:not(:disabled)')?.focus(), 20);
                }}
              >
                <span>{item.label}</span>
                <span class="st-menu-more" aria-hidden="true">
                  ›
                </span>
              </button>
              {open === i && (
                <MenuList
                  label={item.label}
                  items={item.items}
                  close={close}
                  back={() => {
                    setOpen(-1);
                    me.current?.querySelectorAll<HTMLElement>(':scope > .st-sub > button').forEach((b) => {
                      if (b.textContent?.startsWith(item.label)) b.focus();
                    });
                  }}
                />
              )}
            </div>
          );
        const run = () => {
          close();
          item.run?.();
        };
        const inside = (
          <>
            <span>{item.label}</span>
            {item.keys && <kbd>{item.keys}</kbd>}
          </>
        );
        return item.on === undefined ? (
          <button key={item.label} type="button" role="menuitem" class="st-menu-item" tabIndex={-1} disabled={item.off} onClick={run}>
            {inside}
          </button>
        ) : (
          <button key={item.label} type="button" role="menuitemcheckbox" aria-checked={item.on} class="st-menu-item" tabIndex={-1} disabled={item.off} onClick={run}>
            {inside}
          </button>
        );
      })}
    </div>
  );
}

export function MenuBar({ label, menus }: { label: string; menus: readonly Menu[] }) {
  const [open, setOpen] = useState(-1);
  const [at, setAt] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open < 0) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(-1);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const top = (i: number) => bar.current?.querySelectorAll<HTMLElement>(':scope > .st-top > button')[i];
  const move = (i: number, show: boolean) => {
    const next = (i + menus.length) % menus.length;
    setAt(next);
    setOpen(show ? next : -1);
    top(next)?.focus();
  };
  const first = () => setTimeout(() => bar.current?.querySelector<HTMLElement>('.st-menu [role^="menuitem"]:not(:disabled)')?.focus(), 20);
  return (
    <div class="st-menubar" role="menubar" aria-label={label} ref={bar}>
      {menus.map((m, i) => (
        <div
          key={m.label}
          class="st-top"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') move(i + 1, open >= 0);
            else if (e.key === 'ArrowLeft') move(i - 1, open >= 0);
            else if (e.key === 'Escape' && open >= 0) {
              setOpen(-1);
              top(i)?.focus();
            } else if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && e.target === top(i)) {
              setOpen(i);
              first();
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === i}
            class={`st-top-button${open === i ? ' is-open' : ''}`}
            tabIndex={at === i ? 0 : -1}
            onPointerDown={() => {
              before.current = document.activeElement as HTMLElement;
            }}
            onClick={() => {
              setAt(i);
              setOpen(open === i ? -1 : i);
            }}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse' && open >= 0 && open !== i) {
                setAt(i);
                setOpen(i);
              }
            }}
          >
            {m.label}
          </button>
          {open === i && <MenuList label={m.label} items={m.items} close={() => setOpen(-1)} />}
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------------- dialogs -- */

export function Dialog({
  title,
  onClose,
  children,
  actions,
  wide,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  actions?: ComponentChildren;
  wide?: boolean;
  testId?: string;
}) {
  const me = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = me.current;
    const from = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => {
      d?.close();
      from?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={me}
      class={`st-dialog${wide ? ' is-wide' : ''}`}
      aria-label={title}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
        e.stopPropagation();
      }}
    >
      <header class="st-dialog-head">
        <h2>{title}</h2>
        <button type="button" class="icon-button" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <div class="st-dialog-body">{children}</div>
      {actions && <footer class="st-dialog-foot">{actions}</footer>}
    </dialog>
  );
}

/** One question: for a name, or whether it is meant. */
export interface Asked {
  readonly title: string;
  readonly label: string;
  /** Without it there is nothing to type, only to agree to. */
  readonly value?: string;
  /** What the button says. */
  readonly ok?: string;
  readonly done: (v: string) => void;
}
export function Ask({ asked, onClose }: { asked: Asked; onClose: () => void }) {
  const [v, setV] = useState(asked.value ?? '');
  const off = asked.value !== undefined && !v.trim();
  const done = () => {
    if (off) return;
    onClose();
    asked.done(v.trim());
  };
  return (
    <Dialog
      title={asked.title}
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" disabled={off} onClick={done}>
          {asked.ok ?? 'OK'}
        </button>
      }
    >
      {asked.value === undefined ? (
        <p>{asked.label}</p>
      ) : (
        <label class="cl-under">
          <span>{asked.label}</span>
          <input class="input" value={v} spellcheck={false} onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && done()} />
        </label>
      )}
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- tabs -- */

export function Tabs<T extends string>({
  label,
  value,
  items,
  onChange,
  children,
}: {
  label: string;
  value: T;
  items: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  children?: ComponentChildren;
}) {
  return (
    <div class="st-tabs" role="tablist" aria-label={label}>
      {items.map(([id, name], i) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          tabIndex={value === id ? 0 : -1}
          class="st-tab"
          onClick={(e) => {
            onChange(id);
            // After a click of the mouse the arrow keys belong to what is shown, not to the tabs.
            if (e.detail) e.currentTarget.blur();
          }}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            const next = (i + by + items.length) % items.length;
            onChange(items[next][0]);
            (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
          }}
        >
          {name}
        </button>
      ))}
      {children}
    </div>
  );
}

/* ----------------------------------------------------------------------- numbers -- */

const places = (step: number): number => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
export const shown = (v: number, step = 1): string => {
  const t = v.toFixed(places(step));
  return t.includes('.') ? t.replace(/\.?0+$/, '') : t;
};

/** A sum such as "1920/2" or "50+12" may be typed as well. */
export function readNumber(text: string): number | null {
  const t = text.replace(',', '.').replace(/[^\d.+\-*/() ]/g, '');
  if (!t.trim()) return null;
  let at = 0;
  const skip = () => {
    while (t[at] === ' ') at++;
  };
  const one = (): number => {
    skip();
    if (t[at] === '-') {
      at++;
      return -one();
    }
    if (t[at] === '+') {
      at++;
      return one();
    }
    if (t[at] === '(') {
      at++;
      const v = sum();
      skip();
      if (t[at] === ')') at++;
      return v;
    }
    const m = /^\d*\.?\d*/.exec(t.slice(at));
    const s = m?.[0] ?? '';
    at += s.length;
    return s && s !== '.' ? Number(s) : Number.NaN;
  };
  const product = (): number => {
    let v = one();
    for (skip(); t[at] === '*' || t[at] === '/'; skip()) v = t[at++] === '*' ? v * one() : v / one();
    return v;
  };
  const sum = (): number => {
    let v = product();
    for (skip(); t[at] === '+' || t[at] === '-'; skip()) v = t[at++] === '+' ? v + product() : v - product();
    return v;
  };
  const v = sum();
  return Number.isFinite(v) ? v : null;
}

interface NumProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** `done` is false while the label is dragged. */
  onChange: (v: number, done: boolean) => void;
  hideLabel?: boolean;
  disabled?: boolean;
  width?: number;
}
/** A number to type, to step with the arrow keys, or to change by dragging its label. */
export function Num({ label, value, min = -Infinity, max = Infinity, step = 1, unit, onChange, hideLabel, disabled, width }: NumProps) {
  const [typed, show] = useState<string | null>(null);
  // Enter leaves the field, and leaving it takes the number: once is enough.
  const text = useRef<string | null>(null);
  const setTyped = (t: string | null) => {
    text.current = t;
    show(t);
  };
  const put = (v: number, done = true) => onChange(Number(clamp(Math.round(v / step) * step, min, max).toFixed(4)), done);
  const commit = () => {
    if (text.current === null) return;
    const v = readNumber(text.current);
    setTyped(null);
    if (v !== null && v !== value) put(v);
  };
  const drag = (e: TargetedPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || disabled) return;
    e.preventDefault();
    const el = e.currentTarget;
    const from = e.clientX;
    const was = value;
    let last = was;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      last = was + (m.clientX - from) * step * (m.shiftKey ? 10 : 1);
      put(last, false);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (last !== was) put(last, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <label class="st-num">
      <span class={hideLabel ? 'visually-hidden' : 'st-num-label'} onPointerDown={drag}>
        {label}
      </span>
      <input
        class="input input-mono"
        type="text"
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        style={width ? { width: `${width}px` } : undefined}
        value={typed ?? shown(value, step)}
        onFocus={(e) => e.currentTarget.select()}
        onInput={(e) => setTyped(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            // The studio's own keys work again; Tab goes on from here.
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = (text.current === null ? null : readNumber(text.current)) ?? value;
            setTyped(null);
            put(v + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
          }
        }}
      />
      {unit && <span class="st-unit">{unit}</span>}
    </label>
  );
}

/** A slider with its number beside it. `curve`: small values get more of the way. */
export function Slide({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  curve,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  curve?: boolean;
  onChange: (v: number, done: boolean) => void;
  disabled?: boolean;
}) {
  const toPart = (v: number) => (curve ? ((v - min) / (max - min)) ** (1 / 3) : (v - min) / (max - min));
  const from = (p: number) => {
    const v = curve ? min + p ** 3 * (max - min) : min + p * (max - min);
    return Number(clamp(Math.round(v / step) * step, min, max).toFixed(4));
  };
  const part = clamp(toPart(value), 0, 1);
  return (
    <div class="st-slide">
      <span class="st-slide-label">{label}</span>
      <Num label={label} hideLabel value={value} min={min} max={max} step={step} unit={unit} onChange={onChange} disabled={disabled} />
      <input
        type="range"
        aria-label={`${label}, slider`}
        disabled={disabled}
        min={0}
        max={1000}
        step={1}
        value={part * 1000}
        style={{ '--part': `${part * 100}%` }}
        aria-valuetext={`${shown(value, step)}${unit ? ` ${unit}` : ''}`}
        onInput={(e) => onChange(from(Number(e.currentTarget.value) / 1000), false)}
        onChange={(e) => onChange(from(Number(e.currentTarget.value) / 1000), true)}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          onChange(Number(clamp(value + by * step * (e.shiftKey ? 10 : 1), min, max).toFixed(4)), true);
        }}
      />
    </div>
  );
}

export function Check({ label, on, onChange, disabled, title }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; title?: string }) {
  return (
    <label class="check" title={title}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      {label}
    </label>
  );
}
export function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string] | null)[];
  onChange: (v: T) => void;
  hideLabel?: boolean;
  disabled?: boolean;
}) {
  return (
    <label class="st-pick">
      <span class={hideLabel ? 'visually-hidden' : ''}>{label}</span>
      <select class="select" value={value} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value as T)}>
        {options.map((o, i) =>
          o ? (
            <option key={o[0]} value={o[0]}>
              {o[1]}
            </option>
          ) : (
            <option key={`line-${i}`} disabled>
              ──────
            </option>
          ),
        )}
      </select>
    </label>
  );
}

/** The bar between two parts: drag it, or use the arrow keys. */
export function Splitter({
  label,
  value,
  min,
  max,
  onChange,
  side,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void /** Which part grows when it moves right or down. */;
  side: 'before' | 'after' | 'above' | 'below';
}) {
  const upright = side === 'before' || side === 'after';
  const sign = side === 'before' || side === 'above' ? 1 : -1;
  return (
    <div
      class={`st-splitter${upright ? '' : ' is-flat'}`}
      role="separator"
      aria-orientation={upright ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        onChange(clamp(value + by * sign * 16, min, max));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        const from = upright ? e.clientX : e.clientY;
        el.setPointerCapture(e.pointerId);
        const move = (m: PointerEvent) => onChange(clamp(value + ((upright ? m.clientX : m.clientY) - from) * sign, min, max));
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }}
    />
  );
}

/** Opens the studio in a window of its own, where it has all the room; not shown there. */
export function OwnWindow({ id, title }: { id: string; title: string }) {
  if (location.hash.startsWith('#/window/')) return null;
  return (
    <button type="button" class="button button-small button-quiet" title="More room: opens in a window of its own" onClick={() => attempt(() => openToolWindow(id, title, { maximized: true }))}>
      Own window
    </button>
  );
}

/** Typing in a field: the studio's own keys stay out of it. */
export const isTyping = (e: KeyboardEvent): boolean =>
  !!(e.target as HTMLElement | null)?.closest?.(
    'input:not([type="range"], [type="checkbox"], [type="radio"], [type="color"], [type="button"]), select, textarea, [contenteditable="true"], dialog, [role="menu"], .cm-editor',
  );
/** "Ctrl+Shift+Z" as it is pressed; ⌘ counts as Ctrl. */
export function keyOf(e: KeyboardEvent): string {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && (e.key.length > 1 || /[a-z]/i.test(e.key)) ? 'Shift+' : ''}${k}`;
}
