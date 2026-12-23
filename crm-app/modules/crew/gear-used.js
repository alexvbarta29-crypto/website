// Supplies used on jobs in a month: how many, on how many jobs, what they cost.

import { html, attrs, statGrid, listCard, listRow } from "../../core/ui.js";
import { money, plural, localDate } from "../../core/format.js";
import { ensureStyles } from "./kit.js";

export default {
  title: "Supplies used",
  async load(params, ctx) { ensureStyles(); const m = ctx.keep.month || localDate().slice(0, 7); const r = await ctx.api(`/gear-used?month=${m}`, { cache: false }); return { rows: r.data, ...r.meta }; },
  render: (s) => html`<div class="stack"><label class="field"><span>Month</span><input type="month" data-used-month ${attrs({ value: s.month, max: localDate().slice(0, 7) })}></label>
    ${s.rows.length ? statGrid([{ label: "Spent on supplies", value: money(s.total_cents) }], { label: "Supplies" }) : ""}
    ${listCard(s.rows.map((r) => listRow({ title: r.name, sub: `${r.n} used on ${plural(r.jobs, "job")}`, amount: r.cost_cents ? money(r.cost_cents) : null })), { label: "Supplies used", empty: { icon: "cart", title: "Nothing used yet", text: "On a visit, tap Supplies used to count what went into it." } })}</div>`,
  events: { "change [data-used-month]": (e, el, ctx) => { if (el.value) { ctx.keep.month = el.value; ctx.refresh(); } } },
};
