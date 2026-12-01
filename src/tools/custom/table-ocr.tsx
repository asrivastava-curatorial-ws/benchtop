/** Tables from scans: read a photographed or scanned table with OCR and rebuild its rows and columns as CSV. */
import { useState } from 'preact/hooks';
import type { OcrLanguage } from '../../lib/ocr-engine';
import { type OcrWord, recogniseWords } from '../../lib/pdf-studio';
import { copyText, pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';

/** Groups words into rows by their vertical centres, then cuts columns at gaps shared by the rows. */
export function wordsToTable(words: readonly Pick<OcrWord, 'text' | 'x' | 'y' | 'w' | 'h'>[], minGap = 0): string[][] {
  if (!words.length) return [];
  const height = words.reduce((s, w) => s + w.h, 0) / words.length;
  const sorted = [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: (typeof sorted)[] = [];
  for (const w of sorted) {
    const row = rows[rows.length - 1];
    const centre = w.y + w.h / 2;
    if (row && Math.abs(centre - row.reduce((s, x) => s + x.y + x.h / 2, 0) / row.length) < height * 0.6) row.push(w);
    else rows.push([w]);
  }
  // Column boundaries: x positions not covered by any word, wide enough to be a gutter.
  const left = Math.min(...words.map((w) => w.x));
  const right = Math.max(...words.map((w) => w.x + w.w));
  const covered = new Uint8Array(Math.ceil(right - left) + 1);
  for (const w of words) covered.fill(1, Math.floor(w.x - left), Math.ceil(w.x + w.w - left));
  const gap = minGap || height * 0.9;
  const cuts: number[] = [];
  let run = 0;
  for (let i = 0; i < covered.length; i++) {
    if (!covered[i]) run += 1;
    else {
      if (run >= gap) cuts.push(left + i - run / 2);
      run = 0;
    }
  }
  return rows.map((row) => {
    const cells: string[] = Array.from({ length: cuts.length + 1 }, () => '');
    for (const w of [...row].sort((a, b) => a.x - b.x)) {
      const col = cuts.filter((c) => c < w.x + w.w / 2).length;
      cells[col] = cells[col] ? `${cells[col]} ${w.text}` : w.text;
    }
    return cells;
  });
}

export const toCsv = (rows: string[][]): string => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');

function TableOcr() {
  const [rows, setRows] = useState<string[][]>([]);
  const [picture, setPicture] = useState('');
  const [language, setLanguage] = useState<OcrLanguage>('eng');
  const [status, setStatus] = useState('');
  const [gap, setGap] = useState(0);
  const [words, setWords] = useState<OcrWord[]>([]);
  const read = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    setStatus('Reading the picture…');
    try {
      const url = URL.createObjectURL(f);
      setPicture(url);
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      // Small text reads better enlarged.
      const scale = Math.max(1, Math.min(3, 2000 / Math.max(img.width, img.height)));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      const found = await recogniseWords(canvas, language);
      setWords(found);
      setRows(wordsToTable(found, gap));
      setStatus(`${found.length} words read.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  };
  const csv = toCsv(rows);
  return (
    <section class="ws-main" data-testid="table-ocr">
      <div class="ws-toolbar">
        <button type="button" class="button button-primary" onClick={() => void read()} data-testid="to-open">
          Open a picture of a table…
        </button>
        <Segmented
          value={language}
          onChange={setLanguage}
          label="Language"
          choices={[
            { value: 'eng', label: 'English' },
            { value: 'hin', label: 'Hindi' },
            { value: 'eng+hin', label: 'Both' },
          ]}
        />
        <label class="ws-toolbar">
          Column gap
          <input
            type="number"
            min={0}
            max={400}
            step={5}
            value={gap}
            style={{ width: '5em' }}
            aria-label="Minimum gap between columns in pixels (0 = automatic)"
            onInput={(e) => {
              const g = Number(e.currentTarget.value) || 0;
              setGap(g);
              if (words.length) setRows(wordsToTable(words, g));
            }}
          />
          px (0 = auto)
        </label>
        <span class="grow ws-muted">{status}</span>
        <button type="button" class="button button-small button-quiet" disabled={!rows.length} onClick={() => void copyText(csv)}>
          Copy CSV
        </button>
        <button type="button" class="button button-small button-quiet" disabled={!rows.length} onClick={() => void saveFile('table.csv', csv, 'text/csv')}>
          Save CSV
        </button>
      </div>
      <div class="ws-grid2">
        {picture ? (
          <img src={picture} alt="The table being read" style={{ maxWidth: '100%', borderRadius: '6px' }} />
        ) : (
          <p class="ws-muted">Straight, well-lit photos and scans at 300 dpi read best. Ruled lines are ignored; columns come from the gaps between words.</p>
        )}
        <div style={{ overflow: 'auto', maxHeight: '560px' }}>
          <table class="ws-table" data-testid="to-table">
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>
                      <input
                        value={c}
                        aria-label={`Row ${i + 1}, column ${j + 1}`}
                        onInput={(e) => {
                          const v = e.currentTarget.value;
                          setRows(rows.map((row, a) => (a === i ? row.map((cell, b) => (b === j ? v : cell)) : row)));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p class="ws-muted">Text recognition runs on this computer (Tesseract). Check numbers against the original before using them.</p>
    </section>
  );
}

export default defineWorkspaceTool(TableOcr);
