// One partner: who they sent, what each is worth to them, and marking it paid.

import { html, statGrid, listCard, listRow, contactRows, sectionLabel, sheet, toast, confirmSheet } from "../../core/ui.js";
import { money, dateYear, phone } from "../../core/format.js";
import { field, readForm, readMoney, showError, clearErrors, busy } from "../../core/forms.js";
import { pickContact } from "../../core/pickers.js";
import { ensureStyles, cid, enc } from "./kit.js";
import { partnerSheet } from "./partners.js";

async function add(ctx) {
  const c = await pickContact(ctx.api, { title: "Who did they send?" });
  if (!c) return;
  try { await ctx.api(`/partners/${enc(ctx.state.partner.id)}/referrals`, { method: "POST", body: { client_id: cid(), contact_id: c.id } }); toast("Added"); ctx.refresh(); }
  catch (err) { toast(err.message || "That didn't save.", { bad: true }); }
}
function amount(ctx, r) {
  const s = sheet({
    title: r.name || "Referral",
    body: html`<form class="form" data-ref novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "What you owe for this one", name: "owed", value: (r.owed_cents / 100).toFixed(2), inputmode: "decimal", autocomplete: "off" })}
      <button type="submit" class="btn primary block">Save</button>
      <button type="button" class="btn block" data-paid>${r.paid_on ? "Mark it not paid" : "Mark it paid"}</button>
      <a class="btn block" href="${"#/contacts/" + enc(r.contact)}">Open the customer</a></form>`,
    events: {
      "submit [data-ref]": async (e, form) => { e.preventDefault(); clearErrors(form); const c = readMoney(readForm(form).owed); if (c === null || c < 0) { showError(form, { field: "owed", message: "Enter an amount like 50.00." }); return; } await send(form.querySelector("[type=submit]"), form, { owed_cents: c }); },
      "click [data-paid]": (e, el) => send(el, el.closest("form"), { paid: !r.paid_on }),
      "click a[href]": () => s.close(),
    },
  });
  async function send(btn, form, body) {
    busy(btn, true);
    try { await ctx.api(`/partners/${enc(ctx.state.partner.id)}/referrals/${enc(r.key)}`, { method: "PATCH", body }); s.close(); toast("Saved"); ctx.refresh(); }
    catch (err) { busy(btn, false); showError(form, err); }
  }
}
export default {
  title: (s) => (s && s.partner ? s.partner.name : "Partner"),
  async load(params, ctx) { ensureStyles(); return (await ctx.api(`/partners/${enc(params.id)}`, { cache: false })).data; },
  action: (s, ctx) => ({ label: "Add", run: () => add(ctx) }),
  more: (s, ctx) => (s && s.partner ? [[{ label: "Edit", icon: "edit", run: () => partnerSheet(ctx, s.partner, () => ctx.refresh()) }, { label: "Delete the partner", icon: "trash", danger: true, run: () => del(ctx) }]] : []),
  render(s) {
    const p = s.partner, sum = (paid) => s.referrals.filter((r) => !!r.paid_on === paid).reduce((t, r) => t + r.owed_cents, 0);
    return html`<div class="stack">${statGrid([{ label: "Sent", value: String(s.referrals.length) }, { label: "You owe", value: money(sum(false)) }, { label: "Paid", value: money(sum(true)) }], { label: p.name })}
      ${p.company || p.note ? html`<p class="rc-say">${[p.company, p.note].filter(Boolean).join(". ")}</p>` : ""}
      ${p.phone || p.email ? contactRows([p.phone ? { icon: "phone", label: "Phone", value: phone(p.phone), href: "tel:" + p.phone } : null, p.email ? { icon: "mail", label: "Email", value: p.email, href: "mailto:" + p.email } : null].filter(Boolean)) : ""}
      ${sectionLabel("Who they sent")}
      ${listCard(s.referrals.map((r, i) => listRow({ title: r.name || "Customer", sub: r.paid_on ? `Paid ${dateYear(r.paid_on)}` : "Not paid yet", amount: money(r.owed_cents), pill: r.paid_on ? { label: "Paid", tone: "green" } : { label: "Owed", tone: "amber" }, data: { "ref-i": i } })), { label: "Who they sent", empty: "No one yet." })}
      <p class="foot-note">The CRM keeps count. Paying them is up to you.</p></div>`;
  },
  events: { "click [data-ref-i]": (e, el, ctx) => amount(ctx, ctx.state.referrals[Number(el.dataset.refI)]) },
};
async function del(ctx) {
  if (!(await confirmSheet("Delete this partner? The customers they sent stay.", { title: "Delete", yes: "Delete", danger: true }))) return;
  try { await ctx.api(`/partners/${enc(ctx.state.partner.id)}`, { method: "DELETE" }); toast("Deleted"); ctx.go("/partners", { replace: true }); }
  catch (err) { toast(err.message || "That didn't delete.", { bad: true }); }
}
