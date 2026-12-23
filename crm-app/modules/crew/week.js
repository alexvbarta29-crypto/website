// My week: what you got done, Monday to Sunday, beside the week before.
// The office can flip to everyone.

import { html, attrs, seg, listCard, listRow, sectionLabel } from "../../core/ui.js";
import { money, dateShort, plural } from "../../core/format.js";
import { ensureStyles } from "./kit.js";

const day = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const hours = (min) => { const h = Math.round((min || 0) / 6) / 10; return `${h} hr`; };
const LINES = [["visits", "Visits done", String], ["minutes", "Hours on the clock", hours], ["sales", "Sales", String], ["agreements", "Plan agreements signed", String], ["doors", "Doors knocked", String], ["avg_stars", "Stars from customers", (v) => (v === null ? "None yet" : String(v))], ["done_cents", "Work finished", money], ["sold_cents", "Sold", money]];
// "3 more than the week before" (pure)
export function beside(k, now, before) {
  if (now === null || before === null || now === undefined || before === undefined) return "";
  const d = Math.round((now - before) * 10) / 10;
  if (!d) return now ? "Same as the week before" : "";
  const n = k === "minutes" ? hours(Math.abs(d)) : k.endsWith("_cents") ? money(Math.abs(d)) : String(Math.abs(d));
  return `${n} ${d > 0 ? "more" : "less"} than the week before`;
}
const short = (d) => dateShort(d).split(", ")[1] || "";
// "3 visits · 21.5 hr · 2 sales" (pure): only what there is
export const did = (n) => [n.visits && plural(n.visits, "visit"), n.minutes && hours(n.minutes), n.sales && plural(n.sales, "sale"), n.agreements && plural(n.agreements, "agreement"), n.doors && plural(n.doors, "door"), n.avg_stars && `${n.avg_stars} stars`].filter(Boolean).join(" · ") || "Nothing yet";
export default {
  title: (s) => (s && s.all ? "The week" : "My week"),
  async load(params, ctx) {
    ensureStyles();
    const all = ctx.keep.all && ctx.can("crew:manage"), q = ctx.keep.start ? `?start=${ctx.keep.start}` : "";
    const r = await ctx.api(`/week${all ? "/team" : ""}${q}`, { cache: false });
    return all ? { all: true, rows: r.data, ...r.meta } : r.data;
  },
  render(s, ctx) {
    return html`<div class="stack">
      ${ctx.can("crew:manage") ? seg([["me", "Me"], ["all", "Everyone"]].map(([key, label]) => ({ key, label })), s.all ? "all" : "me", { name: "week", label: "Whose week" }) : ""}
      <div class="cw-weekbar"><button type="button" class="btn" data-week ${attrs({ "data-to": day(s.from, -7), "aria-label": "The week before" })}>Earlier</button><b>${short(s.from)} to ${short(s.to)}</b><button type="button" class="btn" data-week ${attrs({ "data-to": day(s.from, 7), disabled: !!s.this_week, "aria-label": "The week after" })}>Later</button></div>
      ${s.all ? listCard([...s.rows].sort((a, b) => b.now.done_cents - a.now.done_cents || b.now.sales - a.now.sales).map((r) => listRow({ title: r.name, sub: did(r.now), amount: r.now.done_cents ? money(r.now.done_cents) : null })), { label: "Everyone's week", empty: "No one on the team yet." })
        : html`${sectionLabel(s.this_week ? "So far this week" : "That week")}${listCard(LINES.filter(([k]) => s.now[k] !== undefined).map(([k, label, f]) => listRow({ title: label, sub: beside(k, s.now[k], s.before[k]), amount: f(s.now[k]) })), { label: "The week" })}
          ${s.now.ratings ? html`<p class="foot-note">${plural(s.now.ratings, "customer")} rated your work.</p>` : ""}`}</div>`;
  },
  events: {
    "click [data-week]": (e, el, ctx) => { ctx.keep.start = el.dataset.to; ctx.refresh(); },
    "click [data-seg=week]": (e, el, ctx) => { ctx.keep.all = el.dataset.key === "all"; ctx.refresh(); },
  },
};
