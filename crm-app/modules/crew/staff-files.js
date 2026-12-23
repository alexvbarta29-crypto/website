// Staff files: licenses, insurance, tax forms, the ones ending soonest first.
// Its person and the office can open one, nobody else.

import { html, toast, sheet, listCard, listRow, openExternal, actionSheet, confirmSheet } from "../../core/ui.js";
import { field, select, readForm, showError, busy } from "../../core/forms.js";
import { fileUrl } from "../../core/camera.js";
import { dateYear } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";
import { addStaffFile } from "./first-days.js";

const PILL = { ended: { label: "Out of date", tone: "red" }, soon: { label: "Ends soon", tone: "amber" }, ok: null };
function add(ctx) {
  const team = ctx.state.team;
  const s = sheet({ title: "New file", body: html`<form class="form" data-sf novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "What it is", name: "title", maxlength: 120, placeholder: "Driver's license", autocomplete: "off" })}
      ${team.length ? select({ label: "Whose", name: "user_id", value: ctx.user.id, options: team.map((p) => ({ value: p.uid, label: p.name })) }) : ""}
      ${field({ label: "Good until (optional)", name: "ends_on", type: "date" })}
      <button type="submit" class="btn primary block">Pick the file</button></form>`,
    events: { "submit [data-sf]": async (e, form) => {
      e.preventDefault();
      const v = readForm(form), btn = form.querySelector("[type=submit]");
      if (!v.title) { showError(form, { field: "title", message: "Say what it is." }); return; }
      busy(btn, true, "Adding…");
      try { if (await addStaffFile(ctx, v)) { s.close(); toast("Added"); ctx.refresh(); } else busy(btn, false); } catch (err) { busy(btn, false); showError(form, err); }
    } } });
}
export default {
  title: "Staff files",
  async load(params, ctx) { ensureStyles(); const r = await ctx.api("/staff-files", { cache: false }); return { rows: r.data, team: r.meta.team }; },
  action: (s, ctx) => ({ label: "New file", run: () => add(ctx) }),
  render: (s) => html`<div class="stack">${listCard(s.rows.map((f) => listRow({ title: f.title, sub: [s.team.length ? f.who : null, f.ends_on ? `good until ${dateYear(f.ends_on)}` : null, f.file_id ? null : "no file yet"].filter(Boolean).join(" · "), pill: PILL[f.state], data: { "sf-open": f.key } })), {
    label: "Files", empty: { icon: "doc", title: "No files yet", text: "A license, an insurance card, a tax form. Add the day it runs out and it moves to the top before then.", action: { label: "New file", data: { "sf-new": true } } } })}</div>`,
  events: {
    "click [data-sf-new]": (e, el, ctx) => add(ctx),
    "click [data-sf-open]": (e, el, ctx) => {
      const f = ctx.state.rows.find((x) => x.key === el.dataset.sfOpen);
      actionSheet(f.title, [[f.file_id && { label: "Open it", icon: "doc", run: () => openExternal(fileUrl(f.file_id)) }, ctx.can("crew:manage") && { label: "Delete it", icon: "trash", danger: true, run: async () => {
        if (!(await confirmSheet("Delete this file?", { title: "Delete", yes: "Delete", danger: true }))) return;
        try { await ctx.api(`/staff-files/${enc(f.key)}`, { method: "DELETE" }); toast("Deleted"); ctx.refresh(); } catch (err) { toast(err.message, { bad: true }); }
      } }].filter(Boolean)]);
    },
  },
};
