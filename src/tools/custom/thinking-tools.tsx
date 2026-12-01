/**
 * Thinking tools: the 25 frameworks collected on untools.co — matrices, trees, causal loops,
 * fishbones, morphological boxes and guided worksheets — as documents kept on this computer,
 * each with a drawing and Markdown to share.
 */
import { useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { svgDataUrl } from '../../lib/markdown-doc';
import { type Criterion, circleSvg, combinations, conceptSvg, fishboneSvg, loops, matrixSvg, parseLinks, parseOutline, parseZwicky, type QuadItem, treeSvg, weighted } from '../../lib/thinking';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

type Kind = 'sections' | 'matrix' | 'tree' | 'fishbone' | 'decision' | 'zwicky' | 'circle' | 'concept';

interface Template {
  readonly id: string;
  readonly name: string;
  readonly group: 'Systems thinking' | 'Decision making' | 'Problem solving' | 'Communication';
  readonly kind: Kind;
  readonly about: string;
  /** sections: [heading, prompt]; matrix: quadrant names then [x axis, y axis]. */
  readonly parts?: readonly (readonly [string, string])[];
  readonly axes?: readonly [string, string];
  readonly example: string;
  readonly direction?: 'down' | 'right';
}

const T: readonly Template[] = [
  {
    id: 'six-hats',
    name: 'Six Thinking Hats',
    group: 'Decision making',
    kind: 'sections',
    about: 'Look at a decision from six deliberate angles, one at a time.',
    parts: [
      ['White — facts', 'What do we know, and what do we need to find out?'],
      ['Red — feelings', 'Gut reactions, without justifying them.'],
      ['Black — risks', 'What could go wrong? Why might it not work?'],
      ['Yellow — benefits', 'What is good about it? Who gains?'],
      ['Green — ideas', 'Alternatives, variations, new possibilities.'],
      ['Blue — process', 'What have we decided, and what happens next?'],
    ],
    example: 'Should the gallery open on Mondays?',
  },
  {
    id: 'ishikawa',
    name: 'Ishikawa diagram',
    group: 'Problem solving',
    kind: 'fishbone',
    about: 'Find the possible causes of a problem, grouped into categories.',
    example:
      'Kiosk touchscreens fail often\nPeople\n  Visitors press too hard\n  Staff restart them wrongly\nMachines\n  Cheap capacitive panels\n  Overheating enclosures\nMethods\n  No daily check\nMaterials\n  Dust in the gallery\nEnvironment\n  Afternoon sun on screens\nMeasurement\n  Faults not logged',
  },
  {
    id: 'eisenhower',
    name: 'Eisenhower matrix',
    group: 'Decision making',
    kind: 'matrix',
    about: 'Sort tasks by urgency and importance, then do, schedule, delegate or drop them.',
    parts: [
      ['Do now', 'Urgent and important'],
      ['Schedule', 'Important, not urgent'],
      ['Delegate', 'Urgent, not important'],
      ['Drop', 'Neither'],
    ],
    axes: ['Less urgent', 'Less important'],
    example: 'Fix the broken exhibit motor|0\nPlan next year’s exhibitions|1\nReply to routine vendor emails|2\nReorganise old brochures|3',
  },
  {
    id: 'second-order',
    name: 'Second-order thinking',
    group: 'Decision making',
    kind: 'tree',
    direction: 'right',
    about: 'Follow a decision past its first effects to the effects of those effects.',
    example:
      'Make entry free on weekends\n  More visitors\n    Longer queues at popular exhibits\n      Need for timed entry slots\n    More school groups\n  Less ticket income\n    Need sponsors for upkeep',
  },
  {
    id: 'iceberg',
    name: 'Iceberg model',
    group: 'Systems thinking',
    kind: 'sections',
    about: 'Look beneath an event for the patterns, structures and beliefs that cause it.',
    parts: [
      ['Events', 'What just happened?'],
      ['Patterns', 'What has been happening over time?'],
      ['Structures', 'What rules, incentives or set-ups cause the patterns?'],
      ['Mental models', 'What beliefs keep those structures in place?'],
    ],
    example: 'Visitor numbers dropped this month',
  },
  {
    id: 'abstraction',
    name: 'Abstraction laddering',
    group: 'Problem solving',
    kind: 'tree',
    direction: 'down',
    about: 'Ask "why?" to move up to the broader goal and "how?" to move down to concrete ideas.',
    example:
      'Why: help people understand science\n  Why: get visitors to engage with exhibits\n    Problem: make the gallery more interactive\n      How: add hands-on stations\n      How: run live demonstrations\n      How: an audio guide with questions',
  },
  { id: 'decision-matrix', name: 'Decision matrix', group: 'Decision making', kind: 'decision', about: 'Score options against weighted criteria and compare the totals.', example: '' },
  {
    id: 'impact-effort',
    name: 'Impact–effort matrix',
    group: 'Decision making',
    kind: 'matrix',
    about: 'Place ideas by impact and effort to find quick wins and avoid money pits.',
    parts: [
      ['Quick wins', 'High impact, low effort'],
      ['Major projects', 'High impact, high effort'],
      ['Fill-ins', 'Low impact, low effort'],
      ['Thankless tasks', 'Low impact, high effort'],
    ],
    axes: ['More effort', 'Less impact'],
    example: 'New signage|0\nPlanetarium upgrade|1\nUpdate the website photos|2\nRebuild the old database by hand|3',
  },
  {
    id: 'connection-circles',
    name: 'Connection circles',
    group: 'Systems thinking',
    kind: 'circle',
    about: 'Put the elements of a system on a circle, draw what causes what, and find the loops.',
    example:
      'Visitors -> Ticket income (+)\nTicket income -> New exhibits (+)\nNew exhibits -> Visitors (+)\nVisitors -> Crowding (+)\nCrowding -> Visitor satisfaction (-)\nVisitor satisfaction -> Visitors (+)',
  },
  {
    id: 'ladder-inference',
    name: 'Ladder of inference',
    group: 'Decision making',
    kind: 'sections',
    about: 'Climb back down from a conclusion to the facts it was built on.',
    parts: [
      ['Observed facts', 'What actually happened, as a camera would record it?'],
      ['Selected data', 'Which of those facts did I pay attention to?'],
      ['Meanings', 'What did I take them to mean?'],
      ['Assumptions', 'What did I assume?'],
      ['Conclusions', 'What did I conclude?'],
      ['Beliefs', 'What beliefs did this confirm?'],
      ['Actions', 'What am I about to do — and is it justified?'],
    ],
    example: 'The vendor missed the deadline again',
  },
  {
    id: 'conflict',
    name: 'Conflict resolution diagram',
    group: 'Problem solving',
    kind: 'sections',
    about: 'Separate what each side wants from the needs behind it, to find a solution that meets both.',
    parts: [
      ['Shared objective', 'What do both sides want to achieve?'],
      ['Need of A', 'Why does A want what they want?'],
      ['Need of B', 'Why does B want what they want?'],
      ['Want of A', 'What is A asking for?'],
      ['Want of B', 'What is B asking for?'],
      ['Assumptions and solutions', 'Which assumption, if false, lets both needs be met?'],
    ],
    example: 'Workshop vs. education team over the demo hall',
  },
  {
    id: 'sbi',
    name: 'Situation–behaviour–impact',
    group: 'Communication',
    kind: 'sections',
    about: 'Give feedback about what happened and its effect, not about the person.',
    parts: [
      ['Situation', 'When and where?'],
      ['Behaviour', 'What exactly did they do or say?'],
      ['Impact', 'What effect did it have on you, the team or visitors?'],
      ['Next', 'What would you like to happen next time? (optional)'],
    ],
    example: 'Feedback after the school-group session',
  },
  {
    id: 'hard-choice',
    name: 'Hard choice model',
    group: 'Decision making',
    kind: 'matrix',
    about: 'Classify a decision by how comparable the options are and how much it matters.',
    parts: [
      ['Big choices', 'Hard to compare, high impact: take time, gather information'],
      ['Apples and oranges', 'Hard to compare, low impact: just pick one'],
      ['Hard choices', 'Easy to compare, high impact: analyse carefully'],
      ['No-brainers', 'Easy to compare, low impact: decide quickly'],
    ],
    axes: ['Lower impact', 'Easier to compare'],
    example: 'Choose the next touring exhibition|0\nPick a colour for the brochure|1\nChoose between two quotes for projectors|2\nOrder printer paper|3',
  },
  {
    id: 'zwicky',
    name: 'Zwicky box',
    group: 'Problem solving',
    kind: 'zwicky',
    about: 'List the parameters of a problem and their options, then explore unusual combinations.',
    example:
      'Exhibit type: hands-on, video, model, game, live show\nAudience: children, students, families, seniors\nTopic: energy, space, robots, biology\nFormat: permanent, travelling, outdoor, online',
  },
  {
    id: 'ooda',
    name: 'OODA loop',
    group: 'Decision making',
    kind: 'sections',
    about: 'Observe, orient, decide and act — then loop again quickly as things change.',
    parts: [
      ['Observe', 'What is happening right now?'],
      ['Orient', 'What does it mean, given what we know and believe?'],
      ['Decide', 'What will we do?'],
      ['Act', 'Do it — and watch what changes.'],
    ],
    example: 'A planetarium projector fails ten minutes before a show',
  },
  {
    id: 'minto',
    name: 'Minto pyramid',
    group: 'Communication',
    kind: 'tree',
    direction: 'down',
    about: 'Start with the answer, then the key arguments, then the supporting facts.',
    example:
      'We should replace the kiosk PCs this year\n  They fail more each month\n    23 faults in March against 8 a year ago\n  Repairs now cost more than replacements\n    ₹1.9 lakh spent on repairs last year\n  New ones use half the power\n    Measured 90 W against 180 W',
  },
  {
    id: 'concept-map',
    name: 'Concept map',
    group: 'Systems thinking',
    kind: 'concept',
    about: 'Show how the ideas in a topic connect, with each link named.',
    example:
      'Photosynthesis -> Glucose : produces\nPhotosynthesis -> Oxygen : releases\nSunlight -> Photosynthesis : powers\nChlorophyll -> Sunlight : absorbs\nPlants -> Chlorophyll : contain\nCarbon dioxide -> Photosynthesis : is used in',
  },
  {
    id: 'cynefin',
    name: 'Cynefin framework',
    group: 'Decision making',
    kind: 'sections',
    about: 'Decide what kind of situation you are in before choosing how to respond.',
    parts: [
      ['Clear', 'Cause and effect are obvious: sense, categorise, respond (best practice).'],
      ['Complicated', 'Cause and effect need expertise: sense, analyse, respond (good practice).'],
      ['Complex', 'Cause and effect only seen in hindsight: probe, sense, respond (experiment).'],
      ['Chaotic', 'No clear cause and effect: act, sense, respond (stabilise first).'],
      ['Confused', 'Not sure which: break the situation into parts and place each one.'],
    ],
    example: 'Sorting this week’s problems',
  },
  {
    id: 'productive-thinking',
    name: 'Productive thinking model',
    group: 'Problem solving',
    kind: 'sections',
    about: 'Six steps from understanding a problem to a plan that people act on.',
    parts: [
      ['What is going on?', 'The itch, the impact, the information, the vision.'],
      ['What is success?', 'The future you want, with measurable criteria.'],
      ['What is the question?', 'Rewrite the problem as "How might we…?" questions.'],
      ['Generate answers', 'Many ideas first; judge later.'],
      ['Forge the solution', 'Choose and strengthen the best idea.'],
      ['Align resources', 'Who does what, with what, by when?'],
    ],
    example: 'Few visitors reach the second floor',
  },
  {
    id: 'inversion',
    name: 'Inversion',
    group: 'Problem solving',
    kind: 'sections',
    about: 'Ask how you would guarantee failure, then avoid exactly that.',
    parts: [
      ['Goal', 'What do you want?'],
      ['How to fail', 'What would make it certain to fail?'],
      ['What to avoid', 'Turn each failure into something to prevent.'],
      ['Plan', 'What will you do differently?'],
    ],
    example: 'A successful science fair',
  },
  {
    id: 'issue-tree',
    name: 'Issue tree',
    group: 'Problem solving',
    kind: 'tree',
    direction: 'right',
    about: 'Break a problem into parts that do not overlap and together cover everything.',
    example: 'Why has the café lost money?\n  Revenue has fallen\n    Fewer customers\n    Lower spend per customer\n  Costs have risen\n    Ingredient prices\n    Staff hours\n    Wastage',
  },
  {
    id: 'confidence',
    name: 'Confidence determines speed vs. quality',
    group: 'Decision making',
    kind: 'sections',
    about: 'The more confident you are about the problem and the solution, the more you invest in quality.',
    parts: [
      ['Confidence in the problem', 'How sure are we that this problem matters? (low / medium / high)'],
      ['Confidence in the solution', 'How sure are we that this solution works? (low / medium / high)'],
      ['So we should…', 'Low: test quickly and cheaply. Medium: build a solid first version. High: build it properly.'],
    ],
    example: 'A mobile app for the gallery',
  },
  {
    id: 'first-principles',
    name: 'First principles',
    group: 'Problem solving',
    kind: 'sections',
    about: 'Strip a problem to the facts you know are true and build a solution up from them.',
    parts: [
      ['Problem', 'What are we trying to solve?'],
      ['Assumptions', 'What do we believe that may not be true?'],
      ['Fundamental truths', 'What do we know for certain?'],
      ['New solutions', 'What can we build from those truths alone?'],
    ],
    example: 'Exhibition panels are too expensive',
  },
  {
    id: 'balancing-loop',
    name: 'Balancing feedback loop',
    group: 'Systems thinking',
    kind: 'circle',
    about: 'A loop that resists change and holds a system near a goal (an odd number of opposite links).',
    example: 'Gallery temperature -> Gap from set point (-)\nGap from set point -> Cooling (+)\nCooling -> Gallery temperature (-)',
  },
  {
    id: 'reinforcing-loop',
    name: 'Reinforcing feedback loop',
    group: 'Systems thinking',
    kind: 'circle',
    about: 'A loop that amplifies change — growth or collapse (no, or an even number of, opposite links).',
    example: 'Good reviews -> Visitors (+)\nVisitors -> Income (+)\nIncome -> Exhibit quality (+)\nExhibit quality -> Good reviews (+)',
  },
];

interface Doc {
  readonly id: string;
  template: string;
  title: string;
  text: string;
  sections: string[];
  criteria: Criterion[];
  options: string[];
  scores: number[][];
  picks: string[];
  updated: number;
}

const newDoc = (t: Template): Doc => ({
  id: uid(),
  template: t.id,
  title: t.kind === 'sections' ? t.example : t.name,
  text: t.kind === 'sections' ? '' : t.example,
  sections: (t.parts ?? []).map(() => ''),
  criteria: [
    { name: 'Visitor appeal', weight: 3 },
    { name: 'Cost (higher is cheaper)', weight: 2 },
    { name: 'Ease of upkeep', weight: 1 },
  ],
  options: ['Option A', 'Option B', 'Option C'],
  scores: [
    [4, 2, 3],
    [3, 4, 2],
    [5, 1, 4],
  ],
  picks: [],
  updated: Date.now(),
});

const tpl = (id: string): Template => T.find((t) => t.id === id) ?? (T[0] as Template);

function quadItems(text: string): QuadItem[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(.*)\|\s*([0-3])\s*$/.exec(l);
      return m ? { text: (m[1] ?? '').trim(), q: Number(m[2]) } : { text: l, q: 0 };
    });
}

