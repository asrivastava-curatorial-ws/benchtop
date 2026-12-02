/**
 * Your tools: each plugin appears as a tool of its own, in the sidebar, search, favourites and the
 * command palette, opened like any text tool.  Its code still runs only in the plugin sandbox.
 */
import { ToolError } from '../lib/errors';
import { describePlugin, loadPlugins, type PluginRecord, runPlugin } from '../lib/plugins';
import { type AnyToolSpec, defineTextTool, type ToolEntry } from './types';

export const USER_TOOL_PREFIX = 'plugin-';

export const isUserToolId = (id: string): boolean => id.startsWith(USER_TOOL_PREFIX);

export const pluginToolId = (pluginId: string): string => `${USER_TOOL_PREFIX}${pluginId}`;

export const pluginIdOf = (toolId: string): string => toolId.slice(USER_TOOL_PREFIX.length);

async function loadPluginTool(pluginId: string): Promise<{ default: AnyToolSpec }> {
  const record = loadPlugins().find((p) => p.id === pluginId);
  if (!record) throw new Error('This tool has been removed. Add it again in Plugins.');
  const info = await describePlugin(record.source);
  return {
    default: defineTextTool({
      input: info.input ? { label: 'Input', ...(info.sample ? { sample: info.sample } : {}) } : false,
      output: { language: info.language },
      options: info.options,
      live: info.live,
      // The run itself happens in the plugin's own sandboxed worker.
      mainThread: true,
      runOnEmpty: !info.input,
      ...(info.action ? { action: info.action } : info.input ? {} : { action: 'Generate' }),
      run: async (input, values) => {
        try {
          const result = await runPlugin(record.source, input, values);
          return { output: result.output, ...(result.info ? { info: result.info } : {}), ...(result.language ? { language: result.language } : {}) };
        } catch (error) {
          throw new ToolError(error instanceof Error ? error.message : String(error));
        }
      },
    }),
  };
}

/** One entry per plugin, kept while the plugin is unchanged so open tools are not reloaded. */
const entries = new Map<string, { record: PluginRecord; entry: ToolEntry }>();
let listed: { from: readonly PluginRecord[]; tools: readonly ToolEntry[] } | null = null;

function entryFor(record: PluginRecord): ToolEntry {
  const known = entries.get(record.id);
  if (known && known.record.source === record.source && known.record.name === record.name && known.record.description === record.description) return known.entry;
  const entry: ToolEntry = {
    id: pluginToolId(record.id),
    name: record.name,
    category: 'misc',
    kind: 'text',
    description: record.description || 'One of your own tools, added as a plugin.',
    keywords: ['plugin', 'your tools', 'my tools'],
    load: () => loadPluginTool(record.id),
  };
  entries.set(record.id, { record, entry });
  return entry;
}

/** Your tools, in the order they were added. */
export function userTools(): readonly ToolEntry[] {
  const plugins = loadPlugins();
  if (listed?.from !== plugins) listed = { from: plugins, tools: plugins.map(entryFor) };
  return listed.tools;
}

export function findUserTool(id: string): ToolEntry | undefined {
  if (!isUserToolId(id)) return undefined;
  return userTools().find((tool) => tool.id === id);
}
