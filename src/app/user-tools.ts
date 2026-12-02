/** Your own tools (plugins) for the app shell, kept up to date as plugins are added or removed. */
import { useEffect, useState } from 'preact/hooks';
import { onPluginsChange } from '../lib/plugins';
import type { ToolEntry } from '../tools/types';
import { userTools } from '../tools/user-tools';

export function useUserTools(): readonly ToolEntry[] {
  const [tools, setTools] = useState(userTools);
  useEffect(() => {
    setTools(userTools());
    return onPluginsChange(() => setTools(userTools()));
  }, []);
  return tools;
}
