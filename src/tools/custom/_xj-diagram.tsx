/** A schema as a picture that can be changed: XSD and JSON Schema. */
import { useMemo, useState } from 'preact/hooks';
import { diagramSvg, flat, jointMark, layout, type Shape, shapeOfElement, shapeOfJson, shapeOfType, wire } from '../../lib/xj/diagram';
import { isNCName, type XElement } from '../../lib/xj/dom';
import { move, remove, type Splice, setAttribute, splice } from '../../lib/xj/edit';
import type { JSchema, JsonSchemas } from '../../lib/xj/jschema';
import { addProperty, moveJson, removeJson, removeProperty, renameProperty, setJson, setRequired } from '../../lib/xj/json-edit';
import { BUILT_IN, docOf, type Schema, xsdKids } from '../../lib/xj/xsd';
import {
  addAttribute,
  addChild,
  addGlobal,
  canHaveAttributes,
  canHold,
  FACETS,
  type FacetName,
  isJoint,
  restrictionOf,
  setDoc,
  setJoint,
  setLimits,
  setOccurs,
  setType,
  xsPrefix,
} from '../../lib/xj/xsd-edit';
import { saveFile } from '../../platform';
import { scrollRegion } from '../../ui/a11y';
import { attempt, notify } from '../../ui/toast';
import { CommitInput } from './_shared';
import { Broken, jsonModel, type StudioApi, useParsed, xsdModel } from './_xj-state';

interface Pick {
  shape: Shape;
}

