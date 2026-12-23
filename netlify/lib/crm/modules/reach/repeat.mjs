// Reach module: a job that repeats. The office picks how often and how many
// times; the days are worked out once and kept, and each is then booked as
// its own job (its own invoice, its own visit) from the first one.
//
//   GET   /repeats                 schedule:read    the ones still going
//   GET   /repeats/:job            schedule:read    this job's repeat, or the days one would make (?every&unit&times)
//   POST  /repeats/:job            schedule:write   { every, unit, times }  keeps the plan; books nothing yet
//   POST  /repeats/:job/book       schedule:write   { n }  books day n (again is harmless); the screen walks through them
//   POST  /repeats/:job/change     schedule:write   { start, end, assignee_ids, days_later }  the visits still to come;
//                                                  then /book again for each marked one (a visit already started stays)
//   POST  /repeats/:job/stop       schedule:write   cancels the days still to come
//
// A day the office is closed moves to the next open one. No confirmation
// text goes out for days booked this way (a customer would get twelve at
// once); the usual reminder before each visit still does.

import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, readIndex, getSetting } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, nowIso, localDate, addLocalDays, DEFAULT_HOURS, DEFAULT_CALENDAR } from "../../core/clock.mjs";
import { InputError, ConflictError, NotFoundError, ExistsError } from "../../core/errors.mjs";
import { shape, str, bool, int, enumValue, arr, isoTime, date as dateOf, time as timeOf, id as idOf } from "../../core/validate.mjs";
import { createJobs, createVisit, changeVisit, cancelJobs } from "../work/office.mjs";
import { hoursOn } from "../work/office-schedule.mjs";
import { W, view, R, live, team } from "../crew/common.mjs";

export const UNITS = Object.freeze(["week", "month"]);
export const MAX_TIMES = 12;
const GONE = "That job isn't there.";
const COPY = ["contact_id", "property_id", "kind", "title", "service_types", "lines", "discounts", "billable", "office_notes", "crew_notes"];

