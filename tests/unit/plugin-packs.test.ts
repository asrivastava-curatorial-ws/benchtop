import { describe, expect, it } from 'vitest';

// Plugins live in local storage; this file gives them an in-memory one.
const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, String(value)),
  removeItem: (key: string) => void memory.delete(key),
};

const { EXAMPLE_PLUGIN, loadPlugins, makePack, mergePlugins, onPluginsChange, parsePack, savePlugins } = await import('../../src/lib/plugins');
const { findTool, searchTools, TOOLS } = await import('../../src/tools/registry');
const { isUserToolId, pluginToolId, userTools } = await import('../../src/tools/user-tools');

const record = (id: string, name: string, source: string) => ({ id, name, description: `${name}.`, source, added: 1 });

describe('tool packs', () => {
  it('round-trip through a pack file', () => {
    const text = makePack('Museum tools', [record('p1', 'Accession numbers', EXAMPLE_PLUGIN)]);
    const pack = parsePack(text);
    expect(pack.name).toBe('Museum tools');
    expect(pack.tools).toEqual([{ name: 'Accession numbers', description: 'Accession numbers.', source: EXAMPLE_PLUGIN }]);
  });

  it('refuse files that are not packs', () => {
    expect(() => parsePack('benchtop.register({})')).toThrow('not valid JSON');
    expect(() => parsePack('{"app":"benchtop","type":"settings"}')).toThrow('not a Benchtop tool pack');
    expect(() => parsePack('{"app":"benchtop","type":"benchtop-tools","tools":[]}')).toThrow('no tools');
  });

  it('merge: the same code changes nothing, the same name replaces, the rest is added', () => {
    const installed = [record('p1', 'Upper', 'a'), record('p2', 'Lower', 'b')];
    const result = mergePlugins(installed, [
      { name: 'Upper', description: 'x', source: 'a' },
      { name: 'lower', description: 'New lower.', source: 'b2' },
      { name: 'Reverse', description: 'r', source: 'c' },
    ]);
    expect(result.unchanged.map((p) => p.id)).toEqual(['p1']);
    expect(result.updated).toEqual([{ id: 'p2', name: 'lower', description: 'New lower.', source: 'b2', added: 1 }]);
    expect(result.added.map((p) => p.name)).toEqual(['Reverse']);
    expect(result.plugins.map((p) => p.name)).toEqual(['Upper', 'lower', 'Reverse']);
  });
});

describe('your tools', () => {
  it('list each plugin as a tool that search and the router find', () => {
    let changes = 0;
    const stop = onPluginsChange(() => changes++);
    savePlugins([record('pabc', 'Accession numbers', EXAMPLE_PLUGIN)]);
    expect(changes).toBe(1);
    stop();
    const tools = userTools();
    expect(tools.map((t) => t.id)).toEqual(['plugin-pabc']);
    expect(isUserToolId(tools[0]?.id ?? '')).toBe(true);
    expect(findTool(pluginToolId('pabc'))).toBe(tools[0]);
    expect(searchTools('accession')[0]?.id).toBe('plugin-pabc');
    // Benchtop's own list stays as it is (docs/TOOLS.md and the counts).
    expect(TOOLS.some((t) => t.id === 'plugin-pabc')).toBe(false);
    // The same entry while the plugin is unchanged, so an open tool is not reloaded.
    expect(userTools()[0]).toBe(tools[0]);
    savePlugins([...loadPlugins().map((p) => ({ ...p }))]);
    expect(userTools()[0]).toBe(tools[0]);
    savePlugins([{ ...(loadPlugins()[0] as ReturnType<typeof loadPlugins>[number]), name: 'Accessions' }]);
    expect(userTools()[0]?.name).toBe('Accessions');
    savePlugins([]);
    expect(findTool('plugin-pabc')).toBeUndefined();
  });
});
