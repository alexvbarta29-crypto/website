// A job that repeats: pick how often and how many times, see the days, then
// each one is booked as its own job. Booking walks through the days one by
// one, so a dropped signal picks up where it stopped. "Stop" cancels what's
// still to come.

import { html, attrs, toast, sheet, listCard, listRow, confirmSheet, sectionLabel, emptyCard } from "../../core/ui.js";
import { dateLong, localDate, money, plural, timeWindow } from "../../core/format.js";
import { field, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, enc } from "./kit.js";

const PRESETS = [["1w", 1, "week", "Every week"], ["2w", 2, "week", "Every 2 weeks"], ["4w", 4, "week", "Every 4 weeks"], ["1m", 1, "month", "Every month"], ["2m", 2, "month", "Every 2 months"], ["3m", 3, "month", "Every 3 months"], ["6m", 6, "month", "Twice a year"], ["12m", 12, "month", "Every year"]];
export const everyLabel = (every, unit) => (PRESETS.find(([, n, u]) => n === every && u === unit) || [0, 0, 0, `Every ${plural(every, unit)}`])[3];
// "2027 · 9:00–11:00 AM" (the year when it isn't this one)
const when = (d, t) => [d.slice(0, 4) !== localDate().slice(0, 4) ? d.slice(0, 4) : null, timeWindow(t.start, t.end)].filter(Boolean).join(" · ");

// Books every day not booked yet; the screen counts up. Stops on the first problem and says so.
async function bookAll(ctx) {
  const s = ctx.state, days = s.repeat.days;
  s.working = true;
  s.problem = null;
  ctx.rerender();
  for (let i = 0; i < days.length; i++) {
    if (days[i].job_id && !days[i].redo) continue;
    try { const r = await ctx.api(`/repeats/${enc(s.id)}/book`, { method: "POST", body: { n: i + 1 } }); days[i].job_id = r.data.job_id; delete days[i].redo; ctx.rerender(); }
    catch (err) { s.problem = err.message || "That didn't book."; break; }
  }
  s.working = false;
  if (!s.problem) toast("All booked");
  ctx.rerender();
}
// Change the visits still to come: their time, who goes, or push them all by some days.
function changeSheet(ctx) {
  const s = ctx.state, r = s.repeat, on = new Set(r.assignee_ids || []);
  const sh = sheet({
    title: "Change the rest",
    body: html`<form class="form" data-change novalidate><div class="err" data-form-err hidden></div>
      <div class="rc-two">${field({ label: "From", name: "start", type: "time", value: r.start })}${field({ label: "To", name: "end", type: "time", value: r.end })}</div>
      ${field({ label: "Move them all by how many days?", name: "later", value: "0", inputmode: "text", autocomplete: "off", hint: "7 is a week later. -1 is a day sooner." })}
      <fieldset class="field rc-set"><legend>Who goes</legend>${s.people.map((p) => html`<label class="check"><input type="checkbox" ${attrs({ "data-who": p.uid, checked: on.has(p.uid) })}><span>${p.name}</span></label>`)}</fieldset>
      <button type="submit" class="btn primary block">Change the visits to come</button>
      <p class="foot-note">No text goes out about it. Tell the customer if it matters to them.</p></form>`,
    events: {
      "submit [data-change]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const v = readForm(form), later = Number(v.later || 0);
        if (!Number.isInteger(later)) { showError(form, { field: "later", message: "A whole number of days." }); return; }
        const btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { const x = await ctx.api(`/repeats/${enc(s.id)}/change`, { method: "POST", body: { start: v.start, end: v.end, days_later: later, ...(s.people.length ? { assignee_ids: [...form.querySelectorAll("[data-who]:checked")].map((y) => y.dataset.who) } : {}) } }); s.repeat = x.data.repeat; sh.close(); }
        catch (err) { busy(btn, false); showError(form, err); return; }
        await bookAll(ctx);
      },
    },
  });
}

