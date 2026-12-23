// Home on a wide computer screen (1,100 px and up): the work first. A strip
// of five numbers that each open their list, the day's visits on the left,
// the money on the right, then who's waiting on a reply, who owes you and
// the tasks side by side. Barta's own layout; a phone's Home is home.js's.
//
// The extra lists are the ones the Inbox, Invoices, Leads and Schedule
// already read (GET /inbox, /invoices, /leads, /schedule/unscheduled), only
// for someone who may open them. One that doesn't load leaves its part out.

import { html, icon, attrs } from "../../core/ui.js";
import { ago, dateLong, dateShort, plural } from "../../core/format.js";

export const WIDE = "(min-width: 1100px)";
export const isWide = () => typeof matchMedia === "function" && matchMedia(WIDE).matches;
const enc = encodeURIComponent;

export async function loadDesk(ctx) {
  const get = (perm, path) => (ctx.can(perm) ? ctx.api(path, { cache: false }).catch(() => null) : null);
  const [inbox, bills, jobs, leads] = await Promise.all([get("inbox:read", "/inbox?group=contact&filter=needs_reply"), get("invoices:read_all", "/invoices?status=open"), get("schedule:write", "/schedule/unscheduled"), get("sales:work", "/leads")]);
  const m = (bills && bills.meta) || {};
  return {
    waiting: inbox ? { rows: (inbox.data || []).slice(0, 5), n: (inbox.data || []).length, more: !!(inbox.meta && inbox.meta.next_cursor) } : null,
    owed: bills ? { rows: [...(bills.data || [])].sort((a, b) => (b.od || 0) - (a.od || 0) || String(a.due || "9999").localeCompare(String(b.due || "9999"))).slice(0, 5), n: (m.counts || {}).open || 0, cents: (m.totals || {}).open_cents || 0, late: (m.totals || {}).overdue_cents || 0 } : null,
    book: jobs ? { n: ((jobs.data || {}).jobs || []).length } : null,
    leads: leads ? { n: ((leads.meta || {}).counts || {}).new || 0 } : null,
  };
}

// The five numbers (the first is today's, on the ink tile).
export function strip(s, { usd, open }, ctx) {
  const a = s.home.cards.agenda, d = s.desk || {};
  const today = a && a.view === "day" && s.ui.todayN === undefined ? (s.ui.todayN = a.count || 0) : s.ui.todayN;
  const tile = (label, value, sub, path, cls = "") => { const href = open(ctx, path); return html`<a ${attrs({ class: "hd-n" + cls, href: href || null })}><span>${label}</span><b class="num">${value}</b><small>${sub}</small></a>`; };
  return html`<nav class="hd-strip" aria-label="At a glance">
    ${today === undefined ? "" : tile("On the books today", String(today), today ? (today === 1 ? "visit" : "visits") : "A day to fill", "/schedule", " ink")}
    ${d.waiting ? tile("Waiting on a reply", String(d.waiting.n) + (d.waiting.more ? "+" : ""), d.waiting.n ? "Answer the oldest first" : "All caught up", "/inbox", d.waiting.n ? " hot" : "") : ""}
    ${d.leads ? tile("New leads", String(d.leads.n), "Not contacted yet", "/leads") : ""}
    ${d.book ? tile("Ready to book", String(d.book.n), d.book.n === 1 ? "job with no day" : "jobs with no day", "/schedule") : ""}
    ${d.owed ? tile("Owed to you", usd(d.owed.cents), d.owed.late ? `${usd(d.owed.late)} is late` : plural(d.owed.n, "invoice"), "/invoices", d.owed.late ? " late" : "") : ""}</nav>`;
}
const card = (key, title, link, body) => html`<section class="hm-card hd-card" ${attrs({ "data-card": key, "aria-labelledby": `hd-${key}` })}><div class="hm-bar"><h3 ${attrs({ id: `hd-${key}` })}>${title}</h3>${link}</div>${body}</section>`;
const none = (ic, text) => html`<div class="hm-empty"><span class="art">${icon(ic)}</span><b>${text}</b></div>`;
export function waitingCard(s, ctx, { open }) {
  const w = (s.desk || {}).waiting;
  if (!w) return "";
  return card("waiting", "Waiting on a reply", html`<a class="hm-chip" href="${open(ctx, "/inbox") || "#/inbox"}">Inbox</a>`, w.rows.length ? html`<ul class="hd-list">${w.rows.map((r) => html`<li><a ${attrs({ href: "#/inbox/" + enc(r.contact_id || r.id) })}><b>${r.contact_name || "Unknown number"}</b><time>${r.last_at ? ago(r.last_at) : ""}</time><span>${r.last_preview || ""}</span></a></li>`)}</ul>` : none("check", "Everyone has an answer"));
}
export function owedCard(s, ctx, { usd, open }) {
  const o = (s.desk || {}).owed;
  if (!o) return "";
  return card("owed", "Who owes you", html`<a class="hm-chip" href="${open(ctx, "/invoices") || "#/invoices"}">Invoices</a>`, o.rows.length ? html`<ul class="hd-list">${o.rows.map((r) => html`<li><a ${attrs({ class: r.od ? "late" : null, href: "#/invoices/" + enc(r.id) })}><b>${r.cn || "Customer"}</b><time class="num">${usd(r.bal)}</time><span>${r.due ? `${r.od ? "Was due" : "Due"} ${dateShort(r.due)}` : "No due date"}</span></a></li>`)}</ul>` : none("money", "Nobody owes you anything"));
}
export const dateLine = (d) => html`<p class="hd-date">${dateLong(d)}</p>`;
