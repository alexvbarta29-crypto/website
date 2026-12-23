// The customer's page: the other people on the account (a spouse, a
// property manager, who has the gate code). Call or text them from here;
// the CRM's own messages still go only to the customer.

import { html, delegate, listRow, sheet, toast, confirmSheet } from "../../core/ui.js";
import { phone } from "../../core/format.js";
import { field, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

const sub = (p) => [p.role, p.phone ? phone(p.phone) : null, p.email, p.note].filter(Boolean).join(" · ");
const body = (s) => html`<ul class="rc-people">${s.rows.map((p, i) => listRow({ title: p.name, sub: sub(p), data: { "person-i": i }, action: p.phone ? { icon: "call", label: `Call ${p.name}`, href: "tel:" + p.phone } : null }))}</ul>`;

function editor(ctx, id, p = null) {
  const client_id = cid();
  const s = sheet({
    title: p ? p.name : "Add a person",
    body: html`<form class="form" data-person novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: (p && p.name) || "", maxlength: 120, autocomplete: "off" })}
      ${field({ label: "Who they are", name: "role", value: (p && p.role) || "", maxlength: 60, placeholder: "Property manager", autocomplete: "off" })}
      ${field({ label: "Phone", name: "phone", type: "tel", value: (p && p.phone) || "", autocomplete: "off" })}
      ${field({ label: "Email", name: "email", type: "email", value: (p && p.email) || "", autocomplete: "off" })}
      ${field({ label: "Note", name: "note", value: (p && p.note) || "", maxlength: 500, autocomplete: "off" })}
      <button type="submit" class="btn primary block">Save</button>
      ${p ? html`<button type="button" class="btn block danger" data-drop>Remove</button>` : ""}</form>`,
    events: {
      "submit [data-person]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form);
        if (!v.name) { showError(form, { field: "name", message: "Add their name." }); return; }
        const b = { name: v.name, role: v.role, phone: v.phone, email: v.email, note: v.note }, btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { await (p ? ctx.api(`/people/${enc(p.id)}`, { method: "PATCH", body: b }) : ctx.api(`/people/of/${enc(id)}`, { method: "POST", body: { ...b, client_id } })); s.close(); toast("Saved"); again(); }
        catch (err) { busy(btn, false); showError(form, err); }
      },
      "click [data-drop]": async () => {
        if (!(await confirmSheet(`Remove ${p.name}?`, { title: "Remove", yes: "Remove", danger: true }))) return;
        try { await ctx.api(`/people/${enc(p.id)}`, { method: "DELETE" }); s.close(); toast("Removed"); again(); } catch (err) { toast(err.message || "That didn't work.", { bad: true }); }
      },
    },
  });
}
// (the customer's page has its own events; a card's taps are wired once, for the customer on screen)
let cur = null, wired = false;
const again = () => { if (cur) { cur.ctx.state.tabMod = null; cur.ctx.rerender(); } };
function wire() {
  if (wired || typeof document === "undefined") return;
  wired = true;
  delegate(document, {
    "click [data-person-new]": () => { if (cur) editor(cur.ctx, cur.id); },
    "click [data-person-i]": (e, el) => { const p = cur && cur.rows[Number(el.dataset.personI)]; if (p) editor(cur.ctx, cur.id, p); },
  });
}
export default {
  async load(params, ctx) {
    ensureStyles();
    wire();
    if (!ctx.can("contacts:read_all")) return { denied: true };
    const rows = (await ctx.api(`/people/of/${enc(params.id)}`, { cache: false })).data;
    cur = { ctx, id: params.id, rows };
    return { id: params.id, rows };
  },
  cards: (s) => (!s || s.denied || !s.id ? [] : [{ key: "people", tab: "details", title: "Other people", add: { label: "Add a person", short: "Add", data: { "person-new": true } }, body: s.rows.length ? body(s) : null, empty: "A spouse, a property manager, whoever has the gate code." }]),
  render: (s) => (s.denied || !s.id ? html`` : html`<div class="card">${body(s)}<button type="button" class="btn block" data-person-new>Add a person</button></div>`),
};