/** The picture itself: click to choose, plus and minus to open and close. */
export function Picture({ root, chosen, choose, start = 3, label }: { root: Shape; chosen: string; choose: (s: Shape) => void; start?: number; label: string }) {
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [attributes, setAttributes] = useState(true);
  const [zoom, setZoom] = useState(1);
  const placed = layout(root, (s, d) => flipped.has(s.id) !== d < start, attributes);
  const all = flat(placed.root);
  const flip = (id: string) =>
    setFlipped((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const hidden = all.some((p) => p.shape.kind === 'attribute') || !attributes;
  return (
    <div class="xj-picture">
      <div class="xj-bar">
        <button type="button" class="button button-small" onClick={() => setZoom(Math.max(0.4, zoom / 1.2))} aria-label="Smaller">
          −
        </button>
        <button type="button" class="button button-small" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" class="button button-small" onClick={() => setZoom(Math.min(3, zoom * 1.2))} aria-label="Larger">
          +
        </button>
        {hidden && (
          <label class="xj-check">
            <input type="checkbox" checked={attributes} onChange={(e) => setAttributes(e.currentTarget.checked)} /> Attributes
          </label>
        )}
        <button
          type="button"
          class="button button-small"
          onClick={() => attempt(async () => void (await saveFile(`${root.name || 'schema'}.svg`, diagramSvg(root, { depth: 8, attributes }), 'image/svg+xml')))}
        >
          Save picture
        </button>
      </div>
      <div class="xj-canvas" {...scrollRegion(label)}>
        <svg width={(placed.width + 16) * zoom} height={(placed.height + 16) * zoom} viewBox={`-8 -8 ${placed.width + 16} ${placed.height + 16}`} role="group" aria-label={label}>
          <g class="xj-wires">{all.flatMap((p) => p.children.map((c) => <path key={c.shape.id} d={wire(p, c)} class={c.shape.optional ? 'is-optional' : ''} />))}</g>
          {all.map((p) => {
            const s = p.shape;
            const joint = s.kind === 'sequence' || s.kind === 'choice' || s.kind === 'all';
            const name = joint ? { sequence: 'in order', choice: 'one of', all: 'in any order' }[s.kind as 'sequence'] : `${s.kind === 'attribute' ? '@' : ''}${s.name}`;
            return (
              <g key={s.id}>
                <g
                  role="button"
                  tabIndex={0}
                  aria-pressed={s.id === chosen}
                  aria-label={[name, s.type, s.occurs, s.optional ? 'optional' : ''].filter(Boolean).join(', ')}
                  class={`xj-box is-${s.kind}${s.optional ? ' is-optional' : ''}${s.id === chosen ? ' is-chosen' : ''}`}
                  onClick={() => choose(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      choose(s);
                    }
                  }}
                >
                  {(s.doc || s.limits.length > 0) && <title>{[s.doc, ...s.limits].filter(Boolean).join('\n')}</title>}
                  <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={joint ? 12 : s.kind === 'attribute' ? 0 : 4} />
                  {joint ? (
                    <>
                      <g class="xj-mark" dangerouslySetInnerHTML={{ __html: jointMark(s.kind, p.x, p.y + p.h / 2) }} />
                      {s.name && (
                        <text x={p.x + 34} y={p.y + 16} class="xj-type">
                          {s.name}
                        </text>
                      )}
                    </>
                  ) : (
                    <>
                      <text x={p.x + 9} y={p.y + 17} class="xj-label">
                        {name}
                      </text>{' '}
                      {s.type && (
                        <text x={p.x + 9} y={p.y + 31} class="xj-type">
                          {s.type.length > 40 ? `${s.type.slice(0, 39)}…` : s.type}
                        </text>
                      )}
                    </>
                  )}{' '}
                  {s.occurs && (
                    <text x={joint ? p.x + p.w + 3 : p.x + 2} y={joint ? p.y - 2 : p.y + p.h + 11} class="xj-type">
                      {s.occurs}
                    </text>
                  )}
                </g>
                {s.more && (
                  <g
                    role="button"
                    tabIndex={0}
                    aria-expanded={p.open}
                    aria-label={`${p.open ? 'Close' : 'Open'} ${name}`}
                    class="xj-more"
                    onClick={() => flip(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        flip(s.id);
                      }
                    }}
                  >
                    <circle cx={p.x + p.w + 6} cy={p.y + p.h / 2} r={7} />
                    <path d={`M${p.x + p.w + 3} ${p.y + p.h / 2}h6${p.open ? '' : `M${p.x + p.w + 6} ${p.y + p.h / 2 - 3}v6`}`} />
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function DiagramView({ api }: { api: StudioApi }) {
  return api.kind === 'json-schema' ? <JsonDiagram api={api} /> : <XsdDiagram api={api} />;
}

/* --------------------------------------------------------------------------- XSD -- */

function XsdDiagram({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const [root, setRoot] = useState('');
  const [chosen, setChosen] = useState('');
  const [fresh, setFresh] = useState('');
  const schema = useMemo((): Schema | Error => {
    try {
      return xsdModel(api.project, api.file);
    } catch (error) {
      return error as Error;
    }
  }, [api.project.files, api.file.id]);
  if (!p.read) return <Broken api={api} />;
  if (schema instanceof Error) return <p class="tool-note is-error">{schema.message}</p>;
  const { read } = p;
  const elements = schema.topElements();
  const types = schema.list('type').map((el) => schema.typeOf(el));
  const options = [...elements.map((e) => ({ id: `e:${e.name}`, label: `<${e.name}>` })), ...types.map((t) => ({ id: `t:${t.name}`, label: t.name }))];
  const own = options.find((o) => o.id === root) ?? options.find((o) => o.id === `e:${schema.roots()[0]?.name}`) ?? options[0];
  const element = elements.find((e) => `e:${e.name}` === own?.id);
  const type = types.find((t) => `t:${t.name}` === own?.id);
  const shape = element ? shapeOfElement(schema, element) : type ? shapeOfType(schema, type) : null;
  const change = (text: string) => {
    if (text !== api.file.text) api.edit(api.file.id, text);
  };
  const make = (what: 'element' | 'complexType' | 'simpleType') => {
    const name = fresh.trim();
    if (!isNCName(name)) return notify(name ? `"${name}" cannot be a name.` : 'Write a name first.', 'error');
    if (options.some((o) => o.id === `${what === 'element' ? 'e' : 't'}:${name}`)) return notify(`"${name}" is there already.`, 'error');
    change(splice(api.file.text, addGlobal(read, what, name)));
    setRoot(`${what === 'element' ? 'e' : 't'}:${name}`);
    setFresh('');
  };
  const find = (s: Shape): Shape | null => {
    if (s.id === chosen) return s;
    if (!chosen.startsWith(s.id)) return null;
    for (const c of s.children()) {
      const found = find(c);
      if (found) return found;
    }
    return null;
  };
  const pick = shape && chosen ? find(shape) : null;
  return (
    <div class="xj-diagram">
      <div class="xj-bar">
        <label class="xj-field">
          Show
          <select
            class="input"
            value={own?.id ?? ''}
            onChange={(e) => {
              setRoot(e.currentTarget.value);
              setChosen('');
            }}
          >
            <optgroup label="Elements">
              {options
                .filter((o) => o.id.startsWith('e:'))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Types">
              {options
                .filter((o) => o.id.startsWith('t:'))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
            </optgroup>
          </select>
        </label>
        <span class="xj-gap" />
        <input class="input xj-newname" type="text" aria-label="Name of a new element or type" placeholder="New name" value={fresh} onInput={(e) => setFresh(e.currentTarget.value)} />
        <button type="button" class="button button-small" onClick={() => make('element')}>
          New element
        </button>
        <button type="button" class="button button-small" onClick={() => make('complexType')}>
          New type
        </button>
        <button type="button" class="button button-small" onClick={() => make('simpleType')}>
          New text type
        </button>
      </div>
      <div class="xj-split">
        {shape ? (
          <Picture key={own?.id} root={shape} chosen={chosen} choose={(s) => setChosen(s.id)} label={`Diagram of ${own?.label}`} />
        ) : (
          <p class="is-muted">There is nothing in this schema yet. Write a name and choose New element.</p>
        )}
        <aside class="xj-side" aria-label="What is chosen">
          {pick?.el ? (
            <XsdProperties api={api} schema={schema} pick={{ shape: pick }} change={change} forget={() => setChosen('')} show={setRoot} />
          ) : (
            <p class="is-muted">Choose a box to see and change it. The plus signs open what is inside.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

const number = (text: string, usual: number): number => {
  const t = text.trim().toLowerCase();
  if (['∞', 'unbounded', 'many', 'any', '*'].includes(t)) return Number.POSITIVE_INFINITY;
  const n = Math.floor(Number(t));
  return t !== '' && Number.isFinite(n) && n >= 0 ? n : usual;
};

function XsdProperties({ api, schema, pick, change, forget, show }: { api: StudioApi; schema: Schema; pick: Pick; change: (text: string) => void; forget: () => void; show: (root: string) => void }) {
  const { shape } = pick;
  const use = shape.el as XElement;
  const decl = shape.decl ?? use;
  const own = schema.files.find((f) => f.file === api.file.name)?.read;
  const inFile = own?.at.has(use);
  const place = schema.where(use);
  if (!own || !inFile || !place)
    return (
      <>
        <h3>{shape.name || shape.kind}</h3>
        <p>{shape.doc}</p>
        <p class="is-muted">This part is in {place?.file ?? 'another file'}.</p>
        {place && (
          <button type="button" class="button button-small" onClick={() => api.goTo(place.file, place.start)}>
            Open {place.file}
          </button>
        )}
      </>
    );
  const read = own;
  const at = own.at.has(decl) ? decl : use;
  const apply = (changes: Splice[]) => void attempt(async () => change(splice(api.file.text, changes)));
  const joint = isJoint(use) || (shape.kind === 'sequence' && use.localName === 'group');
  const x = xsPrefix(use);
  const isRef = use.getAttribute('ref') !== null;
  const names = [
    ...BUILT_IN.map((n) => `${x}${n}`),
    ...schema
      .list('type')
      .map((el) => el.getAttribute('name') ?? '')
      .filter(Boolean),
  ];
  const restriction = restrictionOf(at);
  const values = restriction ? xsdKids(restriction, 'enumeration').map((e) => e.getAttribute('value') ?? '') : [];
  const limits = Object.fromEntries(FACETS.map((f) => [f, restriction ? (xsdKids(restriction, f)[0]?.getAttribute('value') ?? '') : ''])) as Record<FacetName, string>;
  const setSome = (v: string[], l: Record<FacetName, string>) => apply(setLimits(read, at, v, l));
  const plain = shape.kind === 'attribute' || at.localName === 'simpleType' || (shape.kind === 'element' && !shape.more);
  const type = at.getAttribute('type') ?? '';
  const local = type.replace(/^.*:/, '');
  const min = Number(use.getAttribute('minOccurs') ?? 1);
  const max = use.getAttribute('maxOccurs') ?? '1';
  const occurs = !['attribute'].includes(shape.kind) && !['schema'].includes((use.parentNode as XElement | null)?.localName ?? '') && !['simpleType', 'complexType'].includes(use.localName);
  const rename = (name: string) => {
    if (!isNCName(name)) return notify(`"${name}" cannot be a name.`, 'error');
    apply(setAttribute(read, at, 'name', name));
    forget();
  };
  return (
    <div class="xj-props">
      <h3>{joint ? 'Group' : shape.kind === 'attribute' ? 'Attribute' : at.localName === 'simpleType' ? 'Text type' : at.localName === 'complexType' ? 'Type' : 'Element'}</h3>
      {joint ? (
        <label class="xj-prop">
          What is inside comes
          <select class="input" value={use.localName} disabled={use.localName === 'group'} onChange={(e) => apply(setJoint(read, use, e.currentTarget.value as 'sequence'))}>
            <option value="sequence">in this order</option>
            <option value="choice">one of them only</option>
            <option value="all">in any order</option>
          </select>
        </label>
      ) : (
        <label class="xj-prop">
          Name
          <CommitInput class="input" type="text" value={at.getAttribute('name') ?? shape.name} onCommit={rename} />
        </label>
      )}
      {!joint && (at.localName === 'element' || at.localName === 'attribute') && !isRef && (
        <label class="xj-prop">
          Type
          <input
            class="input"
            type="text"
            list="xj-types"
            value={type}
            placeholder={shape.more ? 'its own' : `${x}string, with limits`}
            onChange={(e) => apply(setType(read, at, e.currentTarget.value.trim()))}
          />
          <datalist id="xj-types">
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
      )}
      {type && schema.list('type').some((el) => el.getAttribute('name') === local) && (
        <button type="button" class="button button-small" onClick={() => show(`t:${local}`)}>
          Show {local}
        </button>
      )}
      {occurs && (
        <div class="xj-pair">
          <label class="xj-prop">
            At least
            <CommitInput class="input" type="text" value={String(min)} onCommit={(t) => apply(setOccurs(read, use, number(t, min), max === 'unbounded' ? Number.POSITIVE_INFINITY : Number(max)))} />
          </label>
          <label class="xj-prop">
            At most
            <CommitInput class="input" type="text" value={max === 'unbounded' ? '∞' : max} onCommit={(t) => apply(setOccurs(read, use, min, number(t, Number(max) || 1)))} />
          </label>
        </div>
      )}
      {shape.kind === 'attribute' && (
        <label class="xj-check">
          <input type="checkbox" checked={use.getAttribute('use') === 'required'} onChange={(e) => apply(setAttribute(read, use, 'use', e.currentTarget.checked ? 'required' : null))} /> Has to be
          there
        </label>
      )}
      {!joint && at.localName !== 'simpleType' && (
        <label class="xj-prop">
          What it is
          <textarea class="input" rows={3} value={docOf(at)} onChange={(e) => apply(setDoc(read, at, e.currentTarget.value))} />
        </label>
      )}
      {plain && (
        <>
          <label class="xj-prop">
            Values it may have, one on each line
            <textarea
              class="input input-mono"
              rows={Math.min(8, Math.max(2, values.length + 1))}
              value={values.join('\n')}
              onChange={(e) =>
                setSome(
                  e.currentTarget.value
                    .split('\n')
                    .map((v) => v.trim())
                    .filter(Boolean),
                  limits,
                )
              }
            />
          </label>
          <details class="xj-limits" open={Object.values(limits).some(Boolean)}>
            <summary>Limits</summary>
            {(
              [
                ['pattern', 'Has to match'],
                ['minLength', 'Characters, at least'],
                ['maxLength', 'Characters, at most'],
                ['minInclusive', 'Smallest'],
                ['maxInclusive', 'Largest'],
                ['totalDigits', 'Digits, at most'],
                ['fractionDigits', 'Decimals, at most'],
              ] as const
            ).map(([f, label]) => (
              <label key={f} class="xj-prop">
                {label}
                <CommitInput class="input input-mono" type="text" value={limits[f]} onCommit={(t) => setSome(values, { ...limits, [f]: t.trim() })} />
              </label>
            ))}
          </details>
        </>
      )}
      <div class="xj-actions">
        {(canHold(at) || joint) && (
          <>
            <button type="button" class="button button-small" onClick={() => apply(addChild(read, joint ? use : at, 'element'))}>
              Add element
            </button>
            <button type="button" class="button button-small" onClick={() => apply(addChild(read, joint ? use : at, 'choice'))}>
              Add choice
            </button>
          </>
        )}
        {!joint && canHaveAttributes(at) && shape.kind !== 'attribute' && (
          <button type="button" class="button button-small" onClick={() => apply(addAttribute(read, at))}>
            Add attribute
          </button>
        )}
        <button type="button" class="button button-small" onClick={() => apply(move(read, use, -1))}>
          Move up
        </button>
        <button type="button" class="button button-small" onClick={() => apply(move(read, use, 1))}>
          Move down
        </button>
        <button
          type="button"
          class="button button-small button-danger"
          onClick={() => {
            apply(remove(read, use));
            forget();
          }}
        >
          Delete
        </button>
        <button type="button" class="button button-small" onClick={() => api.goTo(place.file, place.start)}>
          Show in text
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- JSON Schema -- */

function JsonDiagram({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const [root, setRoot] = useState('');
  const [chosen, setChosen] = useState('');
  const set = useMemo((): JsonSchemas | Error => {
    try {
      return jsonModel(api.project, api.file);
    } catch (error) {
      return error as Error;
    }
  }, [api.project.files, api.file.id]);
  if (!p.json) return <Broken api={api} />;
  if (set instanceof Error) return <p class="tool-note is-error">{set.message}</p>;
  const defs = set.definitions().filter((d) => d.schema.file === api.file.name);
  const own = defs.find((d) => d.name === root);
  const title = set.root.title || api.file.name.replace(/(\.schema)?\.json$/i, '');
  const shape = own ? shapeOfJson(own.schema, own.name) : shapeOfJson(set.root, title);
  const change = (text: string) => {
    if (text !== api.file.text) api.edit(api.file.id, text);
  };
  const find = (s: Shape): Shape | null => {
    if (s.id === chosen) return s;
    if (!chosen.startsWith(s.id)) return null;
    for (const c of s.children()) {
      const found = find(c);
      if (found) return found;
    }
    return null;
  };
  const pick = chosen ? find(shape) : null;
  return (
    <div class="xj-diagram">
      <div class="xj-bar">
        <label class="xj-field">
          Show
          <select
            class="input"
            value={own?.name ?? ''}
            onChange={(e) => {
              setRoot(e.currentTarget.value);
              setChosen('');
            }}
          >
            <option value="">{title} (the whole schema)</option>
            {defs.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="xj-split">
        <Picture key={own?.name ?? ''} root={shape} chosen={chosen} choose={(s) => setChosen(s.id)} label={`Diagram of ${shape.name}`} />
        <aside class="xj-side" aria-label="What is chosen">
          {pick?.node ? (
            <JsonProperties api={api} shape={pick} change={change} forget={() => setChosen('')} show={(n) => setRoot(n)} defs={defs.map((d) => d.name)} />
          ) : (
            <p class="is-muted">Choose a box to see and change it. The plus signs open what is inside.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

const TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'];

function JsonProperties({ api, shape, change, forget, show, defs }: { api: StudioApi; shape: Shape; change: (t: string) => void; forget: () => void; show: (name: string) => void; defs: string[] }) {
  const s = shape.node as JSchema;
  const { text } = api.file;
  if (s.file !== api.file.name)
    return (
      <>
        <h3>{shape.name}</h3>
        <p>{shape.doc}</p>
        <p class="is-muted">This part is in {s.file}.</p>
        <button type="button" class="button button-small" onClick={() => api.goTo(s.file, s.set.place(s)?.start ?? 0)}>
          Open {s.file}
        </button>
      </>
    );
  const { path } = s;
  const isProperty = path[path.length - 2] === 'properties';
  const owner = isProperty ? path.slice(0, -2) : null;
  const name = isProperty ? String(path[path.length - 1]) : '';
  const act = (work: () => string) => void attempt(async () => change(work()));
  const set = (key: string, value: unknown) => act(() => (value === undefined || value === '' ? removeJson(text, [...path, key]) : setJson(text, [...path, key], value)));
  const { raw } = s;
  const ref = s.ref;
  const type = Array.isArray(raw.type) ? raw.type.join(', ') : typeof raw.type === 'string' ? raw.type : '';
  const kinds = ref ? s.resolved.types : s.types;
  const setKind = (value: string) => {
    const list = value
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (list.some((t) => !TYPES.includes(t))) return notify(`The types are ${TYPES.join(', ')}.`, 'error');
    set('type', list.length > 1 ? list : list[0]);
  };
  const numbers = kinds.includes('number') || kinds.includes('integer');
  const texts = kinds.includes('string');
  const lists = kinds.includes('array');
  const field = (key: string, label: string, numeric = true) => (
    <label key={key} class="xj-prop">
      {label}
      <CommitInput
        class="input input-mono"
        type="text"
        value={raw[key] === undefined ? '' : String(raw[key])}
        onCommit={(t) => set(key, t.trim() === '' ? undefined : numeric && Number.isFinite(Number(t)) ? Number(t) : t)}
      />
    </label>
  );
  const holder = ref ? null : lists && raw.items && !Array.isArray(raw.items) ? [...path, 'items'] : path;
  return (
    <div class="xj-props">
      <h3>{shape.kind === 'choice' ? 'Choice' : isProperty ? 'Property' : shape.name}</h3>
      {isProperty && owner && (
        <>
          <label class="xj-prop">
            Name
            <CommitInput
              class="input"
              type="text"
              value={name}
              onCommit={(t) => {
                if (!t) return;
                act(() => renameProperty(text, owner, name, t));
                forget();
              }}
            />
          </label>
          <label class="xj-check">
            <input type="checkbox" checked={!shape.optional} onChange={(e) => act(() => setRequired(text, owner, name, e.currentTarget.checked))} /> Has to be there
          </label>
        </>
      )}
      {ref ? (
        <>
          <p>
            Refers to <strong>{ref.name}</strong>.
          </p>
          {defs.includes(ref.name) && (
            <button type="button" class="button button-small" onClick={() => show(ref.name)}>
              Show {ref.name}
            </button>
          )}
        </>
      ) : (
        shape.kind !== 'choice' && (
          <label class="xj-prop">
            Type
            <input class="input" type="text" list="xj-jtypes" value={type} placeholder={raw.enum ? 'one of its values' : 'anything'} onChange={(e) => setKind(e.currentTarget.value)} />
            <datalist id="xj-jtypes">
              {TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
        )
      )}
      <label class="xj-prop">
        What it is
        <textarea class="input" rows={3} value={s.description} onChange={(e) => set('description', e.currentTarget.value.trim())} />
      </label>
      {!ref && !kinds.includes('object') && !lists && shape.kind !== 'choice' && (
        <label class="xj-prop">
          Values it may have, one on each line
          <textarea
            class="input input-mono"
            rows={Math.min(8, Math.max(2, (s.enum?.length ?? 0) + 1))}
            value={(s.enum ?? []).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n')}
            onChange={(e) => {
              const values = e.currentTarget.value
                .split('\n')
                .map((v) => v.trim())
                .filter(Boolean)
                .map((v) => (numbers && Number.isFinite(Number(v)) ? Number(v) : v));
              set('enum', values.length ? values : undefined);
            }}
          />
        </label>
      )}
      {!ref && (texts || numbers || lists) && (
        <details class="xj-limits" open={s.limits.length > 0 && !s.enum}>
          <summary>Limits</summary>
          {texts && [
            field('format', 'Form (date, email, uri…)', false),
            field('pattern', 'Has to match', false),
            field('minLength', 'Characters, at least'),
            field('maxLength', 'Characters, at most'),
          ]}
          {numbers && [field('minimum', 'Smallest'), field('maximum', 'Largest'), field('multipleOf', 'A multiple of')]}
          {lists && [field('minItems', 'Items, at least'), field('maxItems', 'Items, at most')]}
          {lists && (
            <label class="xj-check">
              <input type="checkbox" checked={raw.uniqueItems === true} onChange={(e) => set('uniqueItems', e.currentTarget.checked || undefined)} /> No item twice
            </label>
          )}
        </details>
      )}
      {!ref && kinds.includes('object') && (
        <label class="xj-check">
          <input type="checkbox" checked={raw.additionalProperties !== false} onChange={(e) => set('additionalProperties', e.currentTarget.checked ? undefined : false)} /> Others may be there too
        </label>
      )}
      <div class="xj-actions">
        {holder && (kinds.includes('object') || lists) && (
          <button type="button" class="button button-small" onClick={() => act(() => addProperty(text, holder, 'new', { type: 'string' }).text)}>
            Add property
          </button>
        )}
        {isProperty && owner && (
          <>
            <button type="button" class="button button-small" onClick={() => act(() => moveJson(text, path, -1))}>
              Move up
            </button>
            <button type="button" class="button button-small" onClick={() => act(() => moveJson(text, path, 1))}>
              Move down
            </button>
            <button
              type="button"
              class="button button-small button-danger"
              onClick={() => {
                act(() => removeProperty(text, owner, name));
                forget();
              }}
            >
              Delete
            </button>
          </>
        )}
        <button type="button" class="button button-small" onClick={() => api.goTo(s.file, s.set.place(s)?.start ?? 0)}>
          Show in text
        </button>
      </div>
    </div>
  );
}
