import { inflateSync } from 'fflate';
import { ToolError } from '../../lib/errors';
import { imageKind, readWebpMetadata } from '../../lib/metadata';
import { defineTextTool } from '../types';

export interface Finding {
  readonly label: string;
  readonly value: string;
}

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** Text chunks of a PNG (tEXt, zTXt, iTXt) and whether it carries a C2PA manifest (caBX). */
export function pngText(b: Uint8Array): { text: Record<string, string>; c2pa: boolean } {
  const text: Record<string, string> = {};
  let c2pa = false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 8; p + 8 <= b.length; ) {
    const len = v.getUint32(p);
    const type = latin1(b.subarray(p + 4, p + 8));
    const data = b.subarray(p + 8, p + 8 + len);
    if (type === 'tEXt') {
      const z = data.indexOf(0);
      text[latin1(data.subarray(0, z))] = latin1(data.subarray(z + 1));
    } else if (type === 'zTXt') {
      const z = data.indexOf(0);
      try {
        text[latin1(data.subarray(0, z))] = latin1(inflateSync(data.subarray(z + 2)));
      } catch {
        /* damaged */
      }
    } else if (type === 'iTXt') {
      const z = data.indexOf(0);
      const key = latin1(data.subarray(0, z));
      const compressed = data[z + 1] === 1;
      let q = z + 3;
      q = data.indexOf(0, q) + 1; // language tag
      q = data.indexOf(0, q) + 1; // translated keyword
      const body = data.subarray(q);
      try {
        text[key] = utf8(compressed ? inflateSync(body.subarray(2)) : body);
      } catch {
        /* damaged */
      }
    } else if (type === 'caBX') c2pa = true;
    if (type === 'IEND') break;
    p += 12 + len;
  }
  return { text, c2pa };
}

/** Readable strings in EXIF/XMP and whether a JPEG carries C2PA (JUMBF in APP11). */
export function jpegText(b: Uint8Array): { blobs: string[]; c2pa: boolean } {
  const blobs: string[] = [];
  let c2pa = false;
  for (let p = 2; p + 4 < b.length; ) {
    if (b[p] !== 0xff) break;
    const marker = b[p + 1] as number;
    if (marker === 0xda || marker === 0xd9) break;
    const len = ((b[p + 2] as number) << 8) | (b[p + 3] as number);
    const seg = b.subarray(p + 4, p + 2 + len);
    if (marker === 0xe1 || marker === 0xfe) blobs.push(latin1(seg));
    if (marker === 0xeb && latin1(seg).includes('c2pa')) c2pa = true;
    p += 2 + len;
  }
  return { blobs, c2pa };
}

const GENERATORS: [RegExp, string][] = [
  [/Midjourney/i, 'Midjourney'],
  [/DALL[·-]?E|OpenAI/i, 'OpenAI (DALL·E / ChatGPT images)'],
  [/Adobe Firefly/i, 'Adobe Firefly'],
  [/NovelAI/i, 'NovelAI'],
  [/Stable Diffusion|sd_model|Steps: \d+, Sampler/i, 'Stable Diffusion (Automatic1111 / Forge)'],
  [/ComfyUI|"class_type"/, 'ComfyUI'],
  [/InvokeAI|invokeai_metadata/i, 'InvokeAI'],
  [/Imagen|Gemini|SynthID/i, 'Google (Imagen / Gemini)'],
  [/Leonardo/i, 'Leonardo.ai'],
  [/trainedAlgorithmicMedia/, 'marked as AI-generated (IPTC digital source type)'],
  [/compositeWithTrainedAlgorithmicMedia/, 'marked as partly AI-generated (IPTC)'],
];

export function inspect(bytes: Uint8Array): { findings: Finding[]; verdict: string; raw: string } {
  const kind = imageKind(bytes);
  if (!kind) throw new ToolError('This is not a PNG, JPEG or WebP picture.');
  const findings: Finding[] = [{ label: 'Format', value: kind.toUpperCase() }];
  let haystack = '';
  let c2pa = false;
  if (kind === 'png') {
    const r = pngText(bytes);
    c2pa = r.c2pa;
    for (const [k, v] of Object.entries(r.text)) {
      findings.push({ label: `PNG text "${k}"`, value: v.length > 400 ? `${v.slice(0, 400)}…` : v });
      haystack += `${k}\n${v}\n`;
    }
    const params = r.text.parameters;
    if (params) {
      const [prompt, ...rest] = params.split(/\nNegative prompt:/);
      findings.push({ label: 'Prompt', value: (prompt ?? '').trim() });
      const settings = rest.join('').split('\n').pop() ?? '';
      for (const key of ['Steps', 'Sampler', 'CFG scale', 'Seed', 'Size', 'Model']) {
        const m = new RegExp(`${key}: ([^,]+)`).exec(settings);
        if (m) findings.push({ label: key, value: (m[1] ?? '').trim() });
      }
    }
  } else if (kind === 'jpeg') {
    const r = jpegText(bytes);
    c2pa = r.c2pa;
    haystack = r.blobs.join('\n');
  } else if (kind === 'webp') {
    const r = readWebpMetadata(bytes);
    haystack = `${r.xmp ?? ''}\n${r.exif ? latin1(r.exif) : ''}`;
  }
  if (!c2pa && /c2pa|jumbf|contentauth/i.test(haystack)) c2pa = true;
  const tools = [...new Set(GENERATORS.filter(([re]) => re.test(haystack)).map(([, name]) => name))];
  const software = /Software\0*([\x20-\x7e]{3,60})|<xmp:CreatorTool>([^<]+)</.exec(haystack);
  if (software) findings.push({ label: 'Creator tool', value: (software[1] ?? software[2] ?? '').trim() });
  if (tools.length) findings.push({ label: 'Signs of AI generation', value: tools.join('; ') });
  findings.push({ label: 'Content Credentials (C2PA)', value: c2pa ? 'present — check the full history with a C2PA verifier' : 'none found' });
  const verdict = tools.length
    ? `The file's metadata says it was made or edited with ${tools.join(', ')}.`
    : c2pa
      ? 'The file carries Content Credentials; read them to see how it was made.'
      : 'No AI-generation metadata found. That proves nothing: metadata is easily stripped (screenshots and most uploads remove it).';
  return {
    findings,
    verdict,
    raw: Array.from(haystack, (ch) => {
      const c = ch.charCodeAt(0);
      return c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c >= 160 ? ch : '';
    })
      .join('')
      .slice(0, 20000),
  };
}

export default defineTextTool({
  input: { label: 'Picture (PNG, JPEG or WebP)', binary: true, placeholder: 'Open a picture' },
  output: { label: 'Metadata text found' },
  options: [],
  run(_input, _o, ctx) {
    if (!ctx.file) throw new ToolError('Open a picture to check.');
    const r = inspect(ctx.file.bytes);
    return { output: r.raw || '(no readable metadata)', fields: r.findings.map((f) => ({ label: f.label, value: f.value })), info: r.verdict };
  },
});