export function drawing(doc: Doc): string {
  const t = tpl(doc.template);
  switch (t.kind) {
    case 'fishbone': {
      const [effect = '', ...rest] = doc.text.split(/\r?\n/);
      return fishboneSvg(effect.trim(), parseOutline(rest.join('\n')).children);
    }
    case 'tree': {
      const root = parseOutline(doc.text);
      return treeSvg(root.children.length === 1 ? (root.children[0] as typeof root) : { text: doc.title, children: root.children }, doc.title, t.direction ?? 'right');
    }
    case 'matrix':
      return matrixSvg(doc.title, [t.axes?.[0] ?? '', t.axes?.[1] ?? ''], (t.parts ?? []).map((p) => p[0]) as [string, string, string, string], quadItems(doc.text));
    case 'circle': {
      const g = parseLinks(doc.text);
      return circleSvg(g.nodes, g.links, doc.title);
    }
    case 'concept': {
      const g = parseLinks(doc.text);
      return conceptSvg(g.nodes, g.links, doc.title);
    }
    default:
      return '';
  }
}

export function markdown(doc: Doc): string {
  const t = tpl(doc.template);
  const out = [`# ${doc.title}`, '', `*${t.name}* — ${t.about}`, ''];
  if (t.kind === 'sections')
    (t.parts ?? []).forEach(([h], i) => {
      out.push(`## ${h}`, '', doc.sections[i]?.trim() || '_(empty)_', '');
    });
  else if (t.kind === 'decision') {
    const totals = weighted(doc.criteria, doc.scores);
    out.push(`| Option | ${doc.criteria.map((c) => `${c.name} (×${c.weight})`).join(' | ')} | Total |`, `|---|${doc.criteria.map(() => '---').join('|')}|---|`);
    doc.options.forEach((o, i) => {
      out.push(`| ${o} | ${doc.criteria.map((_, j) => doc.scores[i]?.[j] ?? 0).join(' | ')} | ${totals[i]} |`);
    });
  } else if (t.kind === 'zwicky') {
    for (const r of parseZwicky(doc.text)) out.push(`- **${r.name}**: ${r.options.join(', ')}`);
    if (doc.picks.length) out.push('', '## Combinations to explore', '', ...doc.picks.map((p) => `- ${p}`));
  } else if (t.kind === 'matrix') {
    (t.parts ?? []).forEach(([h], q) => {
      out.push(
        `## ${h}`,
        '',
        ...quadItems(doc.text)
          .filter((i) => i.q === q)
          .map((i) => `- ${i.text}`),
        '',
      );
    });
  } else out.push('```', doc.text, '```');
  return out.join('\n');
}

