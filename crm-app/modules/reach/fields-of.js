// The answers to your own fields on one customer, job or quote.

import { html, toast, emptyCard } from "../../core/ui.js";
import { readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, enc, control, readAnswer } from "./kit.js";

export default {
  title: "More details",
  async load(params, ctx) { ensureStyles(); return { id: params.id, ...(await ctx.api(`/own-fields/of/${enc(params.id)}`, { cache: false })).data }; },
  render(s, ctx) {
    if (!s.fields.length) return emptyCard({ icon: "clipboard", title: "No fields here yet", text: "Set up your own fields in Settings.", action: ctx.can("settings:general") ? { label: "Your own fields", href: "#/settings/own-fields", icon: "gear" } : null });
    return html`<div class="rs-page"><form class="form" data-of novalidate><div class="err" data-form-err hidden></div>${s.fields.map((f) => control(f, s.values[f.key]))}<button type="submit" class="btn primary block">Save</button></form></div>`;
  },
  events: {
    "submit [data-of]": async (e, form, ctx) => {
      e.preventDefault();
      clearErrors(form);
      const s = ctx.state, v = readForm(form), btn = form.querySelector("[type=submit]");
      try {
        const values = Object.fromEntries(s.fields.map((f) => [f.key, readAnswer(f, v[f.key])]));
        busy(btn, true);
        await ctx.api(`/own-fields/of/${enc(s.id)}`, { method: "PUT", body: { values } });
        toast("Saved");
        ctx.back();
      } catch (err) { busy(btn, false); showError(form, err); }
    },
  },
};
