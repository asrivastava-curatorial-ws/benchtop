import { defineTextTool } from '../types';

const PRECISION: Record<string, number> = { fp32: 4, fp16: 2, bf16: 2, fp8: 1, int8: 1, q6: 0.8125, q5: 0.6875, int4: 0.5, q3: 0.4375 };

/** Memory to run (or train) a transformer: weights, KV cache and activations, in bytes. */
export function vram(o: {
  params: number;
  precision: string;
  layers: number;
  hidden: number;
  kvHeads: number;
  heads: number;
  context: number;
  batch: number;
  kvPrecision: string;
  training: boolean;
}): { weights: number; kv: number; overhead: number; optimizer: number; total: number } {
  const p = o.params * 1e9;
  const weights = p * (PRECISION[o.precision] ?? 2);
  const headDim = o.hidden / Math.max(1, o.heads);
  const kv = 2 * o.layers * o.kvHeads * headDim * o.context * o.batch * (PRECISION[o.kvPrecision] ?? 2);
  const optimizer = o.training ? p * (4 + 4 + 4 + 2) : 0; // fp32 master copy, Adam m and v, fp16 gradients
  const overhead = 0.1 * (weights + kv) + 0.5e9;
  return { weights, kv, overhead, optimizer, total: weights + kv + overhead + optimizer };
}

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(2)} GiB`;
const money = (v: number, cur: string) => `${cur}${v < 1 ? v.toFixed(4) : v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export default defineTextTool({
  input: { label: 'Notes (optional)', sample: '', placeholder: 'Optional notes kept with the result' },
  output: { label: 'Estimate' },
  runOnEmpty: true,
  options: [
    {
      key: 'what',
      label: 'Calculate',
      type: 'segmented',
      choices: [
        { value: 'vram', label: 'GPU memory (VRAM)' },
        { value: 'cost', label: 'API cost' },
      ],
      default: 'vram',
    },
    { key: 'params', label: 'Parameters (billions)', type: 'number', default: 8, min: 0.01, max: 2000, step: 0.1, showIf: (v) => v.what === 'vram' },
    {
      key: 'precision',
      label: 'Weights stored as',
      type: 'select',
      choices: [
        { value: 'fp32', label: 'FP32 (4 bytes)' },
        { value: 'bf16', label: 'BF16 / FP16 (2 bytes)' },
        { value: 'fp8', label: 'FP8 / INT8 (1 byte)' },
        { value: 'q6', label: 'Q6_K (~6.5 bits)' },
        { value: 'q5', label: 'Q5_K (~5.5 bits)' },
        { value: 'int4', label: 'Q4 / INT4 (~4 bits)' },
        { value: 'q3', label: 'Q3_K (~3.5 bits)' },
      ],
      default: 'bf16',
      showIf: (v) => v.what === 'vram',
    },
    { key: 'layers', label: 'Layers', type: 'number', default: 32, min: 1, max: 400, step: 1, showIf: (v) => v.what === 'vram' },
    { key: 'hidden', label: 'Hidden size', type: 'number', default: 4096, min: 64, max: 65536, step: 64, showIf: (v) => v.what === 'vram' },
    { key: 'heads', label: 'Attention heads', type: 'number', default: 32, min: 1, max: 512, step: 1, showIf: (v) => v.what === 'vram' },
    { key: 'kvHeads', label: 'Key/value heads (GQA)', type: 'number', default: 8, min: 1, max: 512, step: 1, showIf: (v) => v.what === 'vram' },
    { key: 'context', label: 'Context length (tokens)', type: 'number', default: 8192, min: 128, max: 2000000, step: 128, showIf: (v) => v.what === 'vram' },
    { key: 'batch', label: 'Concurrent sequences', type: 'number', default: 1, min: 1, max: 1024, step: 1, showIf: (v) => v.what === 'vram' },
    {
      key: 'kvPrecision',
      label: 'KV cache as',
      type: 'select',
      choices: [
        { value: 'fp16', label: 'FP16' },
        { value: 'fp8', label: 'FP8 / Q8' },
        { value: 'int4', label: 'Q4' },
      ],
      default: 'fp16',
      showIf: (v) => v.what === 'vram',
    },
    { key: 'training', label: 'Full fine-tuning (Adam)', type: 'toggle', default: false, showIf: (v) => v.what === 'vram' },
    { key: 'inTokens', label: 'Input tokens per request', type: 'number', default: 1500, min: 0, max: 10000000, step: 100, showIf: (v) => v.what === 'cost' },
    { key: 'outTokens', label: 'Output tokens per request', type: 'number', default: 400, min: 0, max: 10000000, step: 50, showIf: (v) => v.what === 'cost' },
    { key: 'requests', label: 'Requests per day', type: 'number', default: 1000, min: 0, max: 100000000, step: 10, showIf: (v) => v.what === 'cost' },
    { key: 'inPrice', label: 'Price per million input tokens', type: 'number', default: 1, min: 0, max: 1000, step: 0.01, showIf: (v) => v.what === 'cost' },
    { key: 'outPrice', label: 'Price per million output tokens', type: 'number', default: 4, min: 0, max: 1000, step: 0.01, showIf: (v) => v.what === 'cost' },
    { key: 'cached', label: 'Share of input served from cache (%)', type: 'number', default: 0, min: 0, max: 100, step: 5, showIf: (v) => v.what === 'cost' },
    { key: 'cachePrice', label: 'Price per million cached input tokens', type: 'number', default: 0.25, min: 0, max: 1000, step: 0.01, showIf: (v) => v.what === 'cost' },
    { key: 'currency', label: 'Currency sign', type: 'text', default: '$', showIf: (v) => v.what === 'cost' },
  ],
  run(input, o) {
    if (o.what === 'cost') {
      const cachedShare = Number(o.cached) / 100;
      const perRequest = (Number(o.inTokens) * ((1 - cachedShare) * Number(o.inPrice) + cachedShare * Number(o.cachePrice)) + Number(o.outTokens) * Number(o.outPrice)) / 1e6;
      const daily = perRequest * Number(o.requests);
      const cur = String(o.currency);
      return {
        output: `Per request: ${money(perRequest, cur)}\nPer day:     ${money(daily, cur)}\nPer month:   ${money(daily * 30.44, cur)}\nPer year:    ${money(daily * 365, cur)}${input.trim() ? `\n\n${input.trim()}` : ''}`,
        fields: [{ label: 'Tokens per day', value: ((Number(o.inTokens) + Number(o.outTokens)) * Number(o.requests)).toLocaleString() }],
        info: 'Prices change often and differ by provider and tier: type the current ones from the provider’s pricing page. Benchtop includes none, so nothing here goes stale.',
      };
    }
    const r = vram({
      params: Number(o.params),
      precision: String(o.precision),
      layers: Number(o.layers),
      hidden: Number(o.hidden),
      heads: Number(o.heads),
      kvHeads: Number(o.kvHeads),
      context: Number(o.context),
      batch: Number(o.batch),
      kvPrecision: String(o.kvPrecision),
      training: !!o.training,
    });
    const cards = [8, 12, 16, 24, 32, 48, 80, 96, 141];
    const fits = cards.find((c) => c * 1024 ** 3 >= r.total);
    return {
      output: [
        `Weights        ${gb(r.weights)}`,
        `KV cache       ${gb(r.kv)}`,
        ...(o.training ? [`Optimizer etc. ${gb(r.optimizer)}`] : []),
        `Overhead       ${gb(r.overhead)}`,
        '',
        `Total          ${gb(r.total)}`,
      ].join('\n'),
      fields: [
        { label: 'Total', value: gb(r.total) },
        { label: 'Smallest common GPU that fits', value: fits ? `${fits} GB` : 'more than one GPU' },
      ],
      info: 'An estimate: frameworks differ (activation memory, CUDA context, fragmentation). Read layers, heads and hidden size from the model’s config.json.',
    };
  },
});
