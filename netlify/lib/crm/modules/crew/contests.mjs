// Crew module: Contests. A race between two dates on one number, with
// prizes. Nothing is counted here: the standings are the Leaderboard's own
// numbers (service reports.leaderboard) over the contest's days, so the two
// can never disagree.
//
//   GET   /contests            crew:use      running, coming up and finished
//   POST  /contests            crew:manage   { client_id, name, metric, start_on, end_on, prizes[], note? }
//   GET   /contests/:id        crew:use      with the standings
//   PATCH /contests/:id        crew:manage   (If-Match)
//   DELETE /contests/:id       crew:manage
//   GET/PUT /teams             crew:use / crew:manage   { teams: [{ key?, name, color?, member_ids }] }
//
// A contest "by team" adds up its people's numbers (someone on no team races alone).
//
// Techs don't see money in the CRM: on a contest measured in dollars they
// get the places without the amounts.

import { defineType } from "../../core/registry.mjs";
import { randomBytes } from "node:crypto";
import { getRecord, createRecord, updateRecord, readIndex, softDelete, getSetting, putSetting } from "../../../crm-store.mjs";
import { deriveId } from "../../core/ids.mjs";
import { now, localDate } from "../../core/clock.mjs";
import { InputError } from "../../core/errors.mjs";
import { shape, str, bool, enumValue, arr, date as dateOf, id as idOf } from "../../core/validate.mjs";
import { has, call } from "../../core/services.mjs";
import { W, view, R, clientId, live, team } from "./common.mjs";

const GONE = "That contest isn't there.";
export const METRICS = Object.freeze(["sales", "revenue", "agreements", "autopay", "techs"]);
export const DOLLARS = Object.freeze(["revenue", "techs"]);

function validateContest(d, { op } = {}) {
  const out = shape(d, {
    name: (v, f) => str(v, { field: f, max: 80, required: true }),
    metric: (v, f) => enumValue(v, METRICS, { field: f, required: true, stored: op === "update" }),
    start_on: (v, f) => dateOf(v, { field: f, required: true }),
    end_on: (v, f) => dateOf(v, { field: f, required: true }),
    prizes: (v, f) => arr(v, (x, ff) => str(x, { field: ff, max: 80, required: true }), { field: f, max: 3 }),
    note: (v, f) => str(v, { field: f, max: 500 }) || undefined,
    by_team: (v, f) => bool(v, { field: f }) || undefined,
  });
  if (out.end_on < out.start_on) throw new InputError("The last day is before the first.", "end_on");
  return out;
}
export const contestType = defineType({
  type: "contest", prefix: "cx", v: 1, rotorFields: [], readPerm: "crew:manage", validate: validateContest,
  techFields: ["id", "name", "metric", "start_on", "end_on", "prizes", "note", "by_team", "v", "wv", "created_by", "updated_by", "shadow"],
  indexes: [{ name: "contests", shard: (r) => (r.deleted_at ? null : ""), row: (r) => ({ n: r.name, m: r.metric, s: r.start_on, e: r.end_on, p: (r.prizes || [])[0] || "" }) }],
  summary: (r) => ({ id: r.id, name: r.name }),
  example: () => ({ name: "Spring plan push", metric: "agreements", start_on: "2026-11-01", end_on: "2026-11-30", prizes: ["$100"] }),
});

// People's numbers added up by team (pure). A person counts for the first team that lists them.
export function byTeam(people, teams, me = null) {
  const out = teams.map((t) => ({ id: t.key, name: t.name, color: t.color || null, value: 0, mine: (t.member_ids || []).includes(me) }));
  const alone = [];
  for (const p of people || []) {
    if (!p.id) continue;
    const i = teams.findIndex((t) => (t.member_ids || []).includes(p.id));
    if (i >= 0) out[i].value += p.value || 0; else alone.push(p);
  }
  return [...out, ...alone];
}
export function validateTeams(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the teams.");
  const teams = arr(v.teams, (x, f) => shape(x, {
    key: (y, ff) => { const k = str(y, { field: ff, max: 20 }); return k && /^[a-z0-9]{4,20}$/.test(k) ? k : randomBytes(5).toString("hex"); },
    name: (y, ff) => str(y, { field: ff, max: 40, required: true }),
    color: (y, ff) => { const c = str(y, { field: ff, max: 7 }); return c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined; },
    member_ids: (y, ff) => arr(y, (z, g) => idOf(z, "user", { field: g, required: true }), { field: ff, max: 30 }),
  }, { field: f }), { field: "teams", max: 12 });
  const seen = new Set();
  for (const t of teams) for (const m of t.member_ids) { if (seen.has(m)) throw new InputError("Someone is on two teams.", "teams"); seen.add(m); }
  return { teams };
}
const loadTeams = async () => (await getSetting("sales_teams")).teams || [];
const getTeams = async () => { const [teams, people] = await Promise.all([loadTeams(), team()]); return { data: { teams, people: people.map(({ uid, name }) => ({ uid, name })) } }; };
const putTeams = async (ctx) => ({ data: { teams: (await putSetting("sales_teams", validateTeams(ctx.body || {}), { ...W(ctx), origin: "worker" })).data.teams } });

