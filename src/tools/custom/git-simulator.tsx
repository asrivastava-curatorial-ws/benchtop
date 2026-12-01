/** Learn Git Branching-style sandbox: type git commands and watch the commit graph change. */
import { useRef, useState } from 'preact/hooks';
import { ancestors, cloneRepo, GOALS, initRepo, type Repo, run } from '../../lib/git-sim';
import { defineWorkspaceTool } from '../types';

const LANE_COLOURS = ['#17694e', '#3c6fb0', '#c46a1d', '#7553a8', '#b2475a', '#2b8790', '#9a7d1e'];

function Graph({ repo }: { repo: Repo }) {
  const commits = [...repo.commits.values()];
  const reachable = new Set<string>();
  for (const tip of [...repo.branches.values(), ...repo.tags.values(), repo.head.commit]) for (const id of ancestors(repo, tip)) reachable.add(id);
  const lanes: string[] = [];
  for (const c of commits) if (!lanes.includes(c.lane)) lanes.push(c.lane);
  const order = commits.map((c) => c.id);
  const x = (id: string): number => 50 + order.indexOf(id) * 70;
  const y = (id: string): number => 60 + lanes.indexOf(repo.commits.get(id)?.lane ?? 'main') * 70;
  const width = 100 + commits.length * 70;
  const height = 100 + lanes.length * 70;
  const head = repo.head.branch ? (repo.branches.get(repo.head.branch) ?? '') : repo.head.commit;
  const labels = new Map<string, string[]>();
  for (const [b, id] of repo.branches) labels.set(id, [...(labels.get(id) ?? []), `${b === repo.head.branch ? '* ' : ''}${b}`]);
  for (const [t, id] of repo.tags) labels.set(id, [...(labels.get(id) ?? []), `🏷 ${t}`]);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Commit graph" data-testid="git-graph" style={{ maxWidth: 'none' }}>
      <title>Commit graph</title>
      {commits.flatMap((c) =>
        c.parents.map((p) => {
          const x1 = x(p);
          const y1 = y(p);
          const x2 = x(c.id);
          const y2 = y(c.id);
          return (
            <path
              key={`${p}-${c.id}`}
              d={`M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`}
              fill="none"
              stroke="#9aa6b0"
              stroke-width="2"
              opacity={reachable.has(c.id) ? 1 : 0.3}
            />
          );
        }),
      )}
      {commits.map((c) => {
        const colour = LANE_COLOURS[lanes.indexOf(c.lane) % LANE_COLOURS.length];
        const cx = x(c.id);
        const cy = y(c.id);
        return (
          <g key={c.id} opacity={reachable.has(c.id) ? 1 : 0.3}>
            <title>{`${c.id}: ${c.message}${c.copyOf ? ` (copy of ${c.copyOf})` : ''}`}</title>
            <circle cx={cx} cy={cy} r={16} fill={colour} stroke={c.id === head ? '#19222a' : '#fff'} stroke-width={c.id === head ? 4 : 2} stroke-dasharray={c.copyOf ? '4 3' : undefined} />
            <text x={cx} y={cy + 4} text-anchor="middle" font-size="11" fill="#fff" font-family="JetBrains Mono, monospace">
              {c.id}
            </text>
            {(labels.get(c.id) ?? []).map((l, i) => (
              <text key={l} x={cx} y={cy - 24 - i * 14} text-anchor="middle" font-size="11" font-weight={l.startsWith('*') ? 700 : 400} fill="#19222a" font-family="Barlow, sans-serif">
                {l}
              </text>
            ))}
          </g>
        );
      })}
      {!repo.head.branch && (
        <text x={x(repo.head.commit)} y={y(repo.head.commit) + 34} text-anchor="middle" font-size="11" fill="#b2475a" font-family="Barlow, sans-serif">
          HEAD (detached)
        </text>
      )}
    </svg>
  );
}

function GitSimulator() {
  const [history, setHistory] = useState<Repo[]>(() => [initRepo()]);
  const [log, setLog] = useState<{ cmd: string; out: string; error?: boolean }[]>([]);
  const [command, setCommand] = useState('');
  const [goal, setGoal] = useState(1);
  const input = useRef<HTMLInputElement>(null);
  const repo = history[history.length - 1] ?? initRepo();
  const execute = (line: string): void => {
    const cmds = line
      .split(/;|&&/)
      .map((c) => c.trim())
      .filter(Boolean);
    let next = cloneRepo(repo);
    const entries: { cmd: string; out: string; error?: boolean }[] = [];
    for (const cmd of cmds) {
      try {
        entries.push({ cmd, out: run(next, cmd) });
      } catch (error) {
        entries.push({ cmd, out: error instanceof Error ? error.message : String(error), error: true });
        next = cloneRepo(next);
      }
    }
    setHistory([...history, next]);
    setLog([...log, ...entries]);
    setCommand('');
  };
  const current = GOALS[goal];
  return (
    <section class="ws-main" data-testid="git-simulator">
      <div class="ws-toolbar">
        <label>
          Exercise{' '}
          <select value={goal} onChange={(e) => setGoal(Number(e.currentTarget.value))}>
            {GOALS.map((g, i) => (
              <option key={g.title} value={i}>
                {i + 1}. {g.title}
              </option>
            ))}
          </select>
        </label>
        {current && (
          <span class={`ws-pill${current.check(repo) ? '' : ' is-warn'}`} data-testid="git-goal">
            {current.check(repo) ? 'Done ✓' : 'Not yet'}
          </span>
        )}
        <span class="grow" />
        <button type="button" class="button button-small" onClick={() => history.length > 1 && setHistory(history.slice(0, -1))} disabled={history.length < 2}>
          Undo
        </button>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() => {
            setHistory([initRepo()]);
            setLog([]);
          }}
        >
          Start again
        </button>
      </div>
      {current && <p class="ws-muted">Hint: {current.hint}</p>}
      <div style={{ overflowX: 'auto', border: '1px solid var(--line)', borderRadius: '8px', background: '#fff' }}>
        <Graph repo={repo} />
      </div>
      <form
        class="ws-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          if (command.trim()) execute(command);
          input.current?.focus();
        }}
      >
        <span class="mono">$</span>
        <input
          ref={input}
          class="mono grow"
          value={command}
          onInput={(e) => setCommand(e.currentTarget.value)}
          placeholder="git commit -m 'first'  ·  git switch -c feature  ·  git merge feature"
          aria-label="Git command"
          data-testid="git-command"
        />
        <button type="submit" class="button button-small" data-testid="git-run">
          Run
        </button>
      </form>
      <pre class="mono" style={{ maxHeight: '220px', overflow: 'auto', margin: 0, background: 'var(--bg)', padding: '8px', borderRadius: '6px' }} data-testid="git-log">
        {log.length ? log.map((l) => `$ git ${l.cmd.replace(/^git\s+/, '')}\n${l.out}`).join('\n') : 'Commands you run appear here. Several can be joined with ; or &&.'}
      </pre>
    </section>
  );
}

export default defineWorkspaceTool(GitSimulator);