export default {
  title: "Repeat this job",
  async load(params, ctx) {
    ensureStyles();
    const pick = ctx.keep.pick || "3m", times = ctx.keep.times || 4;
    const [, every, unit] = PRESETS.find(([k]) => k === pick);
    const r = await ctx.api(`/repeats/${enc(params.job)}?every=${every}&unit=${unit}&times=${times}`, { cache: false });
    return { id: params.job, pick, times, ...r.data };
  },
  render(s) {
    const head = html`<div class="rs-card rc-job"><b>${s.job.title || "This job"}</b><span>${[s.job.name, s.job.total_cents ? money(s.job.total_cents) + " each time" : null].filter(Boolean).join(" · ")}</span></div>`;
    if (s.job.plan) return html`<div class="stack">${head}${emptyCard({ icon: "auto", title: "This job is part of a plan", text: "The plan already books its visits, so there's nothing to repeat here." })}</div>`;
    if (s.repeat) {
      const left = s.repeat.days.filter((d) => !d.job_id || d.redo).length;
      return html`<div class="stack">${head}
        <p class="rc-say"><b>${everyLabel(s.repeat.every, s.repeat.unit)}</b>, ${timeWindow(s.repeat.start, s.repeat.end)}. ${left ? `${s.repeat.days.length - left} of ${s.repeat.days.length} booked.` : `All ${s.repeat.days.length} booked.`}</p>
        ${s.problem ? html`<div class="err">${s.problem}</div>` : ""}
        ${listCard(s.repeat.days.map((d) => listRow({ title: dateLong(d.date), sub: when(d.date, s.repeat), pill: d.job_id && d.redo ? { label: s.working ? "Moving" : "Not moved yet", tone: "amber" } : d.job_id ? { label: "Booked", tone: "green" } : { label: s.working ? "Booking" : "Not booked", tone: "grey" }, ...(d.job_id ? { href: "#/jobs/" + enc(d.job_id) } : {}) })), { label: "The days" })}
        ${left ? html`<button type="button" class="btn primary block" data-book ${attrs({ disabled: !!s.working })}>${s.working ? "Booking..." : `Finish the ${left === s.repeat.days.length ? "" : "other "}${plural(left, "visit")}`}</button>` : ""}
        ${s.working ? "" : html`<button type="button" class="btn block" data-change-open>Change the rest</button><button type="button" class="btn block danger" data-stop>Stop repeating</button>`}</div>`;
    }
    if (!s.first) return html`<div class="stack">${head}${emptyCard({ icon: "cal", title: "Book this job first", text: "The repeats copy its day, time and crew.", action: { label: "Open the job", href: "#/jobs/" + enc(s.id) } })}</div>`;
    return html`<div class="stack">${head}
      <div class="rc-bar"><label class="field"><span>How often</span><select data-pick>${PRESETS.map(([k, , , l]) => html`<option ${attrs({ value: k, selected: k === s.pick })}>${l}</option>`)}</select></label>
        <label class="field"><span>How many more</span><select data-times>${Array.from({ length: 12 }, (_, i) => i + 1).map((n) => html`<option ${attrs({ value: n, selected: n === s.times })}>${n}</option>`)}</select></label></div>
      ${sectionLabel("The days")}
      ${listCard((s.days || []).map((d) => listRow({ title: dateLong(d), sub: when(d, s.first) })), { label: "The days" })}
      <button type="button" class="btn primary block" data-start>Repeat and book ${plural(s.times, "visit")}</button>
      <p class="foot-note">Each one is its own job with its own invoice, same crew and price. A day you're closed moves to the next open one. No text goes out for these now; the usual reminder goes before each visit.</p></div>`;
  },
  events: {
    "change [data-pick]": (e, el, ctx) => { ctx.keep.pick = el.value; ctx.refresh(); },
    "change [data-times]": (e, el, ctx) => { ctx.keep.times = Number(el.value); ctx.refresh(); },
    "click [data-start]": async (e, el, ctx) => {
      const s = ctx.state, [, every, unit] = PRESETS.find(([k]) => k === s.pick);
      el.disabled = true;
      try { const r = await ctx.api(`/repeats/${enc(s.id)}`, { method: "POST", body: { every, unit, times: s.times } }); s.repeat = r.data.repeat; }
      catch (err) { el.disabled = false; toast(err.message || "That didn't save.", { bad: true }); return; }
      await bookAll(ctx);
    },
    "click [data-change-open]": (e, el, ctx) => changeSheet(ctx),
    "click [data-book]": (e, el, ctx) => bookAll(ctx),
    "click [data-stop]": async (e, el, ctx) => {
      if (!(await confirmSheet("Cancel the visits still to come? The ones already done stay.", { title: "Stop repeating", yes: "Stop", no: "Keep them", danger: true }))) return;
      try { const r = await ctx.api(`/repeats/${enc(ctx.state.id)}/stop`, { method: "POST", body: {} }); toast(r.data.cancelled ? `Stopped. ${plural(r.data.cancelled, "visit")} cancelled.` : "Stopped"); ctx.refresh(); }
      catch (err) { toast(err.message || "That didn't stop.", { bad: true }); }
    },
  },
};
