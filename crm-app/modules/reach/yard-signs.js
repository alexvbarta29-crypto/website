// Yard signs out: where each one is, when to pick it up, and "Got it". The
// ones due come first. "I'm standing at it" keeps the spot so directions
// lead back to it.

import { html, listCard, listRow, sheet, toast, actionSheet, confirmSheet } from "../../core/ui.js";
import { dateShort } from "../../core/format.js";
import { field, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

const day = (d) => dateShort(d).split(", ")[1] || "";
const directions = (r) => "https://maps.apple.com/?daddr=" + encodeURIComponent(r.lat !== null && r.lng !== null ? `${r.lat},${r.lng}` : r.place);
function place(ctx) {
  const client_id = cid();
  const s = sheet({
    title: "Place a sign",
    body: html`<form class="form" data-sign novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Address or corner", name: "place", maxlength: 160, placeholder: "100 Example Ave, Delano", autocomplete: "off" })}
      ${checkbox({ label: "I'm standing at it (keep this spot)", name: "here" })}
      ${field({ label: "Pick it up in how many days?", name: "days", value: "30", inputmode: "numeric", autocomplete: "off" })}
      ${field({ label: "Note", name: "note", maxlength: 300, placeholder: "By the mailbox", autocomplete: "off" })}
      <button type="submit" class="btn primary block">Save</button></form>`,
    events: {
      "submit [data-sign]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form);
        if (!v.place) { showError(form, { field: "place", message: "Say where it is." }); return; }
        const btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try {
          let at = null;
          if (v.here) { const { locateOnce } = await import("../map/mapview.js"); at = await locateOnce(); if (!at || at.denied) { busy(btn, false); showError(form, { message: "Your phone didn't share where you are. Uncheck the box to save it by address." }); return; } }
          await ctx.api("/yard-signs", { method: "POST", body: { client_id, place: v.place, note: v.note || undefined, days: Number(v.days), ...(at ? { lat: at.lat, lng: at.lng } : {}) } });
          s.close(); toast("Saved"); ctx.refresh();
        } catch (err) { busy(btn, false); showError(form, err); }
      },
    },
  });
}
const got = async (ctx, r) => { try { await ctx.api(`/yard-signs/${enc(r.key)}/collected`, { method: "POST", body: {} }); toast("Picked up"); ctx.refresh(); } catch (err) { toast(err.message || "That didn't save.", { bad: true }); } };
const drop = async (ctx, r) => { if (!(await confirmSheet("Delete this sign from the list?", { title: "Delete", yes: "Delete", danger: true }))) return; try { await ctx.api(`/yard-signs/${enc(r.key)}`, { method: "DELETE" }); toast("Deleted"); ctx.refresh(); } catch (err) { toast(err.message || "That didn't delete.", { bad: true }); } };
export default {
  title: "Yard signs out",
  async load(params, ctx) { ensureStyles(); const r = await ctx.api("/yard-signs", { cache: false }); return { rows: r.data }; },
  action: (s, ctx) => ({ label: "Place a sign", run: () => place(ctx) }),
  render(s) {
    const due = s.rows.filter((r) => r.due).length;
    return html`<div class="stack">${s.rows.length ? html`<p class="rc-say"><b>${s.rows.length} out.</b> ${due ? `${due} ready to pick up.` : "None due yet."}</p>` : ""}
      ${listCard(s.rows.map((r, i) => listRow({ title: r.place, sub: [r.collect_on ? `${r.due ? "Was due" : "Pick up"} ${day(r.collect_on)}` : null, r.note, r.who].filter(Boolean).join(" · "), pill: r.due ? { label: "Pick up", tone: "amber" } : null, edge: r.due ? "amber" : null, data: { "sign-i": i } })),
    { label: "Yard signs", empty: { icon: "pin", title: "No signs out", text: "Log a sign when you put it in the ground, so it comes back.", action: { label: "Place a sign", data: { "sign-new": true } } } })}</div>`;
  },
  events: {
    "click [data-sign-new]": (e, el, ctx) => place(ctx),
    "click [data-sign-i]": (e, el, ctx) => {
      const r = ctx.state.rows[Number(el.dataset.signI)];
      if (!r) return;
      actionSheet(r.place, [[{ label: "Got it, picked up", icon: "check", run: () => got(ctx, r) }, { label: "Directions", icon: "nav", run: () => window.open(directions(r), "_blank", "noopener") }], ctx.can("crew:manage") ? [{ label: "Delete", icon: "trash", danger: true, run: () => drop(ctx, r) }] : []].filter((g) => g.length));
    },
  },
};
