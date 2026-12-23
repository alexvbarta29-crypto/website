// Partners: realtors, painters, property managers who send work, who they
// sent and what you owe them. The CRM keeps count; you pay them.

import { html, statGrid, listCard, listRow, sheet, toast } from "../../core/ui.js";
import { money, plural } from "../../core/format.js";
import { field, readForm, readMoney, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

export function partnerSheet(ctx, p = null, done = () => {}) {
  const client_id = cid();
  const s = sheet({
    title: p ? "Edit partner" : "New partner",
    body: html`<form class="form" data-partner novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: (p && p.name) || "", maxlength: 120, autocomplete: "off" })}
      ${field({ label: "Company", name: "company", value: (p && p.company) || "", maxlength: 120, autocomplete: "off" })}
      ${field({ label: "Phone", name: "phone", type: "tel", value: (p && p.phone) || "", autocomplete: "off" })}
      ${field({ label: "Email", name: "email", type: "email", value: (p && p.email) || "", autocomplete: "off" })}
      ${field({ label: "What you usually pay per customer they send", name: "usual", value: p && p.usual_cents ? (p.usual_cents / 100).toFixed(2) : "", inputmode: "decimal", placeholder: "50.00", autocomplete: "off" })}
      ${field({ label: "Note", name: "note", value: (p && p.note) || "", maxlength: 500, autocomplete: "off" })}
      <button type="submit" class="btn primary block">Save</button></form>`,
    events: {
      "submit [data-partner]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form), usual = v.usual ? readMoney(v.usual) : 0;
        if (!v.name) { showError(form, { field: "name", message: "Add their name." }); return; }
        if (usual === null || usual < 0) { showError(form, { field: "usual", message: "Enter an amount like 50.00." }); return; }
        const body = { name: v.name, company: v.company, phone: v.phone, email: v.email, note: v.note, usual_cents: usual };
        const btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { const r = p ? await ctx.api(`/partners/${enc(p.id)}`, { method: "PATCH", body }) : await ctx.api("/partners", { method: "POST", body: { ...body, client_id } }); s.close(); toast("Saved"); done(r.data.partner); }
        catch (err) { busy(btn, false); showError(form, err); }
      },
    },
  });
}
const add = (ctx) => partnerSheet(ctx, null, (p) => ctx.go("/partners/" + enc(p.id)));
export default {
  title: "Partners",
  async load(params, ctx) { ensureStyles(); return { rows: (await ctx.api("/partners", { cache: false })).data }; },
  action: (s, ctx) => ({ label: "New partner", run: () => add(ctx) }),
  render(s) {
    const sum = (k) => s.rows.reduce((t, r) => t + r[k], 0);
    return html`<div class="stack">${s.rows.length ? statGrid([{ label: "Customers sent", value: String(sum("sent")) }, { label: "You owe", value: money(sum("owed_cents")) }, { label: "Paid so far", value: money(sum("paid_cents")) }], { label: "Partners" }) : ""}
      ${listCard(s.rows.map((r) => listRow({ title: r.name, sub: [r.company, `${plural(r.sent, "customer")} sent`].filter(Boolean).join(" · "), amount: r.owed_cents ? money(r.owed_cents) : null, pill: r.owed_cents ? { label: "Owed", tone: "amber" } : null, href: "#/partners/" + enc(r.key) })),
    { label: "Partners", empty: { icon: "people", title: "No partners yet", text: "Add anyone who sends you work: a realtor, a painter, a property manager.", action: { label: "New partner", data: { "new-partner": true } } } })}</div>`;
  },
  events: { "click [data-new-partner]": (e, el, ctx) => add(ctx) },
};
