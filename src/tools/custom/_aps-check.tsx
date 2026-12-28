/** The Check view: levels against the shop's rules, the reading against its script, and what the project still needs. */
import { useMemo, useState } from 'preact/hooks';
import { RATE } from '../../lib/audio/timeline';
import { compare, type Issue, type Proof } from '../../lib/podcast/align';
import { acxChecks, bookChecks, type Check, levelChecks, listenChecks, showChecks, worst } from '../../lib/podcast/checks';
import { targetOf, words } from '../../lib/podcast/model';
import { clock, timelineWords, untranscribed } from '../../lib/podcast/transcript';
import { isDesktop } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt } from '../../ui/toast';
import { chosenModel, itemsOf, ModelPicker, ModelRow, useModels } from './_ai';
import { useCover } from './_aps-details';
import { useStudio } from './_aps-state';
import { removeSelected, TimelineView } from './_aps-timeline';
import { readable, transcribeItem } from './_aps-voice';

interface Measured {
  checks: Check[];
  listen: { at: number; to: number; text: string }[];
}
/** Results stay while the project is open, and go when the chapter changes. */
const results = new Map<string, { hash: string; m: Measured }>();

export function Checks({ list }: { list: readonly Check[] }) {
  return (
    <ul class="aps-checks">
      {list.map((c) => (
        <li key={c.title} class={`is-${c.level}`}>
          <Icon name={c.level === 'ok' ? 'check' : 'alert'} size={15} />
          <b>{c.title}</b>
          <span>{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function CheckView() {
  const s = useStudio();
  const { item, project } = s;
  const { status, progress } = useModels();
  const [model, setModel] = useState('');
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const cover = useCover();
  const target = targetOf(project.target);
  const hash = `${s.hashFor(item)}/${project.target}/${project.head}/${project.tail}`;
  const known = results.get(item.id);
  const measured = known?.hash === hash ? known.m : null;

  const heard = useMemo(() => timelineWords(item.timeline, project.transcripts), [item.timeline, project.transcripts]);
  const missing = untranscribed(item.timeline, project.transcripts);
  const script = readable(item.script);
  // On the desktop the comparison waits until everything has been heard; half of it would look like mistakes.
  const whole = !missing.length || !isDesktop;
  const proof = useMemo<Proof | null>(() => (whole && heard.length && script.length ? compare(item.script, heard) : null), [heard, item.script, whole]);
  const english = project.language.startsWith('en');
  const speech = chosenModel(status, 'speech', model, english ? undefined : (i) => i.multilingual);
  const modelItem = itemsOf(status, 'speech').find((i) => i.id === speech);

  const measure = (id: string) =>
    attempt(async () => {
      const i = s.project.items.find((x) => x.id === id);
      if (!i) return;
      const done = await s.finish(i, { format: 'none', bitrate: 0 }, () => {});
      const m = s.mixed(i);
      const p = m ? s.peaksOf(m.sound) : undefined;
      results.set(id, {
        hash: `${s.hashFor(i)}/${s.project.target}/${s.project.head}/${s.project.tail}`,
        m: { checks: s.project.target === 'acx' ? acxChecks(done.loudness, s.project.head, s.project.tail) : levelChecks(done.loudness, target), listen: p ? listenChecks(p) : [] },
      });
      s.emit();
    });
  const all = project.items.filter((i) => !i.draft && i.timeline.tracks.some((t) => t.clips.length));
  const project1 = project.kind === 'podcast' ? showChecks(project, cover.info) : project.kind === 'audiobook' ? bookChecks(project, cover.info) : [];
  const issues = (proof?.issues ?? []).filter((i) => !skipped.has(keyOf(i)));
  const has = item.timeline.tracks.some((t) => t.clips.length);

  return (
    <div class="aps-check-view">
      <section>
        <h3>Sound of {item.title}</h3>
        <div class="aps-row">
          <button type="button" class="button button-primary" disabled={!has || s.works.length > 0} onClick={() => measure(item.id)} data-testid="aps-measure">
            Check the sound
          </button>
          {all.length > 1 && (
            <button
              type="button"
              class="button"
              disabled={s.works.length > 0}
              onClick={async () => {
                for (const i of all) await measure(i.id);
              }}
            >
              Check all {all.length}
            </button>
          )}
          <span class="aps-hint">Mixes the {words[project.kind].one} and measures it as it will be published.</span>
        </div>
        {measured && (
          <div data-testid="aps-measured">
            <Checks list={measured.checks} />
          </div>
        )}
        {measured && measured.listen.length > 0 && (
          <>
            <h4>Worth hearing again</h4>
            <ul class="aps-issues">
              {measured.listen.slice(0, 40).map((l) => (
                <li key={l.at}>
                  <button type="button" class="aps-at" onClick={() => s.playRange(l.at, Math.min(l.to, l.at + RATE * 8), 1.5)}>
                    <Icon name="play" size={11} /> {clock(l.at)}
                  </button>
                  <span>{l.text}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {all.length > 1 && (
          <table class="aps-table">
            <thead>
              <tr>
                <th>{words[project.kind].many.replace(/s$/, '')}</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {all.map((i) => {
                const r = results.get(i.id);
                const fresh = r && r.hash === `${s.hashFor(i)}/${project.target}/${project.head}/${project.tail}` ? r.m : null;
                const level = fresh ? worst(fresh.checks) : null;
                return (
                  <tr key={i.id}>
                    <td>
                      <button type="button" class="aps-link" onClick={() => s.open(i.id, 'check')}>
                        {i.title}
                      </button>
                    </td>
                    <td class={level ? `is-${level}` : ''}>
                      {!fresh
                        ? 'Not checked yet'
                        : level === 'ok'
                          ? 'Fits'
                          : fresh.checks
                              .filter((c) => c.level !== 'ok')
                              .map((c) => c.title)
                              .join(', ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3>Against the script</h3>
        {!script.length ? (
          <p class="aps-hint">This {words[project.kind].one} has no script to compare with.</p>
        ) : !has ? (
          <p class="aps-hint">Nothing is recorded yet.</p>
        ) : (
          <>
            {missing.length > 0 &&
              (isDesktop ? (
                <>
                  <div class="aps-row">
                    <ModelPicker kind="speech" label="Recognition" value={speech} only={english ? undefined : (i) => i.multilingual} onChange={setModel} />
                    <button
                      type="button"
                      class="button button-primary"
                      disabled={!modelItem?.installed || s.works.length > 0}
                      onClick={() => attempt(async () => void (await transcribeItem(s, s.item, speech, project.language.split('-')[0])))}
                      data-testid="aps-proof"
                    >
                      Listen and compare
                    </button>
                  </div>
                  {modelItem && !modelItem.installed && (
                    <ul class="ai-model-list">
                      <ModelRow item={modelItem} p={progress[modelItem.id]} />
                    </ul>
                  )}
                </>
              ) : (
                <p class="aps-hint">Listening needs the desktop app. With subtitles opened in Edit, the comparison works here too.</p>
              ))}
            {proof && (
              <>
                <p data-testid="aps-match">
                  <b>{Math.round(proof.match * 1000) / 10}%</b> of the words were heard as written.{' '}
                  {issues.length
                    ? `${issues.length} ${issues.length === 1 ? 'place needs' : 'places need'} a look; the recogniser is sometimes the one that is wrong.`
                    : 'Nothing is missing, added or misread.'}
                </p>
                {issues.length > 0 && <TimelineView words label="Timeline of the chapter being compared" />}
                <ul class="aps-issues">
                  {issues.slice(0, 200).map((i) => (
                    <IssueRow key={keyOf(i)} issue={i} onSkip={() => setSkipped((v) => new Set([...v, keyOf(i)]))} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </section>

      {project1.length > 0 && (
        <section>
          <h3>The {words[project.kind].project} as a whole</h3>
          <Checks list={project1} />
        </section>
      )}
    </div>
  );
}
const keyOf = (i: Issue) => `${i.kind}/${i.block}/${i.start}/${i.heard}/${i.from}`;

const NAMES: Record<Issue['kind'], string> = { missing: 'Left out', extra: 'Added', different: 'Misread', twice: 'Said twice' };

function IssueRow({ issue: i, onSkip }: { issue: Issue; onSkip: () => void }) {
  const s = useStudio();
  const block = s.item.script.find((b) => b.id === i.block);
  const extra = i.kind === 'twice' || i.kind === 'extra';
  return (
    <li>
      <button type="button" class="aps-at" onClick={() => s.playRange(i.from, Math.max(i.to, i.from + RATE), 1.2)}>
        <Icon name="play" size={11} /> {clock(i.from)}
      </button>
      <span>
        <b>{NAMES[i.kind]}:</b>{' '}
        {extra ? (
          <q>{i.heard}</q>
        ) : (
          <>
            <q>{i.written}</q>
            {i.heard ? (
              <>
                {' '}
                was heard as <q>{i.heard}</q>
              </>
            ) : null}
          </>
        )}
        {block && <small>{around(block.text, i.start, i.end)}</small>}
      </span>
      <span class="aps-row">
        {extra ? (
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              s.select({ range: { from: i.from, to: i.to }, clips: new Set() });
              removeSelected(s);
            }}
          >
            Take it out
          </button>
        ) : (
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              s.playhead = i.from;
              s.show('record');
            }}
          >
            Read it again
          </button>
        )}
        <button type="button" class="button button-small button-quiet" onClick={onSkip}>
          It is fine
        </button>
      </span>
    </li>
  );
}
const around = (text: string, from: number, to: number) => {
  const a = Math.max(0, text.lastIndexOf(' ', Math.max(0, from - 40)));
  const b = text.indexOf(' ', Math.min(text.length, to + 40));
  return `${a > 0 ? '…' : ''}${text.slice(a, b < 0 ? undefined : b).trim()}${b < 0 ? '' : '…'}`;
};
