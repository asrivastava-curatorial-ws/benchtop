/** Tax invoice with Indian GST: CGST + SGST within a state, IGST across states, HSN/SAC codes, GSTIN checks, amount in words, and a printable page. */
import { useMemo } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

export interface Line {
  readonly id: string;
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  rate: number;
  gst: number;
  discount: number;
}
interface Party {
  name: string;
  address: string;
  gstin: string;
  state: string;
}
interface Invoice {
  number: string;
  date: string;
  seller: Party;
  buyer: Party;
  lines: Line[];
  notes: string;
  bank: string;
}

/** GSTIN: 15 characters, state code, PAN, entity number, Z, and a base-36 check character. */
export function gstinValid(g: string): boolean {
  const v = g.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v)) return false;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = chars.indexOf(v[i] as string) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === v[14];
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? (ONES[n] as string) : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;

/** Indian numbering in words: crore, lakh, thousand. */
export function inWords(amount: number): string {
  const rupees = Math.floor(amount + 1e-9);
  const paise = Math.round((amount - rupees) * 100);
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore)
    parts.push(
      `${
        crore >= 1000
          ? inWords(crore)
              .replace(/ Rupees Only$/, '')
              .replace(/^Rupees /, '')
          : three(crore)
      } Crore`,
    );
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return `Rupees ${parts.join(' ') || 'Zero'}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

export function compute(inv: Pick<Invoice, 'lines' | 'seller' | 'buyer'>) {
  const inter =
    inv.seller.gstin.slice(0, 2) !== inv.buyer.gstin.slice(0, 2) && inv.buyer.gstin && inv.seller.gstin ? true : inv.seller.state.trim().toLowerCase() !== inv.buyer.state.trim().toLowerCase();
  const rows = inv.lines.map((l) => {
    const taxable = Math.round(l.qty * l.rate * (1 - l.discount / 100) * 100) / 100;
    const tax = Math.round(taxable * l.gst) / 100;
    return { ...l, taxable, tax };
  });
  const taxable = rows.reduce((s, r) => s + r.taxable, 0);
  const tax = rows.reduce((s, r) => s + r.tax, 0);
  const exact = taxable + tax;
  const total = Math.round(exact);
  const bySlab = new Map<number, { taxable: number; tax: number }>();
  for (const r of rows) {
    const s = bySlab.get(r.gst) ?? { taxable: 0, tax: 0 };
    bySlab.set(r.gst, { taxable: s.taxable + r.taxable, tax: s.tax + r.tax });
  }
  return { inter, rows, taxable, tax, total, roundOff: total - exact, bySlab };
}

const inr = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function GstInvoice() {
  const [inv, setInv, ready] = useDocument<Invoice>(
    'gst-invoice',
    () => ({
      number: 'INV-2026-001',
      date: new Date().toLocaleDateString('en-CA'),
      seller: { name: 'Workshop Services', address: 'Kasturba Road, Bengaluru 560001', gstin: '29ABCDE1234F1Z5', state: 'Karnataka' },
      buyer: { name: 'Science Centre', address: 'Chennai 600001', gstin: '33PQRSX5678L1Z2', state: 'Tamil Nadu' },
      lines: [
        { id: uid(), description: 'Exhibit fabrication', hsn: '998898', qty: 1, unit: 'job', rate: 85000, gst: 18, discount: 0 },
        { id: uid(), description: 'Acrylic display cases', hsn: '3926', qty: 6, unit: 'nos', rate: 4200, gst: 18, discount: 5 },
      ],
      notes: 'Payment due within 30 days.',
      bank: 'Bank: State Bank of India · A/c 00000000000 · IFSC SBIN0000000',
    }),
    (v) => (v && Array.isArray((v as Invoice).lines) ? (v as Invoice) : null),
  );
  const c = useMemo(() => (ready ? compute(inv) : null), [inv, ready]);
  if (!ready || !c) return <p class="ws-muted">Opening…</p>;
  const setParty = (who: 'seller' | 'buyer', patch: Partial<Party>) => setInv({ ...inv, [who]: { ...inv[who], ...patch } });
  const setLine = (id: string, patch: Partial<Line>) => setInv({ ...inv, lines: inv.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
  const html =
    () => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(inv.number)}</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #999;padding:5px;text-align:left}th{background:#eee}.r{text-align:right}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:12px}.box{border:1px solid #999;padding:8px}</style></head><body>
<h1>Tax Invoice</h1><div>Invoice ${esc(inv.number)} · ${esc(inv.date)}</div>
<div class="grid"><div class="box"><b>Supplier</b><br>${esc(inv.seller.name)}<br>${esc(inv.seller.address)}<br>GSTIN ${esc(inv.seller.gstin)} · ${esc(inv.seller.state)}</div><div class="box"><b>Recipient</b><br>${esc(inv.buyer.name)}<br>${esc(inv.buyer.address)}<br>GSTIN ${esc(inv.buyer.gstin) || 'unregistered'} · Place of supply: ${esc(inv.buyer.state)}</div></div>
<table><tr><th>#</th><th>Description</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Disc.</th><th class="r">Taxable</th><th class="r">GST</th>${c.inter ? '<th class="r">IGST</th>' : '<th class="r">CGST</th><th class="r">SGST</th>'}<th class="r">Total</th></tr>
${c.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.description)}</td><td>${esc(r.hsn)}</td><td class="r">${r.qty} ${esc(r.unit)}</td><td class="r">${inr(r.rate)}</td><td class="r">${r.discount}%</td><td class="r">${inr(r.taxable)}</td><td class="r">${r.gst}%</td>${c.inter ? `<td class="r">${inr(r.tax)}</td>` : `<td class="r">${inr(r.tax / 2)}</td><td class="r">${inr(r.tax / 2)}</td>`}<td class="r">${inr(r.taxable + r.tax)}</td></tr>`).join('')}
<tr><th colspan="6" class="r">Totals</th><th class="r">${inr(c.taxable)}</th><th></th>${c.inter ? `<th class="r">${inr(c.tax)}</th>` : `<th class="r">${inr(c.tax / 2)}</th><th class="r">${inr(c.tax / 2)}</th>`}<th class="r">${inr(c.taxable + c.tax)}</th></tr></table>
<p class="r">Round off: ${inr(c.roundOff)}<br><b>Invoice total: ₹ ${inr(c.total)}</b><br>${esc(inWords(c.total))}</p>
<p>${esc(inv.notes)}</p><p>${esc(inv.bank)}</p><p style="margin-top:48px" class="r">For ${esc(inv.seller.name)}<br><br>Authorised signatory</p></body></html>`;
  const party = (who: 'seller' | 'buyer', title: string) => {
    const p = inv[who];
    return (
      <div class="ws-col">
        <strong>{title}</strong>
        <input value={p.name} aria-label={`${title} name`} onInput={(e) => setParty(who, { name: e.currentTarget.value })} />
        <textarea rows={2} value={p.address} aria-label={`${title} address`} onInput={(e) => setParty(who, { address: e.currentTarget.value })} />
        <div class="ws-toolbar">
          <input class="mono grow" value={p.gstin} placeholder="GSTIN" aria-label={`${title} GSTIN`} onInput={(e) => setParty(who, { gstin: e.currentTarget.value.toUpperCase() })} />
          {p.gstin && <span class={`ws-pill${gstinValid(p.gstin) ? '' : ' is-warn'}`}>{gstinValid(p.gstin) ? 'valid' : 'check digit wrong'}</span>}
        </div>
        <input value={p.state} placeholder="State" aria-label={`${title} state`} onInput={(e) => setParty(who, { state: e.currentTarget.value })} />
      </div>
    );
  };
  return (
    <section class="ws-main" data-testid="gst-invoice">
      <div class="ws-toolbar">
        <label class="ws-toolbar">
          Invoice no.
          <input class="mono" value={inv.number} onInput={(e) => setInv({ ...inv, number: e.currentTarget.value })} />
        </label>
        <label class="ws-toolbar">
          Date
          <input type="date" value={inv.date} onInput={(e) => setInv({ ...inv, date: e.currentTarget.value })} />
        </label>
        <span class="grow" />
        <button type="button" class="button button-primary" onClick={() => void saveFile(`${inv.number}.html`, html(), 'text/html')} data-testid="gi-save">
          Save printable invoice
        </button>
      </div>
      <div class="ws-grid2">
        {party('seller', 'Supplier')}
        {party('buyer', 'Recipient')}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table class="ws-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>HSN/SAC</th>
              <th>Qty</th>
              <th>Unit</th>
              <th>Rate (₹)</th>
              <th>Disc. %</th>
              <th>GST %</th>
              <th>Taxable</th>
              <th>{c.inter ? 'IGST' : 'CGST + SGST'}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {c.rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <input value={r.description} aria-label="Description" onInput={(e) => setLine(r.id, { description: e.currentTarget.value })} />
                </td>
                <td>
                  <input class="mono" value={r.hsn} size={8} aria-label="HSN or SAC" onInput={(e) => setLine(r.id, { hsn: e.currentTarget.value })} />
                </td>
                <td>
                  <input type="number" value={r.qty} style={{ width: '5em' }} aria-label="Quantity" onInput={(e) => setLine(r.id, { qty: Number(e.currentTarget.value) || 0 })} />
                </td>
                <td>
                  <input value={r.unit} size={4} aria-label="Unit" onInput={(e) => setLine(r.id, { unit: e.currentTarget.value })} />
                </td>
                <td>
                  <input type="number" value={r.rate} style={{ width: '7em' }} aria-label="Rate" onInput={(e) => setLine(r.id, { rate: Number(e.currentTarget.value) || 0 })} />
                </td>
                <td>
                  <input type="number" value={r.discount} style={{ width: '4em' }} aria-label="Discount" onInput={(e) => setLine(r.id, { discount: Number(e.currentTarget.value) || 0 })} />
                </td>
                <td>
                  <select value={r.gst} aria-label="GST rate" onChange={(e) => setLine(r.id, { gst: Number(e.currentTarget.value) })}>
                    {[0, 0.25, 3, 5, 12, 18, 28, 40].map((g) => (
                      <option key={g} value={g}>
                        {g}%
                      </option>
                    ))}
                  </select>
                </td>
                <td class="mono">{inr(r.taxable)}</td>
                <td class="mono">{c.inter ? inr(r.tax) : `${inr(r.tax / 2)} + ${inr(r.tax / 2)}`}</td>
                <td>
                  <button type="button" class="button button-small button-quiet" aria-label="Remove line" onClick={() => setInv({ ...inv, lines: inv.lines.filter((l) => l.id !== r.id) })}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        class="button button-small"
        onClick={() => setInv({ ...inv, lines: [...inv.lines, { id: uid(), description: '', hsn: '', qty: 1, unit: 'nos', rate: 0, gst: 18, discount: 0 }] })}
        data-testid="gi-add"
      >
        Add line
      </button>
      <div class="ws-grid2">
        <div class="ws-col">
          <textarea rows={2} value={inv.notes} aria-label="Notes" onInput={(e) => setInv({ ...inv, notes: e.currentTarget.value })} />
          <textarea rows={2} value={inv.bank} aria-label="Bank details" onInput={(e) => setInv({ ...inv, bank: e.currentTarget.value })} />
        </div>
        <div class="ws-col" data-testid="gi-totals">
          <span>
            Taxable value: <b class="mono">₹ {inr(c.taxable)}</b>
          </span>
          {[...c.bySlab].map(([g, s]) => (
            <span key={g} class="ws-muted">
              {g}%: {c.inter ? `IGST ₹ ${inr(s.tax)}` : `CGST ₹ ${inr(s.tax / 2)} + SGST ₹ ${inr(s.tax / 2)}`} on ₹ {inr(s.taxable)}
            </span>
          ))}
          <span>Round off: {inr(c.roundOff)}</span>
          <strong class="dt-readout">₹ {inr(c.total)}</strong>
          <span>{inWords(c.total)}</span>
          <span class="ws-muted">{c.inter ? 'Inter-state supply: IGST.' : 'Intra-state supply: CGST + SGST.'}</span>
        </div>
      </div>
      <p class="ws-muted">
        A worksheet for preparing invoices, not tax advice. Check GST rates for your goods and services; e-invoicing (IRN/QR) applies above the turnover limit and is issued by the GST portal.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(GstInvoice);
