// Settings → Your own fields: extra things to keep on a customer, a job or
// a quote. Turning one off keeps the answers already there.

import { html, listCard, listRow, sheet, toast } from "../../core/ui.js";
import { field, select, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, KINDS, ON, labelOf } from "./kit.js";

const opts = (l) => l.map(([value, label]) => ({ value, label }));
const save = async (ctx, fields) => { const r = await ctx.api("/own-fields", { method: "PUT", body: { fields } }); ctx.state.fields = r.data.fields; ctx.rerender(); };
function editor(ctx, i) {
  const f = i === null ? { on: "contact", kind: "text" } : ctx.state.fields[i];
  const s = sheet({
    title: i === null ? "New field" : f.label,
    body: html`<form class="form" data-own novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "label", value: f.label || "", maxlength: 60, placeholder: "Ladder needed", autocomplete: "off" })}
      ${select({ label: "Goes on", name: "on", value: f.on, options: opts(ON) })}
      ${select({ label: "Kind of answer", name: "kind", value: f.kind, options: opts(KINDS) })}
      <label class="field" data-field="choices"><span>Choices, one per line (for "Pick from a list")</span><textarea name="choices" rows="4">${(f.choices || []).join("\n")}</textarea></label>
      ${field({ label: "Hint", name: "hint", value: f.hint || "", maxlength: 160, autocomplete: "off" })}
      ${i === null ? "" : checkbox({ label: "Turned off (answers already there still show)", name: "off", checked: !!f.off })}
      <button type="submit" class="btn primary block">Save</button></form>`,
    events: {
      "submit [data-own]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form);
        if (!v.label) { showError(form, { field: "label", message: "Name the field." }); return; }
        const choices = v.choices.split("\n").map((x) => x.trim()).filter(Boolean);
        if (v.kind === "choice" && !choices.length) { showError(form, { field: "choices", message: "Add at least one choice." }); return; }
        // what it goes on and its kind stay as they were once it has a key: answers depend on them
        const next = { ...(f.key ? { key: f.key, on: f.on, kind: f.kind } : { on: v.on, kind: v.kind }), label: v.label, hint: v.hint, ...(choices.length ? { choices } : {}), off: !!v.off };
        const list = [...ctx.state.fields];
        if (i === null) list.push(next); else list[i] = next;
        const btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { await save(ctx, list); s.close(); toast("Saved"); } catch (err) { busy(btn, false); showError(form, err); }
      },
    },
  });
  if (f.key) for (const n of ["on", "kind"]) { const el = s.el.querySelector(`[name=${n}]`); if (el) el.disabled = true; }
}
export default {
  title: "Your own fields",
  async load(params, ctx) { ensureStyles(); return { fields: (await ctx.api("/own-fields", { cache: false })).data.fields }; },
  action: (s, ctx) => ({ label: "New field", run: () => editor(ctx, null) }),
  render: (s) => html`<div class="stack">${ON.map(([on, label]) => { const rows = s.fields.map((f, i) => [f, i]).filter(([f]) => f.on === on); return rows.length ? html`<h2 class="rs-label">${label}</h2>${listCard(rows.map(([f, i]) => listRow({ title: f.label, sub: labelOf(KINDS, f.kind), pill: f.off ? { label: "Off", tone: "grey" } : null, data: { "own-i": i } })), { label })}` : ""; })}
    ${s.fields.length ? "" : listCard([], { empty: { icon: "clipboard", title: "No fields of your own yet", text: "Anything the CRM doesn't already ask: ladder height, water spigot, who to call first.", action: { label: "New field", data: { "own-new": true } } } })}</div>`,
  events: { "click [data-own-i]": (e, el, ctx) => editor(ctx, Number(el.dataset.ownI)), "click [data-own-new]": (e, el, ctx) => editor(ctx, null) },
};
