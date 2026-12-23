// Truck & Shop: everything the business owns, what needs doing first. The
// tiles filter: out, running low, due for service, yours.

import { html, tileRow, tileToggle, listCard, listRow } from "../../core/ui.js";
import { dateShort } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";

export const TESTS = { all: () => true, out: (g) => g.out.length > 0, low: (g) => g.low, due: (g) => g.due, mine: (g) => g.mine > 0 };
const sub = (g) => [
  g.kind === "supply" ? `${g.left} left` : `${g.left} of ${g.have} here`,
  g.out.length ? "Out: " + g.out.map((o) => (o.n > 1 ? `${o.who} (${o.n})` : o.who)).join(", ") : null,
  g.due ? "Service was due " + dateShort(g.service_on) : null,
].filter(Boolean).join(" · ");
const pill = (g) => (g.kind === "supply" && g.left === 0 ? { label: "None left", tone: "red" } : g.low ? { label: "Low", tone: "amber" } : g.due ? { label: "Service", tone: "amber" } : g.mine ? { label: "You have it", tone: "blue" } : null);

export default {
  title: "Truck & Shop",
  async load(params, ctx) { ensureStyles(); const r = await ctx.api("/gear", { cache: false }); return { rows: r.data, on: ctx.keep.on || "all" }; },
  action: (s, ctx) => (ctx.can("crew:manage") ? { label: "New item", run: () => ctx.go("/gear/new") } : null),
  render(s, ctx) {
    const n = (k) => s.rows.filter(TESTS[k]).length;
    const rows = s.rows.filter(TESTS[s.on] || TESTS.all);
    return html`<div class="stack">
      ${s.rows.length ? tileRow([["all", "Everything"], ["out", "Out"], ["low", "Running low"], ["due", "Service due"], ["mine", "You have"]].map(([key, label]) => ({ key, label, value: n(key) })), { name: "gear", on: s.on, label: "Show" }) : ""}
      ${listCard(rows.map((g) => listRow({ title: g.name, sub: sub(g), pill: pill(g), edge: g.low || g.due ? "amber" : null, href: "#/gear/" + enc(g.key) })), {
        label: "Gear", empty: s.rows.length ? "Nothing here right now." : { icon: "truck", title: "Nothing listed yet", text: ctx.can("crew:manage") ? "Add ladders, poles, soap: anything you'd hate to run out of or lose." : "The office adds the gear.", action: ctx.can("crew:manage") ? { label: "New item", href: "#/gear/new" } : null } })}</div>`;
  },
  events: { "click [data-tile=gear]": (e, el, ctx) => { ctx.keep.on = tileToggle(ctx.state.on, el.dataset.key); ctx.refresh(); } },
};
