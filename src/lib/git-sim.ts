/** A tiny in-memory Git model for teaching branches, merges, rebases and resets. */

export interface Commit {
  readonly id: string;
  readonly parents: string[];
  readonly message: string;
  /** The lane it was drawn in (the branch it was made on). */
  readonly lane: string;
  /** For copies made by rebase and cherry-pick: the commit copied. */
  readonly copyOf?: string;
}

export interface Repo {
  commits: Map<string, Commit>;
  branches: Map<string, string>;
  tags: Map<string, string>;
  /** A branch name, or a commit id when detached. */
  head: { branch: string | null; commit: string };
  counter: number;
}

export function initRepo(): Repo {
  const root: Commit = { id: 'C0', parents: [], message: 'Initial commit', lane: 'main' };
  return { commits: new Map([[root.id, root]]), branches: new Map([['main', 'C0']]), tags: new Map(), head: { branch: 'main', commit: 'C0' }, counter: 1 };
}

export function cloneRepo(r: Repo): Repo {
  return { commits: new Map(r.commits), branches: new Map(r.branches), tags: new Map(r.tags), head: { ...r.head }, counter: r.counter };
}

const headCommit = (r: Repo): string => (r.head.branch ? (r.branches.get(r.head.branch) ?? r.head.commit) : r.head.commit);

export function resolve(r: Repo, ref: string): string {
  const m = /^(.+?)((?:[~^]\d*)*)$/.exec(ref.trim());
  let base = m?.[1] ?? ref;
  let id = base === 'HEAD' ? headCommit(r) : (r.branches.get(base) ?? r.tags.get(base) ?? (r.commits.has(base) ? base : ''));
  if (!id) throw new Error(`"${ref}" is not a branch, tag or commit.`);
  for (const step of (m?.[2] ?? '').match(/[~^]\d*/g) ?? []) {
    const n = step.length > 1 ? Number(step.slice(1)) : 1;
    if (step.startsWith('~')) {
      for (let i = 0; i < n; i++) {
        const parent = r.commits.get(id)?.parents[0];
        if (!parent) throw new Error(`${ref} goes back past the first commit.`);
        id = parent;
      }
    } else {
      const parent = r.commits.get(id)?.parents[n - 1];
      if (!parent) throw new Error(`${ref}: that parent does not exist.`);
      id = parent;
    }
  }
  base = id;
  return base;
}

export function ancestors(r: Repo, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const c = stack.pop() ?? '';
    if (out.has(c)) continue;
    out.add(c);
    for (const p of r.commits.get(c)?.parents ?? []) stack.push(p);
  }
  return out;
}

function newCommit(r: Repo, parents: string[], message: string, copyOf?: string): string {
  const id = `C${r.counter++}`;
  const lane = r.head.branch ?? r.commits.get(parents[0] ?? '')?.lane ?? 'main';
  r.commits.set(id, { id, parents, message, lane, ...(copyOf ? { copyOf } : {}) });
  return id;
}

function moveHead(r: Repo, id: string): void {
  if (r.head.branch) r.branches.set(r.head.branch, id);
  r.head.commit = id;
}

