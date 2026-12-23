// Every job that repeats, the one ending soonest first (time to book more).

import { html, listCard, listRow } from "../../core/ui.js";
import { dateYear, plural } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";
import { everyLabel } from "./repeat.js";

export default {
  title: "Repeating jobs",
  async load(params, ctx) { ensureStyles(); return { rows: (await ctx.api("/repeats", { cache: false })).data }; },
  render: (s) => html`<div class="stack">${listCard(s.rows.map((r) => listRow({ title: r.name || r.title || "Job", sub: [r.title, everyLabel(r.every, r.unit), r.last ? `last one ${dateYear(r.last)}` : null].filter(Boolean).join(" · "),
    pill: r.booked < r.times ? { label: `${plural(r.times - r.booked, "visit")} not booked`, tone: "amber" } : { label: `${r.times} booked`, tone: "green" }, href: "#/repeat/" + enc(r.job) })),
  { label: "Repeating jobs", empty: { icon: "auto", title: "Nothing repeats yet", text: "Open a job, tap the three dots, then Repeat this job." } })}</div>`,
};