// The days after `from` (pure). A month keeps the day of the month (the 31st becomes the last day of a short one).
export function repeatDays({ from, every, unit, times, open = () => true }) {
  const out = [];
  const [y, m, d] = from.split("-").map(Number);
  for (let i = 1; i <= times; i++) {
    let day;
    if (unit === "week") day = addLocalDays(from, 7 * every * i);
    else {
      const k = m - 1 + every * i, yy = y + Math.floor(k / 12), mm = (k % 12) + 1;
      const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
      day = `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
    }
    for (let g = 0; g < 14 && !open(day); g++) day = addLocalDays(day, 1);
    out.push(day);
  }
  return out;
}
const sid = (job) => deriveId("job_repeat", `job:${job}`, "reach.repeat", 1);
export const repeatType = defineType({
  type: "job_repeat", prefix: "jr", v: 1, rotorFields: [], techFields: ["id"], readPerm: "schedule:write",
  validate: (d, { op } = {}) => shape(d, {
    job_id: (v, f) => idOf(v, "job", { field: f, required: true }),
    contact_id: (v, f) => idOf(v, "contact", { field: f, required: true }),
    contact_name: (v, f) => str(v, { field: f, max: 160 }) || undefined,
    title: (v, f) => str(v, { field: f, max: 160 }) || undefined,
    every: (v, f) => int(v, { field: f, min: 1, max: 26, required: true }),
    unit: (v, f) => enumValue(v, UNITS, { field: f, required: true, stored: op === "update" }),
    start: (v, f) => timeOf(v, { field: f, required: true }),
    end: (v, f) => timeOf(v, { field: f, required: true }),
    assignee_ids: (v, f) => arr(v, (x, ff) => idOf(x, "user", { field: ff, required: true }), { field: f, max: 8 }),
    days: (v, f) => arr(v, (x, ff) => shape(x, { date: (y, g) => dateOf(y, { field: g, required: true }), job_id: (y, g) => idOf(y, "job", { field: g }), redo: (y, g) => bool(y, { field: g }) || undefined }, { field: ff }), { field: f, max: MAX_TIMES }),
    round: (v, f) => int(v, { field: f, min: 1 }) || 1,
    stopped_at: (v, f) => isoTime(v, { field: f }),
  }),
  indexes: [{ name: "job-repeats", shard: (r) => (r.deleted_at || r.stopped_at ? null : ""), row: (r) => ({ j: r.job_id, c: r.contact_name || "", t: r.title || "", e: r.every, u: r.unit, l: (r.days || []).length ? r.days[r.days.length - 1].date : null, n: (r.days || []).length, b: (r.days || []).filter((x) => x.job_id).length }) }],
  summary: (r) => ({ id: r.id, job_id: r.job_id }),
  example: () => ({ job_id: "jb_0000000000000000000a", contact_id: "ct_0000000000000000000a", every: 3, unit: "month", start: "09:00", end: "11:00", days: [{ date: "2027-02-17" }] }),
});
// The first job's visit: what the others copy (its day, time and people).
async function firstVisit(job) {
  for (const id of (job.visit_ids || []).slice(0, 5)) { const g = await getRecord("visit", id); if (g && g.data.status !== "cancelled") return g.data; }
  return null;
}
const asked = (b) => {
  const every = Number(b.every), times = Number(b.times), unit = b.unit;
  if (!(Number.isInteger(every) && every >= 1 && every <= 26)) throw new InputError("Pick 1 to 26.", "every");
  if (!UNITS.includes(unit)) throw new InputError("Pick weeks or months.", "unit");
  if (!(Number.isInteger(times) && times >= 1 && times <= MAX_TIMES)) throw new InputError(`Pick 1 to ${MAX_TIMES} times.`, "times");
  return { every, unit, times };
};
async function plan(job, a) {
  const v = await firstVisit(job);
  if (!v) return null;
  const [hours, calendar] = await Promise.all([getSetting("hours").catch(() => DEFAULT_HOURS), getSetting("calendar").catch(() => DEFAULT_CALENDAR)]);
  return { visit: v, days: repeatDays({ from: v.date, ...a, open: (d) => !!hoursOn(d, hours, calendar) }) };
}
const list = async () => ({ data: (await readIndex("job-repeats", "")).rows.map((r) => ({ job: r.j, name: r.c, title: r.t, every: r.e, unit: r.u, last: r.l, times: r.n, booked: r.b })).sort((x, y) => String(x.last || "").localeCompare(String(y.last || ""))) });
const one = async (ctx) => {
  const { data: job } = await live("job", ctx.params.job, GONE);
  const g = await getRecord("job_repeat", sid(job.id));
  const going = g && !g.data.stopped_at ? view(g.data) : null;
  let preview = null;
  if (!going && ctx.query.get("every")) { const p = await plan(job, asked({ every: ctx.query.get("every"), unit: ctx.query.get("unit"), times: ctx.query.get("times") })); preview = p ? p.days : null; }
  const v = going ? null : await firstVisit(job);
  const people = (await team()).map(({ uid, name }) => ({ uid, name }));
  return { data: { people, job: { key: job.id, title: job.title || "", name: job.contact_name || "", total_cents: (job.totals || {}).total_cents || 0, plan: !!job.plan_id }, first: v ? { date: v.date, start: v.start, end: v.end } : null, repeat: going, days: preview, today: localDate(now()) } };
};
const start = async (ctx) => {
  const { data: job } = await live("job", ctx.params.job, GONE);
  if (job.plan_id) throw new ConflictError("This job is part of a plan. The plan already books its visits.");
  if (job.status === "cancelled") throw new ConflictError("This job was cancelled.");
  const a = asked(ctx.body || {}), p = await plan(job, a);
  if (!p) throw new ConflictError("Book this job's own visit first. The others copy its day and time.");
  const id = sid(job.id), had = await getRecord("job_repeat", id);
  if (had && !had.data.stopped_at) throw new ConflictError("This job already repeats. Stop it first to change it.");
  const data = { job_id: job.id, contact_id: job.contact_id, contact_name: job.contact_name, title: job.title, every: a.every, unit: a.unit, start: p.visit.start, end: p.visit.end, assignee_ids: p.visit.assignee_ids || [], days: p.days.map((date) => ({ date })) };
  let r;
  if (had) r = await updateRecord("job_repeat", id, (x) => { const n = { ...x, ...data, round: (x.round || 1) + 1 }; delete n.stopped_at; return n; }, W(ctx));
  else { try { r = await createRecord("job_repeat", { id, ...data, round: 1 }, W(ctx)); } catch (e) { if (!(e instanceof ExistsError)) throw e; r = await getRecord("job_repeat", id); } }
  return { status: 201, data: { repeat: view(r.data) } };
};
const going = async (ctx) => { const { data: job } = await live("job", ctx.params.job, GONE); const g = await getRecord("job_repeat", sid(job.id)); if (!g || g.data.stopped_at) throw new NotFoundError("This job doesn't repeat."); return { job, rep: g.data }; };
const book = async (ctx) => {
  const { job, rep } = await going(ctx);
  const n = Number((ctx.body || {}).n);
  if (!(Number.isInteger(n) && n >= 1 && n <= rep.days.length)) throw new InputError("Which day?", "n");
  const day = rep.days[n - 1];
  const settle = (more) => updateRecord("job_repeat", rep.id, (x) => ({ ...x, days: x.days.map((d, i) => { if (i !== n - 1) return d; const { redo, ...y } = { ...d, ...more }; return y; }) }), W(ctx));
  if (day.job_id && !day.redo) return { data: { n, date: day.date, job_id: day.job_id } };
  if (day.job_id) {
    // moved with the rest: its visit takes the new day, time and people, quietly (one started or cancelled stays as it is)
    const j = await getRecord("job", day.job_id), v = j ? await firstVisit(j.data) : null;
    const moved = !!v && v.status === "scheduled";
    if (moved) await changeVisit(v.id, "reschedule", { patch: { date: day.date, start: rep.start, end: rep.end, assignee_ids: rep.assignee_ids || [] }, emit: false, ctx: W(ctx) });
    await settle({});
    return { data: { n, date: day.date, job_id: day.job_id, moved } };
  }
  const spec = {};
  for (const k of COPY) if (job[k] !== undefined && job[k] !== null) spec[k] = job[k];
  const op = `repeat--${job.id}--${rep.round || 1}--${n}`;
  const [made] = await createJobs([spec], op, "repeat", W(ctx));
  await createVisit({ job_id: made, date: day.date, start: rep.start, end: rep.end, assignee_ids: rep.assignee_ids || [], client_id: `${op}`.replace(/_/g, "-").slice(0, 64), notify: false }, W(ctx));
  await settle({ job_id: made });
  return { data: { n, date: day.date, job_id: made } };
};
const change = async (ctx) => {
  const { rep } = await going(ctx), b = ctx.body || {}, today = localDate(now());
  const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const start = b.start ?? rep.start, end = b.end ?? rep.end, later = Number(b.days_later ?? 0);
  if (!HM.test(start) || !HM.test(end) || end <= start) throw new InputError("The visit ends after it starts.", "end");
  if (!(Number.isInteger(later) && Math.abs(later) <= 27)) throw new InputError("Move them by 27 days at most.", "days_later");
  const who = b.assignee_ids === undefined ? rep.assignee_ids || [] : b.assignee_ids;
  const people = new Set((await team()).map((p) => p.uid));
  if (!Array.isArray(who) || who.length > 8 || who.some((u) => !people.has(u))) throw new InputError("Pick people on the team.", "assignee_ids");
  const [hours, calendar] = await Promise.all([getSetting("hours").catch(() => DEFAULT_HOURS), getSetting("calendar").catch(() => DEFAULT_CALENDAR)]);
  const open = (d) => !!hoursOn(d, hours, calendar);
  const move = (d) => { let x = addLocalDays(d, later); for (let g = 0; g < 14 && !open(x); g++) x = addLocalDays(x, 1); return x; };
  if (rep.days.some((d) => d.date > today && later && move(d.date) <= today)) throw new InputError("That would move a visit into the past.", "days_later");
  const r = await updateRecord("job_repeat", rep.id, (x) => ({ ...x, start, end, assignee_ids: who, days: x.days.map((d) => (d.date <= today ? d : { ...d, date: later ? move(d.date) : d.date, ...(d.job_id ? { redo: true } : {}) })) }), W(ctx));
  return { data: { repeat: view(r.data) } };
};
const stop = async (ctx) => {
  const { rep } = await going(ctx);
  const today = localDate(now());
  const next = rep.days.filter((d) => d.job_id && d.date > today).map((d) => d.job_id);
  const out = await cancelJobs(next, "The repeat was stopped", `stop--${rep.id}--${rep.round || 1}`, W(ctx));
  await updateRecord("job_repeat", rep.id, (x) => ({ ...x, stopped_at: nowIso() }), W(ctx));
  return { data: { cancelled: out.cancelled.length, kept: out.skipped.length } };
};
export const repeat = {
  types: [repeatType],
  routes: [
    R("GET", "/repeats", "schedule:read", "none", list),
    R("GET", "/repeats/:job", "schedule:write", "required", one),
    R("POST", "/repeats/:job", "schedule:write", "required", start, { maxCalls: 40 }),
    R("POST", "/repeats/:job/book", "schedule:write", "required", book, { maxCalls: 220 }),
    R("POST", "/repeats/:job/change", "schedule:write", "required", change),
    R("POST", "/repeats/:job/stop", "schedule:write", "required", stop, { maxCalls: 400 }),
  ],
  exportTypes: ["job_repeat"],
};
