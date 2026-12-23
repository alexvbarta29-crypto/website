// Settings → Data feeds: tell another app when something happens here.

import { html, attrs, listCard, listRow, sheet, toast, confirmSheet, copyText } from "../../core/ui.js";
import { ago, plural } from "../../core/format.js";
import { field, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

const CODE = { timeout: "it took too long", network: "it couldn't be reached", private_address: "that address isn't on the public internet", bad_address: "that address can't be used" };
const why = (c) => CODE[c] || (c ? `it answered ${c}` : "");
function secretSheet(secret) {
  sheet({ title: "Your signing secret", body: html`<div class="stack"><p>Copy it now. It isn't shown again. The other app uses it to check that a message really came from you.</p><p class="rc-secret">${secret}</p><button type="button" class="btn primary block" data-copy-secret>Copy</button></div>`, events: { "click [data-copy-secret]": async () => { toast((await copyText(secret)) === false ? "Press and hold it to copy." : "Copied"); } } });
}
function editor(ctx, f = null) {
  const s = ctx.state, client_id = cid(), on = new Set(f ? f.events : []);
  const sh = sheet({
    title: f ? f.name : "New feed",
    body: html`<form class="form" data-feed novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: (f && f.name) || "", maxlength: 60, placeholder: "Google Sheet", autocomplete: "off" })}
      ${field({ label: "Send it to (an https address)", name: "url", type: "url", value: (f && f.url) || "", placeholder: "https://hooks.example.com/abc", autocomplete: "off" })}
      <fieldset class="field rc-set" data-field="events"><legend>When</legend>${s.events.map((x) => html`<label class="check"><input type="checkbox" ${attrs({ "data-ev": x.key, checked: on.has(x.key) })}><span>${x.label}</span></label>`)}<small class="why" hidden></small></fieldset>
      ${checkbox({ label: "Send the customer's name, phone and email too", name: "people", checked: !!(f && f.people) })}
      ${f ? checkbox({ label: "Turned on", name: "on", checked: !!f.on }) : ""}
      <button type="submit" class="btn primary block">Save</button>
      ${f ? html`<button type="button" class="btn block" data-try>Send a test</button><button type="button" class="btn block" data-rotate>Make a new secret</button><button type="button" class="btn block danger" data-drop>Delete</button>` : ""}</form>`,
    events: {
      "submit [data-feed]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form), events = [...form.querySelectorAll("[data-ev]:checked")].map((x) => x.dataset.ev);
        if (!v.name) { showError(form, { field: "name", message: "Name the feed." }); return; }
        if (!v.url) { showError(form, { field: "url", message: "Where should it go?" }); return; }
        if (!events.length) { showError(form, { field: "events", message: "Pick at least one." }); return; }
        const body = { name: v.name, url: v.url, events, people: !!v.people, ...(f ? { on: !!v.on } : {}) }, btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { const r = f ? await ctx.api(`/feeds/${enc(f.id)}`, { method: "PATCH", body }) : await ctx.api("/feeds", { method: "POST", body: { ...body, client_id } }); sh.close(); toast("Saved"); ctx.refresh(); if (!f && r.data.secret) secretSheet(r.data.secret); }
        catch (err) { busy(btn, false); showError(form, err); }
      },
      "click [data-try]": async (e, el) => { busy(el, true); try { const r = await ctx.api(`/feeds/${enc(f.id)}/test`, { method: "POST", body: {} }); toast(r.data.ok ? "It got there" : r.data.practice ? "Tests go out from the live site only." : `It didn't get there: ${why(r.data.code)}.`, { bad: !r.data.ok, ms: 4000 }); } catch (err) { toast(err.message || "That didn't send.", { bad: true }); } busy(el, false); },
      "click [data-rotate]": async () => { if (!(await confirmSheet("The old secret stops working right away.", { title: "New secret", yes: "Make a new one" }))) return; try { const r = await ctx.api(`/feeds/${enc(f.id)}/secret`, { method: "POST", body: {} }); sh.close(); secretSheet(r.data.secret); } catch (err) { toast(err.message || "That didn't work.", { bad: true }); } },
      "click [data-drop]": async () => { if (!(await confirmSheet("Delete this feed? Nothing more is sent to it.", { title: "Delete", yes: "Delete", danger: true }))) return; try { await ctx.api(`/feeds/${enc(f.id)}`, { method: "DELETE" }); sh.close(); toast("Deleted"); ctx.refresh(); } catch (err) { toast(err.message || "That didn't delete.", { bad: true }); } },
    },
  });
}
export default {
  title: "Data feeds",
  async load(params, ctx) { ensureStyles(); return (await ctx.api("/feeds", { cache: false })).data; },
  action: (s, ctx) => ({ label: "New feed", run: () => editor(ctx) }),
  render: (s) => html`<div class="stack">${s.sending ? "" : html`<p class="rc-say"><b>Not sending yet.</b> Feeds start when the CRM takes over from Rotor. You can set them up now.</p>`}
    ${listCard(s.feeds.map((f, i) => listRow({ title: f.name, sub: [plural(f.events.length, "kind of news", "kinds of news"), f.last_at ? `${f.last_ok ? "last sent" : "last try failed"} ${ago(f.last_at)}${f.last_ok ? "" : ` (${why(f.last_code)})`}` : "nothing sent yet"].join(" · "), pill: f.on ? { label: "On", tone: "green" } : { label: "Off", tone: "grey" }, data: { "feed-i": i } })),
    { label: "Data feeds", empty: { icon: "plug", title: "No feeds yet", text: "Send new leads or finished jobs to Zapier, Make or a spreadsheet as they happen.", action: { label: "New feed", data: { "feed-new": true } } } })}</div>`,
  events: { "click [data-feed-i]": (e, el, ctx) => editor(ctx, ctx.state.feeds[Number(el.dataset.feedI)]), "click [data-feed-new]": (e, el, ctx) => editor(ctx) },
};
