// Pieces the reach screens share. No data here (design §2.3).

import { html, attrs } from "../../core/ui.js";
import { money } from "../../core/format.js";
import { dateYear } from "../../core/format.js";
import { readMoney } from "../../core/forms.js";

let styled = false;
export function ensureStyles() {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "/crm-app/modules/reach/reach.css";
  document.head.appendChild(l);
}
export const cid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : `rc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
export const enc = encodeURIComponent;
export const KINDS = [["text", "Short text"], ["long", "Long text"], ["number", "Number"], ["money", "Dollars"], ["choice", "Pick from a list"], ["yesno", "Yes or no"], ["date", "Date"]];
export const ON = [["contact", "Customers and leads"], ["job", "Jobs"], ["quote", "Quotes"]];
export const labelOf = (list, k) => (list.find(([x]) => x === k) || [k, k])[1];

// An answer, as read.
export function shown(f, v) {
  if (v === undefined || v === null || v === "") return "";
  return f.kind === "money" ? money(v) : f.kind === "yesno" ? "Yes" : f.kind === "date" ? dateYear(v) : String(v);
}
// The control for one field, and reading it back.
export function control(f, v) {
  const name = f.key, hint = f.hint ? html`<small>${f.hint}</small>` : "", why = html`<small class="why" hidden></small>`;
  if (f.kind === "yesno") return html`<label class="check" data-field="${name}"><input type="checkbox" ${attrs({ name, checked: v === true })}><span>${f.label}</span></label>`;
  if (f.kind === "long") return html`<label class="field" data-field="${name}"><span>${f.label}</span><textarea rows="3" maxlength="2000" ${attrs({ name })}>${v || ""}</textarea>${hint}${why}</label>`;
  if (f.kind === "choice") return html`<label class="field" data-field="${name}"><span>${f.label}</span><select ${attrs({ name })}><option value="">Not set</option>${(f.choices || []).map((c) => html`<option ${attrs({ value: c, selected: c === v })}>${c}</option>`)}</select>${hint}${why}</label>`;
  const type = f.kind === "date" ? "date" : "text";
  const value = f.kind === "money" ? (Number.isFinite(v) ? (v / 100).toFixed(2) : "") : v ?? "";
  return html`<label class="field" data-field="${name}"><span>${f.label}</span><input autocomplete="off" ${attrs({ name, type, value, maxlength: type === "text" ? 200 : null, inputmode: ["number", "money"].includes(f.kind) ? "decimal" : null })}>${hint}${why}</label>`;
}
export function readAnswer(f, raw) {
  if (f.kind === "yesno") return raw === true;
  if (raw === "" || raw === undefined) return null;
  if (f.kind === "money") { const c = readMoney(raw); if (c === null) { const e = new Error("Enter an amount like 45.99."); e.field = f.key; throw e; } return c; }
  if (f.kind === "number") { const n = Number(String(raw).replace(/,/g, "")); if (!Number.isFinite(n)) { const e = new Error("Enter a number."); e.field = f.key; throw e; } return n; }
  return raw;
}
