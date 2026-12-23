// The customer's page: a card with your own fields, when there are any.

import { html, disclosure } from "../../core/ui.js";
import { ensureStyles, enc, shown } from "./kit.js";

const body = (s) => html`<dl class="kv">${s.fields.map((f) => html`<dt>${f.label}</dt><dd>${shown(f, s.values[f.key]) || "Not set"}</dd>`)}</dl>`;
export default {
  async load(params, ctx) {
    ensureStyles();
    if (!ctx.can("contacts:read_all")) return { denied: true };
    const r = await ctx.api(`/own-fields/of/${enc(params.id)}`, { cache: false });
    return r.data.fields.length ? { id: params.id, ...r.data } : { denied: true };
  },
  cards: (s) => (!s || s.denied ? [] : [{ key: "own", tab: "details", title: "More details", add: { label: "Edit more details", short: "Edit", href: "#/own-fields/" + enc(s.id) }, body: body(s) }]),
  render: (s) => (s.denied ? html`` : html`<div class="card">${body(s)}${disclosure("Edit", { href: "#/own-fields/" + enc(s.id) })}</div>`),
};
