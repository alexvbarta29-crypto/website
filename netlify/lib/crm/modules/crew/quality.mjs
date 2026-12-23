// Crew module: Job checks. The office looks over the photos of finished
// visits and says "good" or "needs another look" with what to fix.
//
//   GET   /job-checks          crew:manage   finished visits of the last 14 days: waiting first
//   POST  /job-checks/:visit   crew:manage   { verdict: "good" | "redo", note? }  (a redo needs a note)
//
// A redo goes to the people on the visit as a notification. The customer
// hears nothing, and pay doesn't change.

import { defineType } from "../../core/registry.mjs";
import { getRecord, getRecords, createRecord, updateRecord, readIndex } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, nowIso, localDate, addLocalDays } from "../../core/clock.mjs";
import { InputError, ExistsError, ConflictError } from "../../core/errors.mjs";
import { shape, str, enumValue, isoTime, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { notify } from "../../core/notify.mjs";
import { W, R, live, team } from "./common.mjs";

export const CHECK_DAYS = 14;
const MAX_SHOWN = 24;
export const checkId = (visit) => deriveId("job_check", `v:${visit}`, "crew.checks", 1);
export const jobCheckType = defineType({
  type: "job_check", prefix: "qc", v: 1, rotorFields: [], techFields: ["id"], readPerm: "crew:manage",
  validate: (d, { op } = {}) => shape(d, {
    visit_id: (v, f) => idOf(v, "visit", { field: f, required: true }),
    date: (v, f) => dateOf(v, { field: f, required: true }),
    verdict: (v, f) => enumValue(v, ["good", "redo"], { field: f, required: true, stored: op === "update" }),
    note: (v, f) => str(v, { field: f, max: 500 }) || undefined,
    at: (v, f) => isoTime(v, { field: f }),
    by: (v, f) => idOf(v, "user", { field: f }),
  }),
  indexes: [{ name: "job-checks", shard: (r) => (r.deleted_at ? null : r.date.slice(0, 7)), row: (r) => ({ vs: r.visit_id, v: r.verdict, n: r.note || "", at: r.at }) }],
  summary: (r) => ({ id: r.id, verdict: r.verdict }),
  example: () => ({ visit_id: "vs_0000000000000000000a", date: "2026-11-16", verdict: "good" }),
});

const list = async () => {
  const to = localDate(now()), from = addLocalDays(to, -CHECK_DAYS);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const [visits, checks, people] = await Promise.all([
    Promise.all(months.map((m) => readIndex("visits", m))), Promise.all(months.map((m) => readIndex("job-checks", m))), team()]);
  const done = new Map(checks.flatMap((x) => x.rows).map((c) => [c.vs, c]));
  const who = new Map(people.map((p) => [p.uid, p.first]));
  const rows = visits.flatMap((x) => x.rows).filter((v) => v.st === "completed" && v.d >= from && v.d <= to)
    .sort((a, b) => Number(done.has(a.id)) - Number(done.has(b.id)) || b.d.localeCompare(a.d) || String(b.s).localeCompare(String(a.s)));
  const shown = rows.slice(0, MAX_SHOWN);
  const recs = new Map((await getRecords("visit", shown.map((v) => v.id))).filter(Boolean).map((g) => [g.data.id, g.data]));
  return {
    data: shown.map((v) => {
      const c = done.get(v.id), photos = (recs.get(v.id) || {}).photos || [];
      return { visit: v.id, name: v.cn, town: v.town, title: v.t || v.svc.join(", "), date: v.d, crew: v.a.map((u) => who.get(u) || "Former teammate"),
        photos: photos.slice(0, 12).map((p) => p.file_id), photo_count: photos.length, verdict: c ? c.v : null, note: c ? c.n : "" };
    }),
    meta: { waiting: rows.filter((v) => !done.has(v.id)).length, more: rows.length - shown.length, from, to },
  };
};
const decide = async (ctx) => {
  const b = ctx.body || {};
  const { data: v } = await live("visit", ctx.params.visit, "That visit isn't there.");
  if (v.status !== "completed") throw new ConflictError("That visit isn't finished yet.");
  if (!["good", "redo"].includes(b.verdict)) throw new InputError("Say good, or needs another look.", "verdict");
  const note = String(b.note || "").trim().slice(0, 500);
  if (b.verdict === "redo" && !note) throw new InputError("Say what needs fixing.", "note");
  const id = checkId(v.id);
  const next = { visit_id: v.id, date: v.date, verdict: b.verdict, ...(note ? { note } : {}), at: nowIso(), by: ctx.user.id };
  const had = await getRecord("job_check", id);
  if (had && had.data.verdict === b.verdict && (had.data.note || "") === note) return { data: { verdict: b.verdict, note } };
  const put = () => updateRecord("job_check", id, (x) => { const n = { ...x, ...next }; if (!note) delete n.note; return n; }, W(ctx));
  if (had) await put();
  else { try { await createRecord("job_check", { id, ...next }, W(ctx)); } catch (e) { if (!(e instanceof ExistsError)) throw e; await put(); } }
  if (b.verdict === "redo") await notify((v.assignee_ids || []).filter((u) => u !== ctx.user.id), { kind: "visit_changed", title: "A finished job needs another look", body: note.slice(0, 280), link: `/visits/${v.id}` }, W(ctx));
  return { data: { verdict: b.verdict, note } };
};

export const quality = {
  types: [jobCheckType],
  routes: [
    R("GET", "/job-checks", "crew:manage", "none", list, { maxCalls: 45 }),
    R("POST", "/job-checks/:visit", "crew:manage", "required", decide, { maxCalls: 30 }),
  ],
  exportTypes: ["job_check"],
};
