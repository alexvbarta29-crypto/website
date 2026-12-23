// Settings → Job rules: your lead sources, the smallest job, blocked numbers.

import { html, toast, listCard, listRow, sectionLabel } from "../../core/ui.js";
import { phone, money } from "../../core/format.js";
import { field, readForm, readMoney, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles } from "./kit.js";

async function save(ctx, body, ok, form = null) {
  const btn = form && form.querySelector("[type=submit]");
  if (btn) busy(btn, true);
  try { const r = await ctx.api("/own-rules", { method: "PUT", body }); Object.assign(ctx.state, r.data); toast(ok); ctx.rerender(); }
  catch (err) { if (btn) { busy(btn, false); showError(form, err); } else toast(err.message || "That didn't save.", { bad: true }); }
}
export default {
  title: "Job rules",
  async load(params, ctx) { ensureStyles(); return (await ctx.api("/own-rules", { cache: false })).data; },
  render: (s) => html`<div class="stack">
    ${sectionLabel("Smallest job")}
    <form class="form rs-card rc-pad" data-floor novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Don't book a job under", name: "floor", value: s.min_job_cents ? (s.min_job_cents / 100).toFixed(2) : "", inputmode: "decimal", placeholder: "No limit", autocomplete: "off", hint: s.min_job_cents ? `New jobs start at ${money(s.min_job_cents)}. Touch-ups and warranty visits are still free.` : "Leave it empty for no limit." })}
      <button type="submit" class="btn primary block">Save</button></form>
    ${sectionLabel("Where leads come from")}
    <form class="form rs-card rc-pad" data-source novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Add your own", name: "source", maxlength: 60, placeholder: "Home show", autocomplete: "off" })}
      <button type="submit" class="btn block">Add</button></form>
    ${listCard([...s.sources.map((x, i) => listRow({ title: x, sub: "Yours", action: { icon: "trash", label: `Remove ${x}`, data: { "source-drop": i } } })),
      ...s.standard.map((x, i) => { const off = s.hidden_sources.includes(x); return listRow({ title: x, pill: off ? { label: "Hidden", tone: "grey" } : null, action: { icon: off ? "plus" : "minus", label: `${off ? "Show" : "Hide"} ${x}`, data: { "source-flip": i } } }); })], { label: "Lead sources" })}
    <p class="foot-note">Hiding one takes it off the list for new leads. Leads that already have it keep it.</p>
    ${sectionLabel("Blocked numbers")}
    <form class="form rs-card rc-pad" data-block novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Phone number", name: "phone", type: "tel", autocomplete: "off" })}
      ${field({ label: "Why (optional)", name: "note", maxlength: 80, placeholder: "Spam", autocomplete: "off" })}
      <button type="submit" class="btn block">Block</button></form>
    ${listCard(s.blocked.map((b, i) => listRow({ title: phone(b.phone), sub: b.note || "", action: { icon: "trash", label: `Unblock ${phone(b.phone)}`, data: { "block-drop": i } } })), { label: "Blocked numbers", empty: "No one is blocked." })}
    <p class="foot-note">A text from a blocked number isn't kept and nobody is told. If they text STOP, that still counts.</p></div>`,
  events: {
    "submit [data-floor]": (e, form, ctx) => { e.preventDefault(); clearErrors(form); const v = readForm(form).floor, c = v ? readMoney(v) : 0; if (c === null || c < 0) { showError(form, { field: "floor", message: "Enter an amount like 150.00." }); return; } save(ctx, { min_job_cents: c }, "Saved", form); },
    "submit [data-source]": (e, form, ctx) => { e.preventDefault(); clearErrors(form); const v = readForm(form).source, s = ctx.state; if (!v) { showError(form, { field: "source", message: "Name it." }); return; } if ([...s.sources, ...s.standard, "Other"].some((x) => x.toLowerCase() === v.toLowerCase())) { showError(form, { field: "source", message: "That one is already on the list." }); return; } save(ctx, { sources: [...s.sources, v] }, "Added", form); },
    "submit [data-block]": (e, form, ctx) => { e.preventDefault(); clearErrors(form); const v = readForm(form), s = ctx.state; if (!v.phone) { showError(form, { field: "phone", message: "Which number?" }); return; } save(ctx, { blocked: [...s.blocked, { phone: v.phone, ...(v.note ? { note: v.note } : {}) }] }, "Blocked", form); },
    "click [data-source-drop]": (e, el, ctx) => save(ctx, { sources: ctx.state.sources.filter((_, i) => i !== Number(el.dataset.sourceDrop)) }, "Removed"),
    "click [data-source-flip]": (e, el, ctx) => { const s = ctx.state, x = s.standard[Number(el.dataset.sourceFlip)], off = s.hidden_sources.includes(x); save(ctx, { hidden_sources: off ? s.hidden_sources.filter((y) => y !== x) : [...s.hidden_sources, x] }, off ? "Shown" : "Hidden"); },
    "click [data-block-drop]": (e, el, ctx) => save(ctx, { blocked: ctx.state.blocked.filter((_, i) => i !== Number(el.dataset.blockDrop)) }, "Unblocked"),
  },
};
