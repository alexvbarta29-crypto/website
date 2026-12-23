// Contests: the ones running first, then coming up, then finished.

import { html, listCard, listRow } from "../../core/ui.js";
import { dateShort } from "../../core/format.js";
import { ensureStyles, enc, metricLabel, STATE } from "./kit.js";

export default {
  title: "Contests",
  async load(params, ctx) { ensureStyles(); return { rows: (await ctx.api("/contests", { cache: false })).data }; },
  action: (s, ctx) => (ctx.can("crew:manage") ? { label: "New contest", run: () => ctx.go("/contests/new") } : null),
  render(s, ctx) {
    return html`<div class="stack">${listCard(s.rows.map((c) => listRow({ title: c.name, sub: [metricLabel(c.metric), `${dateShort(c.start_on)} to ${dateShort(c.end_on)}`, c.prize ? `1st: ${c.prize}` : null].filter(Boolean).join(" · "), pill: STATE[c.state], href: "#/contests/" + enc(c.key) })), {
      label: "Contests", empty: { icon: "trophy", title: "No contests yet", text: ctx.can("crew:manage") ? "Pick a number, two dates and a prize. The standings keep themselves." : "When the office starts one, it shows here.", action: ctx.can("crew:manage") ? { label: "New contest", href: "#/contests/new" } : null } })}</div>`;
  },
};