/** Runs one git command; returns what git would print. */
export function run(r: Repo, line: string): string {
  const args = (line.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^["']|["']$/g, ''));
  if (args[0] === 'git') args.shift();
  const cmd = args.shift() ?? '';
  const flag = (f: string): boolean => {
    const i = args.indexOf(f);
    if (i === -1) return false;
    args.splice(i, 1);
    return true;
  };
  const option = (f: string): string | undefined => {
    const i = args.indexOf(f);
    if (i === -1) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  switch (cmd) {
    case 'commit': {
      const message = option('-m') ?? `Commit ${r.counter}`;
      const amend = flag('--amend');
      const current = headCommit(r);
      const parents = amend ? (r.commits.get(current)?.parents ?? []) : [current];
      const id = newCommit(r, parents, message);
      moveHead(r, id);
      return `[${r.head.branch ?? 'detached HEAD'} ${id}] ${message}`;
    }
    case 'branch': {
      if (flag('-d') || flag('-D')) {
        const name = args[0] ?? '';
        if (!r.branches.has(name)) throw new Error(`branch '${name}' not found.`);
        if (r.head.branch === name) throw new Error(`Cannot delete branch '${name}' checked out.`);
        r.branches.delete(name);
        return `Deleted branch ${name}.`;
      }
      const name = args[0];
      if (!name) return [...r.branches.keys()].map((b) => `${b === r.head.branch ? '* ' : '  '}${b}`).join('\n');
      if (r.branches.has(name)) throw new Error(`a branch named '${name}' already exists.`);
      r.branches.set(name, resolve(r, args[1] ?? 'HEAD'));
      return `Created branch ${name}.`;
    }
    case 'checkout':
    case 'switch': {
      if (flag('-b') || flag('-c')) {
        const name = args[0] ?? '';
        if (!name) throw new Error('Give the new branch a name.');
        if (r.branches.has(name)) throw new Error(`a branch named '${name}' already exists.`);
        r.branches.set(name, resolve(r, args[1] ?? 'HEAD'));
        r.head = { branch: name, commit: r.branches.get(name) ?? '' };
        return `Switched to a new branch '${name}'`;
      }
      const target = args[0] ?? '';
      if (r.branches.has(target)) {
        r.head = { branch: target, commit: r.branches.get(target) ?? '' };
        return `Switched to branch '${target}'`;
      }
      r.head = { branch: null, commit: resolve(r, target) };
      return `HEAD is now at ${r.head.commit} (detached)`;
    }
    case 'merge': {
      const other = resolve(r, args[0] ?? '');
      const current = headCommit(r);
      if (ancestors(r, current).has(other)) return 'Already up to date.';
      if (ancestors(r, other).has(current) && !flag('--no-ff')) {
        moveHead(r, other);
        return `Fast-forward to ${other}`;
      }
      const id = newCommit(r, [current, other], `Merge ${args[0]} into ${r.head.branch ?? 'HEAD'}`);
      moveHead(r, id);
      return `Merge made by the 'ort' strategy: ${id}`;
    }
    case 'rebase': {
      const onto = resolve(r, args[0] ?? '');
      const current = headCommit(r);
      const base = ancestors(r, onto);
      if (base.has(current)) {
        moveHead(r, onto);
        return `Fast-forwarded to ${onto}.`;
      }
      // Commits on this branch that the target does not have, oldest first.
      const mine: string[] = [];
      let c: string | undefined = current;
      while (c && !base.has(c)) {
        mine.unshift(c);
        c = r.commits.get(c)?.parents[0];
      }
      let tip = onto;
      for (const id of mine) {
        const original = r.commits.get(id);
        if (!original || original.parents.length > 1) continue;
        tip = newCommit(r, [tip], original.message, id);
      }
      moveHead(r, tip);
      return `Successfully rebased ${mine.length} commit(s) onto ${args[0]}.`;
    }
    case 'cherry-pick': {
      const out: string[] = [];
      for (const ref of args) {
        const source = r.commits.get(resolve(r, ref));
        if (!source) continue;
        const id = newCommit(r, [headCommit(r)], source.message, source.id);
        moveHead(r, id);
        out.push(`[${r.head.branch ?? 'detached'} ${id}] ${source.message}`);
      }
      return out.join('\n') || 'Nothing to pick.';
    }
    case 'reset': {
      flag('--hard');
      flag('--soft');
      flag('--mixed');
      const target = resolve(r, args[0] ?? 'HEAD');
      moveHead(r, target);
      return `HEAD is now at ${target}`;
    }
    case 'revert': {
      const source = r.commits.get(resolve(r, args[0] ?? 'HEAD'));
      if (!source) throw new Error('Nothing to revert.');
      const id = newCommit(r, [headCommit(r)], `Revert "${source.message}"`);
      moveHead(r, id);
      return `[${r.head.branch ?? 'detached'} ${id}] Revert "${source.message}"`;
    }
    case 'tag': {
      const name = args[0];
      if (!name) return [...r.tags.keys()].join('\n');
      r.tags.set(name, resolve(r, args[1] ?? 'HEAD'));
      return '';
    }
    case 'log': {
      const lines: string[] = [];
      let c: string | undefined = headCommit(r);
      while (c && lines.length < 30) {
        const commit = r.commits.get(c);
        if (!commit) break;
        lines.push(`${commit.id}  ${commit.message}${commit.parents.length > 1 ? '  (merge)' : ''}`);
        c = commit.parents[0];
      }
      return lines.join('\n');
    }
    case 'status':
      return r.head.branch ? `On branch ${r.head.branch}` : `HEAD detached at ${r.head.commit}`;
    default:
      throw new Error(`git ${cmd}: this simulator knows commit, branch, checkout, switch, merge, rebase, cherry-pick, reset, revert, tag, log and status.`);
  }
}

export interface Goal {
  readonly title: string;
  readonly hint: string;
  readonly check: (r: Repo) => boolean;
}

export const GOALS: readonly Goal[] = [
  { title: 'Make two commits on main', hint: 'git commit, twice', check: (r) => ancestors(r, r.branches.get('main') ?? '').size >= 3 },
  {
    title: 'Create a branch called feature, commit on it, and merge it into main',
    hint: 'git switch -c feature · git commit · git switch main · git merge feature',
    check: (r) => [...r.commits.values()].some((c) => c.parents.length === 2) && Boolean(r.branches.get('feature')) && ancestors(r, r.branches.get('main') ?? '').has(r.branches.get('feature') ?? ''),
  },
  {
    title: 'Rebase feature onto main so the history is a straight line',
    hint: 'Commit on both branches, then on feature: git rebase main',
    check: (r) => {
      const f = r.branches.get('feature');
      const m = r.branches.get('main');
      return Boolean(f && m && f !== m && ancestors(r, f).has(m) && [...r.commits.values()].some((c) => c.copyOf));
    },
  },
  {
    title: 'Undo the last commit on main with reset',
    hint: 'git reset HEAD~1 (main must have moved back)',
    check: (r) => [...r.commits.keys()].some((id) => !ancestors(r, r.branches.get('main') ?? '').has(id) && ![...r.branches.values()].some((b) => ancestors(r, b).has(id))),
  },
];
