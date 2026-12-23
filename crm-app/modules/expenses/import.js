// Bring in a spreadsheet of expenses (a bank's or a card's CSV). It is read
// on this device: say which column is which, look at what it found, then
// save. Each row's id comes from what's in it, so bringing the same file in
// twice adds nothing the second time.

import { html, attrs, toast, listCard, listRow, sectionLabel } from "../../core/ui.js";
import { dateYear, money, plural } from "../../core/format.js";
import { CATS, catLabel, ensureStyles } from "./kit.js";

export const MAX_ROWS = 500;
// One CSV file → rows of cells (quotes, commas and line breaks inside quotes included). Pure.
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  const s = String(text || "").replace(/^\uFEFF/, "");
  const sep = (s.split("\n")[0].match(/\t/g) || []).length > (s.split("\n")[0].match(/,/g) || []).length ? "\t" : ",";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell.trim()); cell = ""; if (row.some(Boolean)) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
const real = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d && y > 1999 && y < 2100 ? x.toISOString().slice(0, 10) : null; };
export function readDate(v) {
  const s = String(v || "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return real(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/.exec(s);
  return m ? real(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]) : null;
}
// "$1,234.50", "(45.99)", "-45.99" → { cents, minus }; null when it isn't an amount.
export function readAmount(v) {
  const s = String(v || "").replace(/[$,\s]/g, ""), paren = /^\(.*\)$/.test(s), n = s.replace(/[()]/g, "");
  if (!/^[+-]?\d+(\.\d{1,2})?$/.test(n)) return null;
  const cents = Math.round(Math.abs(Number(n)) * 100);
  return { cents, minus: paren || n.startsWith("-") };
}
const LOOK = { date: /^(transaction |posted |posting |trans\.? )?date/i, amount: /^(amount|debit|total|cost|price|charge)/i, vendor: /^(vendor|merchant|payee|description|name|store)/i, category: /^category|^type/i, note: /^(note|memo|details)/i };
export function guess(head) {
  const out = {};
  for (const [k, re] of Object.entries(LOOK)) { const i = head.findIndex((h, j) => re.test(h) && !Object.values(out).includes(j)); out[k] = i; }
  return out;
}
const CAT_WORDS = [["fuel", /gas|fuel|shell|exxon|holiday station|kwik|speedway|casey/i], ["vehicle", /auto|vehicle|tire|oil change|car wash|parts/i], ["marketing", /market|advert|facebook|google ads|meta|print|sign/i], ["equipment", /equip|tool|ladder/i], ["supplies", /suppl|hardware|home depot|menards|lowe|soap|squeegee/i], ["subcontractor", /contract/i]];
export const catOf = (raw, vendor) => { const s = String(raw || "").toLowerCase(); const k = CATS.find(([x, l]) => x === s || l.toLowerCase() === s); if (k) return k[0]; const w = CAT_WORDS.find(([, re]) => re.test(`${raw || ""} ${vendor || ""}`)); return w ? w[0] : "other"; };
// The rows ready to save, and why the others aren't. minus: how the file writes money spent ("any" | "minus" | "plus").
export function readRows(rows, map, { spent = "any" } = {}) {
  const good = [], bad = [], seen = new Map();
  rows.forEach((r, i) => {
    const date = readDate(r[map.date]), a = readAmount(r[map.amount]);
    if (!date) { bad.push({ line: i + 2, why: "no date" }); return; }
    if (!a || !a.cents) { bad.push({ line: i + 2, why: "no amount" }); return; }
    if ((spent === "minus" && !a.minus) || (spent === "plus" && a.minus)) { bad.push({ line: i + 2, why: "money in, not spent" }); return; }
    const vendor = map.vendor >= 0 ? String(r[map.vendor] || "").slice(0, 120) : "";
    const x = { date, amount_cents: a.cents, vendor, category: catOf(map.category >= 0 ? r[map.category] : "", vendor), note: map.note >= 0 ? String(r[map.note] || "").slice(0, 1000) : "" };
    const k = [x.date, x.amount_cents, x.vendor.toLowerCase(), x.note].join("|"), n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    good.push({ ...x, k: `${k}|${n}` });
  });
  return { good, bad };
}
async function idOf(k) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("expense-import|" + k))); return "imp-" + [...h.slice(0, 20)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const FIELDS = [["date", "Date"], ["amount", "Amount"], ["vendor", "Where it was spent"], ["category", "Category"], ["note", "Note"]];

export default {
  title: "Bring in expenses",
  async load() { ensureStyles(); return { rows: null, map: {}, spent: "any", done: 0 }; },
  render(s) {
    if (s.finished) return html`<div class="stack"><div class="rs-card ex-pad"><h2>${plural(s.finished.added, "expense")} saved</h2><p>${s.finished.failed ? `${plural(s.finished.failed, "row")} didn't save. Bring the same file in again to retry: nothing is added twice.` : "All of them are in."}</p><a class="btn primary block" href="#/expenses">See expenses</a></div></div>`;
    if (!s.rows) return html`<div class="stack"><div class="rs-card ex-pad"><p>Download a CSV from your bank or card, then pick it here. It needs a date and an amount.</p>
      <label class="btn primary block">Pick the file<input type="file" accept=".csv,text/csv,.txt,.tsv" data-ex-file hidden></label></div>
      <p class="foot-note">The file is read on this device. Only the rows you save go into the CRM.</p></div>`;
    const ready = s.map.date >= 0 && s.map.amount >= 0, got = ready ? readRows(s.rows, s.map, { spent: s.spent }) : { good: [], bad: [] };
    const total = got.good.reduce((t, r) => t + r.amount_cents, 0);
    return html`<div class="stack"><div class="rs-card ex-pad ex-map">${FIELDS.map(([k, label]) => html`<label class="field"><span>${label}</span><select ${attrs({ "data-ex-col": k })}><option value="-1">${k === "date" || k === "amount" ? "Pick the column" : "Not in the file"}</option>${s.head.map((h, i) => html`<option ${attrs({ value: i, selected: s.map[k] === i })}>${h || `Column ${i + 1}`}</option>`)}</select></label>`)}
      <label class="field ex-wide"><span>Money you spent is written</span><select data-ex-spent>${[["any", "Every row is spending"], ["minus", "With a minus (skip the rest)"], ["plus", "Without a minus (skip the rest)"]].map(([v, l]) => html`<option ${attrs({ value: v, selected: s.spent === v })}>${l}</option>`)}</select></label></div>
      ${ready ? html`${sectionLabel(`${plural(got.good.length, "expense")}, ${money(total)}`)}
        ${listCard(got.good.slice(0, 8).map((r) => listRow({ title: r.vendor || catLabel(r.category), sub: `${catLabel(r.category)} · ${dateYear(r.date)}`, amount: r.amount_cents })), { label: "What it found", empty: "No rows it can read. Check the columns above." })}
        ${got.good.length > 8 ? html`<p class="foot-note">And ${got.good.length - 8} more.</p>` : ""}${got.bad.length ? html`<p class="foot-note">${plural(got.bad.length, "row")} skipped (${[...new Set(got.bad.map((b) => b.why))].join(", ")}).</p>` : ""}
        ${got.good.length ? html`<button type="button" class="btn primary block" data-ex-save ${attrs({ disabled: !!s.saving })}>${s.saving ? `Saving ${s.done} of ${got.good.length}` : `Save ${plural(got.good.length, "expense")}`}</button>` : ""}` : html`<p class="rs-empty">Pick the date and amount columns.</p>`}</div>`;
  },
  events: {
    "change [data-ex-file]": async (e, el, ctx) => {
      const f = el.files && el.files[0];
      if (!f) return;
      if (f.size > 2000000) { toast("That file is too big. Try one month at a time.", { bad: true }); return; }
      const all = parseCsv(await f.text());
      if (all.length < 2) { toast("That file has no rows.", { bad: true }); return; }
      if (all.length - 1 > MAX_ROWS) { toast(`${MAX_ROWS} rows at a time is the most. Split the file.`, { bad: true }); return; }
      Object.assign(ctx.state, { head: all[0], rows: all.slice(1), map: guess(all[0]) });
      ctx.rerender();
    },
    "change [data-ex-col]": (e, el, ctx) => { ctx.state.map[el.dataset.exCol] = Number(el.value); ctx.rerender(); },
    "change [data-ex-spent]": (e, el, ctx) => { ctx.state.spent = el.value; ctx.rerender(); },
    "click [data-ex-save]": async (e, el, ctx) => {
      const s = ctx.state, { good } = readRows(s.rows, s.map, { spent: s.spent });
      s.saving = true;
      s.done = 0;
      ctx.rerender();
      let added = 0, failed = 0;
      for (const r of good) {
        const { k, ...body } = r;
        try { await ctx.api("/expenses", { method: "POST", body: { ...body, vendor: body.vendor || undefined, note: body.note || undefined, client_id: await idOf(k) } }); added += 1; }
        catch (err) { failed += 1; if (!err.status || failed > 5) { failed = good.length - added; break; } }
        s.done = added + failed;
        if (s.done % 5 === 0) ctx.rerender();
      }
      Object.assign(s, { saving: false, finished: { added, failed } });
      ctx.rerender();
    },
  },
};
