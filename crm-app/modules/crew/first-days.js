// First days: your steps (read, open, add a file, get done). The office also
// sees how far everyone is, and edits the steps.

import { html, attrs, toast, sheet, listCard, listRow, sectionLabel, icon, openExternal, confirmSheet } from "../../core/ui.js";
import { field, select, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { capture, uploadPhoto } from "../../core/camera.js";
import { dateYear } from "../../core/format.js";
import { ensureStyles, cid, enc } from "./kit.js";

const KIND = [["read", "Something to read"], ["link", "A page to open"], ["file", "A file they add"], ["do", "Something to get done"], ["sign", "An agreement to sign"]];
const FOR = [["all", "Everyone"], ["tech", "Technicians"], ["office", "The office"]];
const opts = (l) => l.map(([value, label]) => ({ value, label }));
const word = (l, k) => (l.find(([x]) => x === k) || ["", ""])[1];
const saveSteps = async (ctx, steps) => { await ctx.api("/first-days/steps", { method: "PUT", body: { steps } }); ctx.refresh(); };

export async function addStaffFile(ctx, { title, user_id, ends_on, step }) {
  const file = await capture({ accept: "image/*,application/pdf" });
  if (!file) return false;
  const r = await ctx.api("/staff-files", { method: "POST", body: { client_id: cid(), title, user_id, ends_on: ends_on || undefined, step } });
  const up = await uploadPhoto({ ownerType: "staff_file", ownerId: r.data.file.id, kind: "document", file });
  await ctx.api(`/staff-files/${enc(r.data.file.id)}`, { method: "PATCH", body: { file_id: up.file.id } });
  return true;
}
function edit(ctx, i) {
  const steps = ctx.state.team.steps, st = i === null ? { kind: "read", for: "all" } : steps[i];
  const s = sheet({ title: i === null ? "New step" : "Edit the step", body: html`<form class="form" data-step-f novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Step", name: "title", value: st.title || "", maxlength: 120, placeholder: "How we greet customers", autocomplete: "off" })}
      ${select({ label: "What it is", name: "kind", value: st.kind, options: opts(KIND) })}
      ${select({ label: "Who does it", name: "for", value: st.for, options: opts(FOR) })}
      <label class="field" data-field="text"><span>The text, or what to do</span><textarea name="text" rows="6" maxlength="5000">${st.text || ""}</textarea></label>
      ${field({ label: "Link", name: "url", value: st.url || "", maxlength: 500, placeholder: "https://", autocapitalize: "none", autocomplete: "off" })}
      <button type="submit" class="btn primary block">Save</button>${i === null ? "" : html`<button type="button" class="btn danger block" data-drop-step>Remove the step</button>`}</form>`,
    events: {
      "submit [data-step-f]": async (e, form) => {
        e.preventDefault(); clearErrors(form);
        const v = readForm(form), list = [...steps], next = { ...(st.key ? { key: st.key } : {}), title: v.title, kind: v.kind, for: v.for, text: v.text, url: v.url };
        if (i === null) list.push(next); else list[i] = next;
        const btn = form.querySelector("[type=submit]"); busy(btn, true);
        try { await saveSteps(ctx, list); s.close(); } catch (err) { busy(btn, false); showError(form, { message: err.message }); }
      },
      "click [data-drop-step]": async () => { if (!(await confirmSheet("Remove this step for everyone?", { title: "Remove", yes: "Remove", danger: true }))) return; try { await saveSteps(ctx, steps.filter((x, n) => n !== i)); s.close(); } catch (err) { toast(err.message, { bad: true }); } },
    } });
}
function signSheet(ctx, key) {
  const st = ctx.state.steps.find((x) => x.key === key);
  const s = sheet({ title: st.title, body: html`<form class="form" data-sign novalidate><div class="err" data-form-err hidden></div><p class="cw-agree">${st.text}</p>
      ${field({ label: "Type your full name to sign", name: "name", maxlength: 120, autocomplete: "name", hint: "This counts as your signature. We keep your name, the time and this exact text." })}
      <button type="submit" class="btn primary block">Sign it</button></form>`,
    events: { "submit [data-sign]": async (e, form) => { e.preventDefault(); clearErrors(form); const btn = form.querySelector("[type=submit]"); busy(btn, true); try { await ctx.api(`/first-days/${enc(key)}`, { method: "POST", body: { done: true, name: readForm(form).name } }); s.close(); toast("Signed"); ctx.refresh(); } catch (err) { busy(btn, false); showError(form, err); } } } });
}
export default {
  title: "First days",
  async load(params, ctx) {
    ensureStyles();
    const [m, t] = await Promise.all([ctx.api("/first-days", { cache: false }), ctx.can("crew:manage") ? ctx.api("/first-days/team", { cache: false }) : null]);
    return { steps: m.data.steps, team: t ? t.data : null };
  },
  more: () => [[{ label: "Staff files", icon: "doc", href: "#/staff-files" }]],
  action: (s, ctx) => (ctx.can("crew:manage") ? { label: "New step", run: () => edit(ctx, null) } : null),
  render(s) {
    const left = s.steps.filter((x) => !x.done).length;
    return html`<div class="stack">
      ${s.steps.length ? html`<p class="cw-about">${left ? `${left} of ${s.steps.length} left.` : "You're all set."}</p><ol class="cw-steps">${s.steps.map((x) => html`<li class="rs-card"><button type="button" class="cw-tick" role="checkbox" ${attrs({ "data-tick": x.key, "aria-checked": String(x.done), "aria-label": x.title })}>${x.done ? icon("check") : ""}</button><div>
          <b>${x.title}</b>${x.text ? (x.text.length > 280 ? html`<details><summary>Read it</summary><p>${x.text}</p></details>` : html`<p>${x.text}</p>`) : ""}
          ${x.kind === "sign" ? (x.done ? html`<p>Signed by ${x.signed_name}, ${dateYear(x.signed_at)}</p>` : html`<button type="button" class="btn small" ${attrs({ "data-sign-step": x.key })}>Read and sign</button>`) : ""}
          ${x.url ? html`<button type="button" class="btn small" ${attrs({ "data-open-step": x.url })}>Open the page</button>` : ""}
          ${x.kind === "file" ? html`<button type="button" class="btn small" ${attrs({ "data-add-step": x.key, "data-title": x.title })}>${x.done ? "Add another" : "Add the file"}</button>` : ""}</div></li>`)}</ol>`
      : s.team && !s.team.steps.length ? listCard([], { empty: { icon: "userplus", title: "No steps yet", text: "List what someone new should read, sign up for and hand in. Each person ticks their own.", action: { label: "New step", data: { "new-step": true } } } }) : html`<p class="rs-empty">Nothing on your list.</p>`}
      ${s.team && s.team.steps.length ? html`${sectionLabel("How everyone's doing")}${listCard(s.team.people.map((p) => listRow({ title: p.name, sub: p.next ? `Next: ${p.next}` : p.total ? "All done" : "No steps", pill: { label: `${p.done} of ${p.total}`, tone: p.done === p.total ? "green" : "grey" } })), { label: "The team" })}
        ${sectionLabel("The steps")}${listCard(s.team.steps.map((x, i) => listRow({ title: x.title, sub: `${word(KIND, x.kind)} · ${word(FOR, x.for)}`, data: { "edit-step": i } })), { label: "The steps" })}` : ""}</div>`;
  },
  events: {
    "click [data-sign-step]": (e, el, ctx) => signSheet(ctx, el.dataset.signStep),
    "click [data-tick]": async (e, el, ctx) => { const st = ctx.state.steps.find((x) => x.key === el.dataset.tick); if (st && st.kind === "sign") { if (!st.done) signSheet(ctx, st.key); return; } try { await ctx.api(`/first-days/${enc(el.dataset.tick)}`, { method: "POST", body: { done: el.getAttribute("aria-checked") !== "true" } }); ctx.refresh(); } catch (err) { toast(err.message, { bad: true }); } },
    "click [data-open-step]": (e, el) => openExternal(el.dataset.openStep),
    "click [data-add-step]": async (e, el, ctx) => { try { if (await addStaffFile(ctx, { title: el.dataset.title, step: el.dataset.addStep })) { toast("Added"); ctx.refresh(); } } catch (err) { toast(err.message || "That didn't upload.", { bad: true }); } },
    "click [data-edit-step]": (e, el, ctx) => edit(ctx, Number(el.dataset.editStep)),
    "click [data-new-step]": (e, el, ctx) => edit(ctx, null),
  },
};
