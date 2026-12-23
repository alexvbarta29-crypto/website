// An item, new or changed.

import { html, toast } from "../../core/ui.js";
import { field, select, readForm, showError, clearErrors, busy, readMoney } from "../../core/forms.js";
import { ensureStyles, cid, enc, stale } from "./kit.js";

const whole = (v) => (v === "" ? null : /^\d+$/.test(v) ? Number(v) : NaN);

export default {
  title: (s) => (s && s.item ? "Edit item" : "New item"),
  async load(params, ctx) {
    ensureStyles();
    if (!params.id) return { item: null, client_id: cid() };
    const r = await ctx.api(`/gear/${enc(params.id)}`, { cache: false });
    return { item: r.data.item, etag: r.etag };
  },
  render(s) {
    const g = s.item || {};
    return html`<div class="rs-page"><form class="form" data-gear novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: g.name || "", maxlength: 80, placeholder: "24 ft ladder", autocomplete: "off" })}
      ${select({ label: "What kind", name: "kind", value: g.kind || "tool", options: [{ value: "tool", label: "A tool: it comes back" }, { value: "supply", label: "A supply: it gets used up" }] })}
      ${field({ label: "How many you have", name: "have", value: g.have ?? "1", inputmode: "numeric", autocomplete: "off" })}
      ${field({ label: "Warn when this many are left", name: "low_at", value: g.low_at ?? "", inputmode: "numeric", autocomplete: "off", hint: "Leave empty for no warning." })}
      ${field({ label: "What one costs", name: "cost_cents", value: g.cost_cents ? (g.cost_cents / 100).toFixed(2) : "", inputmode: "decimal", autocomplete: "off", hint: "Only the office sees this." })}
      ${field({ label: "Next service or check", name: "service_on", type: "date", value: g.service_on || "" })}
      ${field({ label: "Note", name: "note", value: g.note || "", maxlength: 1000, autocomplete: "off" })}
      <button type="submit" class="btn primary block">${s.item ? "Save" : "Add the item"}</button></form></div>`;
  },
  events: {
    "submit [data-gear]": async (e, form, ctx) => {
      e.preventDefault();
      clearErrors(form);
      const s = ctx.state, v = readForm(form);
      const have = whole(v.have), low = whole(v.low_at), cost = v.cost_cents ? readMoney(v.cost_cents) : null;
      if (have === null || Number.isNaN(have)) { showError(form, { field: "have", message: "Use a whole number, like 2." }); return; }
      if (Number.isNaN(low)) { showError(form, { field: "low_at", message: "Use a whole number, or leave it empty." }); return; }
      if (v.cost_cents && (cost === null || cost < 0)) { showError(form, { field: "cost_cents", message: "Enter it like 45.99." }); return; }
      const body = { name: v.name, kind: v.kind, have, low_at: low, cost_cents: cost, service_on: v.service_on || null, note: v.note };
      const btn = form.querySelector("[type=submit]");
      busy(btn, true);
      try {
        const r = s.item ? await ctx.api(`/gear/${enc(s.item.id)}`, { method: "PATCH", body, ifMatch: s.etag }) : await ctx.api("/gear", { method: "POST", body: { ...body, client_id: s.client_id } });
        toast(s.item ? "Saved" : "Added");
        ctx.go(`/gear/${enc(r.data.item.id)}`, { replace: true });
      } catch (err) { busy(btn, false); showError(form, stale(err)); }
    },
  },
};
