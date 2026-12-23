// Job checks: finished visits and their photos. Looks good, or Needs another
// look with what to fix (the people on it are told).

import { html, attrs, toast, statusPill, emptyCard, sheet } from "../../core/ui.js";
import { photoTile } from "../../core/camera.js";
import { dateShort, plural } from "../../core/format.js";
import { readForm, showError, busy } from "../../core/forms.js";
import { ensureStyles, enc } from "./kit.js";

const say = (ctx, visit, body) => ctx.api(`/job-checks/${enc(visit)}`, { method: "POST", body });
export default {
  title: "Job checks",
  async load(params, ctx) { ensureStyles(); const r = await ctx.api("/job-checks", { cache: false }); return { rows: r.data, ...r.meta }; },
  render(s) {
    if (!s.rows.length) return emptyCard({ icon: "camera", title: "Nothing to look over", text: "Visits finished in the last two weeks show here with their photos." });
    return html`<div class="stack"><p class="cw-about">${s.waiting ? `${plural(s.waiting, "visit")} to look over.` : "All looked over."}</p>
      ${s.rows.map((v) => html`<article class="rs-card cw-check"><header><a href="${"#/visits/" + enc(v.visit)}"><b>${v.name}</b></a>${v.verdict ? statusPill(v.verdict === "good" ? "Looks good" : "Another look", v.verdict === "good" ? "green" : "amber") : ""}</header>
        <p>${[v.title, v.town, dateShort(v.date), v.crew.join(", ")].filter(Boolean).join(" · ")}</p>
        ${v.photos.length ? html`<div class="cw-photos">${v.photos.map((id) => photoTile(id, { alt: `A photo from ${v.name}` }))}</div>` : html`<p class="muted">No photos on this visit.</p>`}
        ${v.photo_count > v.photos.length ? html`<p class="muted">${String(v.photo_count - v.photos.length)} more on the visit.</p>` : ""}
        ${v.note ? html`<p>${v.note}</p>` : ""}
        <div class="btn-row">${v.verdict === "good" ? "" : html`<button type="button" class="btn small" ${attrs({ "data-good": v.visit })}>Looks good</button>`}<button type="button" class="btn small" ${attrs({ "data-redo": v.visit, "data-name": v.name })}>${v.verdict === "redo" ? "Change the note" : "Needs another look"}</button></div></article>`)}
      ${s.more ? html`<p class="foot-note">${plural(s.more, "older visit")} not shown.</p>` : ""}</div>`;
  },
  events: {
    "click [data-good]": async (e, el, ctx) => { busy(el, true); try { await say(ctx, el.dataset.good, { verdict: "good" }); ctx.refresh(); } catch (err) { busy(el, false); toast(err.message || "That didn't save.", { bad: true }); } },
    "click [data-redo]": (e, el, ctx) => {
      const s = sheet({ title: el.dataset.name, body: html`<form class="form" data-fix novalidate><div class="err" data-form-err hidden></div><label class="field" data-field="note"><span>What needs fixing?</span><textarea name="note" rows="4" maxlength="500"></textarea><small class="why" hidden></small></label><button type="submit" class="btn primary block">Send it to the crew</button></form>`,
        events: { "submit [data-fix]": async (ev, form) => { ev.preventDefault(); const btn = form.querySelector("[type=submit]"); busy(btn, true); try { await say(ctx, el.dataset.redo, { verdict: "redo", note: readForm(form).note }); s.close(); toast("The crew has it"); ctx.refresh(); } catch (err) { busy(btn, false); showError(form, err); } } } });
    },
  },
};
