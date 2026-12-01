import { ToolError } from '../../lib/errors';
import { ALL_FEATURES, loadWabt, wabtError } from '../../lib/wabt';
import { functionType, readWasmInfo } from '../../lib/wasm-info';
import { defineTextTool, type Field } from '../types';

/** (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)) */
export const ADD_WASM = '00 61 73 6d 01 00 00 00 01 07 01 60 02 7f 7f 01 7f 03 02 01 00 07 07 01 03 61 64 64 00 00 0a 09 01 07 00 20 00 20 01 6a 0b';

export function bytesFromText(text: string): Uint8Array {
  const hex = text.replace(/0x/gi, '').replace(/[\s,:]/g, '');
  if (/^([0-9a-fA-F]{2})+$/.test(hex)) return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  try {
    return Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
  } catch {
    throw new ToolError('Typed input is read as hex or Base64 bytes; open a .wasm file to inspect it directly.');
  }
}

export default defineTextTool({
  input: { label: 'WebAssembly module (.wasm, hex or Base64)', binary: true, accept: '.wasm', sample: ADD_WASM, placeholder: 'Open a .wasm file' },
  output: { label: 'Result' },
  options: [
    {
      key: 'view',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'wat', label: 'Disassembly (WAT)' },
        { value: 'summary', label: 'Sections, imports and exports' },
      ],
      default: 'wat',
    },
    { key: 'fold', label: 'Fold expressions', type: 'toggle', default: false, showIf: (v) => v.view === 'wat' },
    { key: 'names', label: 'Invent names for unnamed items', type: 'toggle', default: true, showIf: (v) => v.view === 'wat' },
  ],
  async run(input, o, ctx) {
    const bytes = ctx.file ? ctx.file.bytes : bytesFromText(input);
    const info = readWasmInfo(bytes);
    let compileError = '';
    try {
      new WebAssembly.Module(new Uint8Array(bytes));
    } catch (error) {
      compileError = error instanceof Error ? error.message : String(error);
    }
    const ownFunctions = info.functions.length;
    const importedFunctions = info.imports.filter((item) => item.kind === 'func').length;
    const fields: Field[] = [
      { label: 'Size', value: `${bytes.length.toLocaleString('en')} bytes` },
      { label: 'Version', value: String(info.version) },
      { label: 'Functions', value: `${ownFunctions} (+${importedFunctions} imported)` },
      { label: 'Imports', value: String(info.imports.length) },
      { label: 'Exports', value: String(info.exports.length) },
      { label: 'Valid in this engine', value: compileError ? 'No' : 'Yes' },
    ];
    const warnings = compileError ? [`The WebAssembly engine refuses this module: ${compileError}`] : [];
    if (o.view === 'summary') {
      const lines = [
        'Sections',
        ...info.sections.map((s) => `  ${s.name.padEnd(22)} offset ${String(s.offset).padStart(8)}  ${String(s.size).padStart(8)} bytes${s.count !== undefined ? `  ${s.count} entries` : ''}`),
      ];
      if (info.imports.length) lines.push('', 'Imports', ...info.imports.map((item) => `  ${item.kind.padEnd(7)} ${item.module}.${item.name}  ${item.detail}`));
      if (info.exports.length)
        lines.push('', 'Exports', ...info.exports.map((item) => `  ${item.kind.padEnd(7)} ${item.name}${item.kind === 'func' ? `  ${functionType(info, item.index)}` : ''}  (index ${item.index})`));
      if (info.memories.length) lines.push('', 'Memories (64 KiB pages)', ...info.memories.map((m, i) => `  memory ${i}: ${m}`));
      if (info.start !== undefined) lines.push('', `Start function: ${info.start}`);
      if (info.customs.length) lines.push('', `Custom sections: ${info.customs.join(', ')}`);
      return { output: lines.join('\n'), fields, warnings };
    }
    const wabt = await loadWabt();
    let module: ReturnType<typeof wabt.readWasm> | null = null;
    try {
      module = wabt.readWasm(bytes, { readDebugNames: true, ...ALL_FEATURES });
      if (o.names) {
        module.generateNames();
        module.applyNames();
      }
      let validation = '';
      try {
        module.validate();
      } catch (error) {
        validation = wabtError(error);
      }
      if (validation) warnings.push(`WABT validation: ${validation}`);
      return { output: module.toText({ foldExprs: o.fold, inlineExport: true }), fields, warnings };
    } catch (error) {
      throw new ToolError(`The module could not be disassembled: ${wabtError(error)}`);
    } finally {
      module?.destroy();
    }
  },
});
