// Forms: your web forms, the open ones first, with how many leads each brought.

import { html, listCard, listRow } from "../../core/ui.js";
import { plural } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";

export default {
  title: "Forms",
  async load(params, ctx) { ensureStyles(); return { rows: (await ctx.api("/forms", { cache: false })).data }; },
  action: (s, ctx) => ({ label: "New form", run: () => ctx.go("/forms/new") }),
  render: (s) => html`<div class="stack">${listCard(s.rows.map((f) => listRow({ title: f.name, sub: `/p/form/${f.slug} · ${plural(f.leads, "lead")}`, pill: f.live ? { label: "Open", tone: "green" } : { label: "Closed", tone: "grey" }, href: "#/forms/" + enc(f.key) })), {
    label: "Forms", empty: { icon: "clipboard", title: "No forms yet", text: "Make one for an ad, a flyer's QR code or a text. Each one who fills it in lands in Leads and Requests.", action: { label: "New form", href: "#/forms/new" } } })}</div>`,
};