function ThinkingTools() {
  const [docs, setDocs, ready] = useDocument<Doc[]>(
    'thinking-tools',
    () => [],
    (v) => (Array.isArray(v) ? (v as Doc[]) : null),
  );
  const [current, setCurrent] = useState('');
  const [pickTemplate, setPickTemplate] = useState('six-hats');
  const doc = docs.find((d) => d.id === current);
  const t = doc ? tpl(doc.template) : undefined;
  const svg = useMemo(() => (doc ? drawing(doc) : ''), [doc]);
  const graph = useMemo(() => (doc && (t?.kind === 'circle' || t?.kind === 'concept') ? parseLinks(doc.text) : null), [doc, t]);
  const loopList = useMemo(() => (graph && t?.kind === 'circle' ? loops(graph.nodes, graph.links) : []), [graph, t]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const edit = (patch: Partial<Doc>) => doc && setDocs(docs.map((d) => (d.id === doc.id ? { ...d, ...patch, updated: Date.now() } : d)));
  const create = (id: string) => {
    const d = newDoc(tpl(id));
    setDocs([d, ...docs]);
    setCurrent(d.id);
  };
  const groups = ['Systems thinking', 'Decision making', 'Problem solving', 'Communication'] as const;
  return (
    <section class="ws" data-testid="thinking-tools">
      <aside class="ws-side">
        <div class="ws-toolbar">
          <select value={pickTemplate} aria-label="Thinking tool" onChange={(e) => setPickTemplate(e.currentTarget.value)} data-testid="tt-template">
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {T.filter((x) => x.group === g).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button type="button" class="button button-small" data-testid="tt-new" onClick={() => create(pickTemplate)}>
            New
          </button>
        </div>
        <p class="ws-muted">{tpl(pickTemplate).about}</p>
        <ul class="ws-tree" data-testid="tt-docs">
          {docs.map((d) => (
            <li key={d.id}>
              <button type="button" class={d.id === current ? 'is-active' : ''} onClick={() => setCurrent(d.id)}>
                {d.title || '(untitled)'} <span class="ws-muted">{tpl(d.template).name}</span>
              </button>
            </li>
          ))}
        </ul>
        {!docs.length && <p class="ws-muted">Pick a tool and press New. Your worksheets are kept on this computer.</p>}
      </aside>
      <div class="ws-main">
        {!doc || !t ? (
          <div class="tt-gallery">
            {groups.map((g) => (
              <div key={g}>
                <h3>{g}</h3>
                {T.filter((x) => x.group === g).map((x) => (
                  <button key={x.id} type="button" class="tt-card" onClick={() => create(x.id)}>
                    <strong>{x.name}</strong>
                    <span class="ws-muted">{x.about}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <>
            <div class="ws-toolbar">
              <input class="ws-title grow" value={doc.title} aria-label="Title" onInput={(e) => edit({ title: e.currentTarget.value })} data-testid="tt-title" />
              <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${doc.title || t.name}.md`, markdown(doc), 'text/markdown')}>
                Markdown
              </button>
              {svg && (
                <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${doc.title || t.name}.svg`, svg, 'image/svg+xml')}>
                  SVG
                </button>
              )}
              <Sure
                class="button button-small button-quiet"
                sure="Delete this worksheet?"
                onConfirm={() => {
                  setDocs(docs.filter((d) => d.id !== doc.id));
                  setCurrent('');
                }}
              >
                Delete
              </Sure>
            </div>
            <p class="ws-muted">
              <strong>{t.name}</strong> — {t.about}
            </p>
            {t.kind === 'sections' && (
              <div class="tt-sections">
                {(t.parts ?? []).map(([h, prompt], i) => (
                  <label key={h} class="tt-section">
                    <strong>{h}</strong>
                    <span class="ws-muted">{prompt}</span>
                    <textarea rows={4} value={doc.sections[i] ?? ''} onInput={(e) => edit({ sections: (t.parts ?? []).map((_, j) => (j === i ? e.currentTarget.value : (doc.sections[j] ?? ''))) })} />
                  </label>
                ))}
              </div>
            )}
            {(t.kind === 'tree' || t.kind === 'fishbone' || t.kind === 'matrix' || t.kind === 'circle' || t.kind === 'concept' || t.kind === 'zwicky') && (
              <label>
                {t.kind === 'fishbone'
                  ? 'First line: the problem. Then each category, with its causes indented below it.'
                  : t.kind === 'tree'
                    ? 'One idea per line; indent with two spaces to go a level deeper.'
                    : t.kind === 'matrix'
                      ? `One item per line, ending with |0 (${t.parts?.[0]?.[0]}), |1 (${t.parts?.[1]?.[0]}), |2 (${t.parts?.[2]?.[0]}) or |3 (${t.parts?.[3]?.[0]}).`
                      : t.kind === 'zwicky'
                        ? 'One parameter per line: "Parameter: option, option, option".'
                        : t.kind === 'concept'
                          ? 'One link per line: "Idea -> Other idea : how they relate".'
                          : 'One link per line: "Cause -> Effect (+)" when they move the same way, "(-)" when opposite.'}
                <textarea class="mono" rows={10} value={doc.text} spellcheck={false} onInput={(e) => edit({ text: e.currentTarget.value })} data-testid="tt-text" />
              </label>
            )}
            {t.kind === 'decision' && (
              <div style={{ overflowX: 'auto' }}>
                <table class="ws-table" data-testid="tt-decision">
                  <thead>
                    <tr>
                      <th>Option</th>
                      {doc.criteria.map((c, j) => (
                        <th key={j}>
                          <input value={c.name} aria-label="Criterion" onInput={(e) => edit({ criteria: doc.criteria.map((x, k) => (k === j ? { ...x, name: e.currentTarget.value } : x)) })} />
                          <br />
                          weight{' '}
                          <input
                            type="number"
                            min={0}
                            max={10}
                            value={c.weight}
                            style={{ width: '3.5em' }}
                            aria-label={`Weight of ${c.name}`}
                            onInput={(e) => edit({ criteria: doc.criteria.map((x, k) => (k === j ? { ...x, weight: Number(e.currentTarget.value) || 0 } : x)) })}
                          />
                        </th>
                      ))}
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {doc.options.map((o, i) => {
                      const totals = weighted(doc.criteria, doc.scores);
                      const best = Math.max(...totals);
                      return (
                        <tr key={i}>
                          <td>
                            <input value={o} aria-label="Option" onInput={(e) => edit({ options: doc.options.map((x, k) => (k === i ? e.currentTarget.value : x)) })} />
                          </td>
                          {doc.criteria.map((_, j) => (
                            <td key={j}>
                              <input
                                type="number"
                                min={0}
                                max={5}
                                value={doc.scores[i]?.[j] ?? 0}
                                style={{ width: '3.5em' }}
                                aria-label={`Score of ${o}`}
                                onInput={(e) =>
                                  edit({ scores: doc.options.map((_, a) => doc.criteria.map((__, b) => (a === i && b === j ? Number(e.currentTarget.value) || 0 : (doc.scores[a]?.[b] ?? 0)))) })
                                }
                              />
                            </td>
                          ))}
                          <td class="mono">
                            <strong>{totals[i]}</strong>
                            {totals[i] === best ? ' ★' : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div class="ws-toolbar">
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    onClick={() => edit({ options: [...doc.options, `Option ${doc.options.length + 1}`], scores: [...doc.scores, doc.criteria.map(() => 0)] })}
                  >
                    Add option
                  </button>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    onClick={() => edit({ criteria: [...doc.criteria, { name: 'Criterion', weight: 1 }], scores: doc.scores.map((r) => [...r, 0]) })}
                  >
                    Add criterion
                  </button>
                  <span class="ws-muted">Score each option 0–5 per criterion; weights say how much each criterion matters.</span>
                </div>
              </div>
            )}
            {t.kind === 'zwicky' && (
              <div class="ws-col">
                <div class="ws-toolbar">
                  <span class="ws-muted grow">{combinations(parseZwicky(doc.text)).toLocaleString()} possible combinations</span>
                  <button
                    type="button"
                    class="button button-small"
                    data-testid="tt-zwicky"
                    onClick={() => {
                      const rows = parseZwicky(doc.text);
                      const pick = rows.map((r) => `${r.name}: ${r.options[Math.floor(Math.random() * r.options.length)] ?? '—'}`).join(' · ');
                      edit({ picks: [pick, ...doc.picks].slice(0, 30) });
                    }}
                  >
                    Random combination
                  </button>
                </div>
                <table class="ws-table">
                  <tbody>
                    {parseZwicky(doc.text).map((r) => (
                      <tr key={r.name}>
                        <th>{r.name}</th>
                        {r.options.map((o) => (
                          <td key={o}>{o}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {doc.picks.map((p, i) => (
                  <p key={i} class="tool-note">
                    {p}
                  </p>
                ))}
              </div>
            )}
            {loopList.length > 0 && (
              <div class="ws-col" data-testid="tt-loops">
                <strong>Loops</strong>
                {loopList.map((l, i) => (
                  <p key={i} class={`tool-note${l.kind === 'balancing' ? '' : ' is-warning'}`}>
                    {l.kind === 'reinforcing' ? 'R — reinforcing' : l.kind === 'balancing' ? 'B — balancing' : 'Loop (mark every link + or − to classify it)'}: {l.path.join(' → ')} → {l.path[0]}
                  </p>
                ))}
              </div>
            )}
            {svg && <img src={svgDataUrl(svg)} alt={`${t.name} drawing`} class="tt-drawing" data-testid="tt-drawing" />}
          </>
        )}
      </div>
    </section>
  );
}

export default defineWorkspaceTool(ThinkingTools);
