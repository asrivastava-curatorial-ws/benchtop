/** One project in the editor (the standalone app's /project/<id> page). */
import { AppCard, PRIMARY_PILL } from '@/components/app-shell';
import { SceneLoader, type SceneMeta } from '@/components/scene-loader';
import { cn } from '@/lib/utils';
import type { SceneGraph } from '@pascal-app/editor';
import { useEffect, useState } from 'react';
import { loadScene } from './local-api';

type Loaded = { state: 'loading' } | { state: 'missing' } | { state: 'ready'; meta: SceneMeta; graph: SceneGraph };

export function Project({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    setLoaded({ state: 'loading' });
    void loadScene(id).then((scene) => {
      if (!scene) return setLoaded({ state: 'missing' });
      const { graph, ...meta } = scene;
      setLoaded({ state: 'ready', meta: meta as SceneMeta, graph: graph as SceneGraph });
    });
  }, [id]);
  if (loaded.state === 'loading') return null;
  if (loaded.state === 'missing') {
    return (
      <AppCard>
        <h1 className="mt-6 font-semibold text-lg">Project not found</h1>
        <p className="mt-1 text-muted-foreground text-sm">There is no project with this id on this computer.</p>
        <a className={cn(PRIMARY_PILL, 'mt-5')} href="#/">
          All projects
        </a>
      </AppCard>
    );
  }
  return <SceneLoader key={id} initialScene={loaded.graph} meta={loaded.meta} />;
}
