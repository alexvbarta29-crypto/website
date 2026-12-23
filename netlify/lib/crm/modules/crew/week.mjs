// Crew module: My week. One week (Monday to Sunday) for one person, beside
// the week before it: visits and jobs finished, hours on the clock, sales,
// plan agreements, doors knocked, and the stars customers gave. A
// technician sees their own; the office sees everyone's.
//
//   GET /week?start=            crew:use      yours
//   GET /week/team?start=       crew:manage   everyone's, this week and the one before
//
// Dollars are for people who may read reports. Nothing is stored or sent:
// it is worked out from the lists that are already there.

import { readIndex } from "../../../crm-store.mjs";
import { now, localDate, addLocalDays, dowOfDate, isLocalDate } from "../../core/clock.mjs";
import { InputError } from "../../core/errors.mjs";
import { has, call } from "../../core/services.mjs";
import { R, team } from "./common.mjs";

export const monday = (d) => addLocalDays(d, -((dowOfDate(d) + 6) % 7));
const months = (from, to) => [...new Set([from.slice(0, 7), to.slice(0, 7)])];
const rowsOf = async (name, shards) => (await Promise.all(shards.map((s) => readIndex(name, s).catch(() => ({ rows: [] }))))).flatMap((r) => r.rows);
const EMPTY = { visits: 0, jobs: 0, minutes: 0, sales: 0, agreements: 0, doors: 0, stars: 0, ratings: 0, sold_cents: 0, done_cents: 0 };

// One week per person (pure): { uid: numbers }.
export function tally({ from, to, people = [], techs = [], sheets = [], pins = [], ratings = [] }) {
  const out = {};
  const me = (id) => (out[id] || (out[id] = { ...EMPTY }));
  const inside = (d) => !!d && d >= from && d <= to;
  for (const p of people) if (p.id) { const x = me(p.id); x.sales = p.sales || 0; x.sold_cents = p.sold_cents || 0; x.agreements = p.agreements || 0; }
  for (const p of techs) if (p.id) { const x = me(p.id); x.visits = p.visits || 0; x.jobs = p.jobs || 0; x.done_cents = p.done_cents || 0; }
  for (const s of sheets) if (s.uid && inside(s.d) && Number.isFinite(s.min)) me(s.uid).minutes += s.min;
  for (const p of pins) for (const [d, by] of p.k || []) if (by && inside(d)) me(by).doors += 1;
  for (const r of ratings) if (inside(r.at ? localDate(new Date(r.at)) : null)) for (const id of r.t || []) { const x = me(id); x.ratings += 1; x.stars += r.s || 0; }
  for (const x of Object.values(out)) { x.avg_stars = x.ratings ? Math.round((x.stars / x.ratings) * 10) / 10 : null; delete x.stars; }
  return out;
}
async function weeks(ctx) {
  const today = localDate(now()), asked = ctx.query.get("start");
  if (asked && !isLocalDate(asked)) throw new InputError("Pick a week.", "start");
  const from = monday(asked || today), to = addLocalDays(from, 6), before = addLocalDays(from, -7);
  if (from > today) throw new InputError("That week hasn't started.", "start");
  const span = months(before, to);
  const board = (metric, a, b) => (has("reports.leaderboard") ? call("reports.leaderboard", { metric, from: a, to: b }).then((r) => r.people || []) : []);
  const cap = to < today ? to : today, prevEnd = addLocalDays(from, -1);
  const [sheets, pins, ratings, s1, t1, s0, t0] = await Promise.all([rowsOf("timesheets", span), rowsOf("pins", [""]), rowsOf("ratings", [""]),
    board("sales", from, cap), board("techs", from, cap), board("sales", before, prevEnd), board("techs", before, prevEnd)]);
  const shared = { sheets, pins, ratings };
  return { from, to, today, last: from >= monday(today), now: tally({ from, to, people: s1, techs: t1, ...shared }), before: tally({ from: before, to: prevEnd, people: s0, techs: t0, ...shared }) };
}
const strip = (x, dollars) => { const y = { ...EMPTY, avg_stars: null, ...(x || {}) }; delete y.stars; if (!dollars) { delete y.sold_cents; delete y.done_cents; } return y; };
const mine = async (ctx) => {
  const w = await weeks(ctx), dollars = !!ctx.can("reports:read");
  return { data: { from: w.from, to: w.to, this_week: w.last, now: strip(w.now[ctx.user.id], dollars), before: strip(w.before[ctx.user.id], dollars) } };
};
const everyone = async (ctx) => {
  const [w, people] = await Promise.all([weeks(ctx), team()]);
  return { data: people.map((p) => ({ uid: p.uid, name: p.name, now: strip(w.now[p.uid], true), before: strip(w.before[p.uid], true) })), meta: { from: w.from, to: w.to, this_week: w.last } };
};
export const week = {
  types: [],
  routes: [R("GET", "/week", "crew:use", "none", mine, { maxCalls: 60 }), R("GET", "/week/team", "crew:manage", "none", everyone, { maxCalls: 60 })],
  exportTypes: [],
};
