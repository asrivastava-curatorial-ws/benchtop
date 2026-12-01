/** The project list (the standalone app's home page), from the projects kept on this computer. */
import { AppHeader, AppShell, PascalMark, SECONDARY_PILL } from '@/components/app-shell';
import { CreateProjectButton } from '@/components/create-project-button';
import { SceneCard, type SceneCardData } from '@/components/scene-card';
import { useEffect, useRef, useState } from 'react';
import { listScenes, newId } from './local-api';
import { navigate, useHref } from './router';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** `Project #n`: one past the highest number still in use, never below the count. */
function nextProjectNumber(names: string[]): number {
  const highest = names.reduce((max, name) => {
    const match = /^Project #(\d+)$/.exec(name.trim());
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return Math.max(highest, names.length) + 1;
}

export function Home() {
  const { version } = useHref();
  const [scenes, setScenes] = useState<SceneCardData[] | null>(null);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a refresh bumps the version
  useEffect(() => {
    void listScenes().then((list) =>
      setScenes(list.map((scene) => ({ ...scene, updatedLabel: dateFormat.format(new Date(scene.updatedAt)) }))),
    );
  }, [version]);

  const importFile = async (file: File) => {
    setProblem('');
    try {
      const parsed = JSON.parse(await file.text()) as { nodes?: unknown; graph?: { nodes?: unknown }; name?: string };
      const graph = parsed.graph && typeof parsed.graph === 'object' ? parsed.graph : parsed;
      if (!graph || typeof (graph as { nodes?: unknown }).nodes !== 'object') throw new Error('This file is not a Pascal scene (no nodes in it).');
      const response = await fetch('/api/scenes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: newId(), name: parsed.name ?? file.name.replace(/\.json$/i, ''), graph }),
      });
      const meta = (await response.json()) as { id: string };
      navigate(`/project/${meta.id}`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  if (scenes === null) return null;
  const nextNumber = nextProjectNumber(scenes.map((scene) => scene.name));
  const importButton = (
    <>
      <button className={SECONDARY_PILL} onClick={() => picker.current?.click()} type="button">
        Open a scene file…
      </button>
      <input
        accept=".json,application/json"
        aria-label="Scene file"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void importFile(file);
        }}
        ref={picker}
        type="file"
      />
    </>
  );

  return (
    <AppShell>
      <AppHeader>
        {importButton}
        <CreateProjectButton nextNumber={nextNumber} />
      </AppHeader>
      <main className="mx-auto max-w-6xl px-6 py-10">
        {problem && <p className="mb-4 text-destructive text-sm">{problem}</p>}
        {scenes.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-32 text-center">
            <PascalMark className="h-10 w-10" />
            <p className="max-w-xs text-muted-foreground text-sm">Your projects live here, on this computer. Start one to begin designing.</p>
            <CreateProjectButton nextNumber={nextNumber} />
          </div>
        ) : (
          <>
            <h1 className="mb-6 font-semibold text-lg">Projects</h1>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {scenes.map((scene) => (
                <SceneCard key={scene.id} scene={scene} />
              ))}
            </ul>
          </>
        )}
      </main>
    </AppShell>
  );
}
