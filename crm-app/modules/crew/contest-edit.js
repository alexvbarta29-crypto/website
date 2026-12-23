// A contest, new or changed.

import { html, toast } from "../../core/ui.js";
import { field, select, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { localDate } from "../../core/format.js";
import { ensureStyles, cid, enc, METRICS, stale } from "./kit.js";

export default {
  title: (s) => (s && s.contest ? "Edit contest" : "New contest"),
  async load(params, ctx) {
    ensureStyles();
    if (!params.id) return { contest: null, client_id: cid() };
    const r = await ctx.api(`/contests/${enc(params.id)}`, { cache: false });
    return { contest: r.data.contest, etag: r.etag };
  },
  render(s) {
    const c = s.contest || {}, p = c.prizes || [];
    return html`<div class="rs-page"><form class="form" data-contest novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: c.name || "", maxlength: 80, placeholder: "Spring plan push", autocomplete: "off" })}
      ${select({ label: "Who wins", name: "metric", value: c.metric || "agreements", options: METRICS.map(([value, label]) => ({ value, label: "Most: " + label.toLowerCase() })) })}
      ${field({ label: "First day", name: "start_on", type: "date", value: c.start_on || localDate() })}
      ${field({ label: "Last day", name: "end_on", type: "date", value: c.end_on || "" })}
      ${field({ label: "First prize", name: "p1", value: p[0] || "", maxlength: 80, placeholder: "$100", autocomplete: "off" })}
      ${field({ label: "Second prize", name: "p2", value: p[1] || "", maxlength: 80, autocomplete: "off" })}
      ${field({ label: "Third prize", name: "p3", value: p[2] || "", maxlength: 80, autocomplete: "off" })}
      ${checkbox({ label: "Teams race, not people (set them up under Crew, Teams)", name: "by_team", checked: !!c.by_team })}
      ${field({ label: "Note", name: "note", value: c.note || "", maxlength: 500, autocomplete: "off" })}
      <button type="submit" class="btn primary block">${s.contest ? "Save" : "Start the contest"}</button>
      <p class="foot-note">The CRM keeps the standings. You hand out the prizes.</p></form></div>`;
  },
  events: {
    "submit [data-contest]": async (e, form, ctx) => {
      e.preventDefault();
      clearErrors(form);
      const s = ctx.state, v = readForm(form);
      if (!v.name) { showError(form, { field: "name", message: "Name the contest." }); return; }
      if (!v.start_on) { showError(form, { field: "start_on", message: "Pick the first day." }); return; }
      if (!v.end_on) { showError(form, { field: "end_on", message: "Pick the last day." }); return; }
      const body = { name: v.name, metric: v.metric, start_on: v.start_on, end_on: v.end_on, prizes: [v.p1, v.p2, v.p3].filter(Boolean), note: v.note, by_team: v.by_team };
      const btn = form.querySelector("[type=submit]");
      busy(btn, true);
      try {
        const r = s.contest ? await ctx.api(`/contests/${enc(s.contest.id)}`, { method: "PATCH", body, ifMatch: s.etag }) : await ctx.api("/contests", { method: "POST", body: { ...body, client_id: s.client_id } });
        toast(s.contest ? "Saved" : "It's on");
        ctx.go(`/contests/${enc(r.data.contest.id)}`, { replace: true });
      } catch (err) { busy(btn, false); showError(form, stale(err)); }
    },
  },
};
