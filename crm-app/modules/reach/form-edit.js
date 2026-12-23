// One web form, new or saved: its words, what it asks, its link.

import { html, toast, copyText, confirmSheet, pillBtn } from "../../core/ui.js";
import { field, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

const urlOf = (f) => `${location.origin}/p/form/${f.slug}`;
const n = (v) => (/^\d+$/.test(v || "") ? Number(v) : null);
export default {
  title: (s) => (s && s.form ? s.form.name : "New form"),
  async load(params, ctx) {
    ensureStyles();
    if (!params.id) return { form: null, client_id: cid() };
    const r = await ctx.api(`/forms/${enc(params.id)}`, { cache: false });
    return { form: r.data.form, etag: r.etag };
  },
  more: (s, ctx) => (s && s.form ? [[{ label: "Delete the form", icon: "trash", danger: true, run: () => del(ctx) }]] : []),
  render(s) {
    const f = s.form || { services: ["Exterior windows", "Interior windows", "Gutters"], ask_address: true, ask_day: true };
    return html`<div class="rs-page">${s.form && f.live ? html`<div class="rs-card rc-link"><p>${urlOf(f)}</p><div class="btn-row">${pillBtn("Copy the link", { icon: "copy", data: { "copy-form": true } })}${pillBtn("See it", { icon: "link", ext: urlOf(f) })}</div></div>` : ""}
      <form class="form" data-form-f novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name (only you see it)", name: "name", value: f.name || "", maxlength: 60, placeholder: "Spring windows", autocomplete: "off" })}
      ${field({ label: "Its link", name: "slug", value: f.slug || "", maxlength: 40, autocomplete: "off", autocapitalize: "none", hint: "The end of the web address. Leave empty to use the name." })}
      ${field({ label: "Headline", name: "heading", value: f.heading || "", maxlength: 90, placeholder: "Get a window cleaning price", autocomplete: "off" })}
      <label class="field" data-field="intro"><span>A line under it</span><textarea name="intro" rows="2" maxlength="400">${f.intro || ""}</textarea></label>
      <label class="field" data-field="services"><span>Services to pick from, one per line</span><textarea name="services" rows="4">${(f.services || []).join("\n")}</textarea><small class="why" hidden></small></label>
      ${checkbox({ label: "Ask for their email", name: "ask_email", checked: !!f.ask_email })}
      ${checkbox({ label: "Ask for their address", name: "ask_address", checked: !!f.ask_address })}
      ${checkbox({ label: "Let them ask for a day that still has room", name: "ask_day", checked: !!f.ask_day })}
      <div class="rc-two">${field({ label: "Earliest, in days", name: "notice_days", value: f.notice_days ?? 3, inputmode: "numeric" })}${field({ label: "A day is full at", name: "per_day", value: f.per_day ?? 5, inputmode: "numeric", hint: "visits" })}</div>
      ${field({ label: "Lead source", name: "source", value: f.source || "Website", maxlength: 60, autocomplete: "off" })}
      ${field({ label: "Thank-you line", name: "thanks", value: f.thanks || "", maxlength: 300, placeholder: "Thanks! We'll be in touch soon.", autocomplete: "off" })}
      ${checkbox({ label: "Open: anyone with the link can fill it in", name: "live", checked: !!f.live })}
      <button type="submit" class="btn primary block">${s.form ? "Save" : "Make the form"}</button>
      <p class="foot-note">A day they ask for is a request. You book it.</p></form></div>`;
  },
  events: {
    "click [data-copy-form]": async (e, el, ctx) => { await copyText(urlOf(ctx.state.form)); toast("Link copied"); },
    "submit [data-form-f]": async (e, form, ctx) => {
      e.preventDefault();
      clearErrors(form);
      const s = ctx.state, v = readForm(form);
      if (!v.name) { showError(form, { field: "name", message: "Name the form." }); return; }
      if (!v.heading) { showError(form, { field: "heading", message: "Add a headline." }); return; }
      const body = { ...v, slug: v.slug || v.name, services: v.services.split("\n").map((x) => x.trim()).filter(Boolean), notice_days: n(v.notice_days) || 3, per_day: n(v.per_day) || 5 };
      const btn = form.querySelector("[type=submit]");
      busy(btn, true);
      try {
        const r = s.form ? await ctx.api(`/forms/${enc(s.form.id)}`, { method: "PATCH", body, ifMatch: s.etag }) : await ctx.api("/forms", { method: "POST", body: { ...body, client_id: s.client_id } });
        toast("Saved");
        if (s.form) ctx.refresh(); else ctx.go(`/forms/${enc(r.data.form.id)}`, { replace: true });
      } catch (err) { busy(btn, false); showError(form, err.status === 412 ? { message: "Someone else just changed it. Go back and look again." } : err); }
    },
  },
};
async function del(ctx) {
  if (!(await confirmSheet("Delete this form? Its link stops working. The leads stay.", { title: "Delete", yes: "Delete", danger: true }))) return;
  try { await ctx.api(`/forms/${enc(ctx.state.form.id)}`, { method: "DELETE" }); toast("Deleted"); ctx.go("/forms", { replace: true }); }
  catch (err) { toast(err.message || "That didn't delete.", { bad: true }); }
}