export const stateOf = (c, today) => (today < c.start_on ? "soon" : today > c.end_on ? "done" : "on");
// The places: people with a number, ties sharing one (1, 1, 3). Pure.
export function places(people, { money = true, me = null } = {}) {
  const list = (people || []).filter((p) => p.id && p.value > 0).sort((a, b) => b.value - a.value || String(a.name).localeCompare(String(b.name)));
  return list.map((p) => ({ place: 1 + list.filter((q) => q.value > p.value).length, name: p.name, color: p.color || null, me: p.id === me || p.mine === true, ...(money ? { value: p.value } : {}) }));
}

const list = async () => {
  const today = localDate(now());
  const { rows } = await readIndex("contests", "");
  const order = { on: 0, soon: 1, done: 2 };
  const data = rows.map((r) => ({ key: r.id, name: r.n, metric: r.m, start_on: r.s, end_on: r.e, prize: r.p, state: stateOf({ start_on: r.s, end_on: r.e }, today) }))
    .sort((a, b) => order[a.state] - order[b.state] || (a.state === "done" ? b.end_on.localeCompare(a.end_on) : a.end_on.localeCompare(b.end_on)));
  return { data, meta: { today } };
};
const FIELDS = ["name", "metric", "start_on", "end_on", "prizes", "note", "by_team"];
const input = (b) => Object.fromEntries(FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
const add = async (ctx) => {
  const id = deriveId("contest", `c:${clientId(ctx.body)}`, "crew.contests", 1);
  const had = await getRecord("contest", id);
  if (had) return { data: { contest: view(had.data) }, etag: had.etag };
  const r = await createRecord("contest", { id, ...input(ctx.body) }, W(ctx));
  return { status: 201, data: { contest: view(r.data) }, etag: r.etag };
};
const one = async (ctx) => {
  const g = await live("contest", ctx.params.id, GONE);
  const c = g.data;
  const today = localDate(now());
  const state = stateOf(c, today);
  const money = !DOLLARS.includes(c.metric) || !!ctx.can("reports:read");
  let standings = [];
  if (state !== "soon" && has("reports.leaderboard")) {
    const r = await call("reports.leaderboard", { metric: c.metric, from: c.start_on, to: today < c.end_on ? today : c.end_on });
    standings = places(c.by_team ? byTeam(r.people, await loadTeams(), ctx.user.id) : r.people, { money, me: ctx.user.id });
  }
  return { data: { contest: view(c), state, today, dollars: DOLLARS.includes(c.metric), standings }, etag: g.etag };
};
const edit = async (ctx) => {
  if (!ctx.ifMatch) throw new InputError("This change needs the version you edited (If-Match).", "if-match");
  const g = await live("contest", ctx.params.id, GONE);
  const r = await updateRecord("contest", g.data.id, (x) => ({ ...x, ...input(ctx.body || {}) }), { ...W(ctx), ifMatch: ctx.ifMatch });
  return { data: { contest: view(r.data) }, etag: r.etag };
};
const remove = async (ctx) => { const g = await live("contest", ctx.params.id, GONE); await softDelete("contest", g.data.id, W(ctx)); return { data: { deleted: true } }; };

export const contests = {
  types: [contestType],
  settings: { sales_teams: { defaults: { teams: [] }, validate: validateTeams, perm: "crew:manage" } },
  routes: [
    R("GET", "/contests", "crew:use", "none", list),
    R("POST", "/contests", "crew:manage", "none", add),
    R("GET", "/teams", "crew:use", "none", getTeams),
    R("PUT", "/teams", "crew:manage", "none", putTeams),
    R("GET", "/contests/:id", "crew:use", "required", one),
    R("PATCH", "/contests/:id", "crew:manage", "required", edit),
    R("DELETE", "/contests/:id", "crew:manage", "required", remove),
  ],
  exportTypes: ["contest"],
};
