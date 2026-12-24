// Core "system" module: Home, the first screen an owner or the office sees.
// The owner's Nov 12 choice: Rotor's phone Home with the best of Flyra's,
// as cards each person shows, hides and orders (Edit Home), saved on the
// server per person (ptr/home/{userId}). Pure parts in home-kpis.mjs.
//
//   GET /home                      the header, the person's cards in order and the data of the ones shown
//   GET /home/money?metric=revenue&range=1w|1m|3m|1y|ytd   the top's Revenue view over that range
//   GET /home/money?metric=revenue&range=custom&from=&to=  the same over any days (a year at most)
//   GET /home/money?metric=arr&range=next12|6m|1y|ytd|all  the top's ARR view by month: the next 12 months (Nov 16) or the past (Nov 15; 1w 1m 3m: per day, older clients)
//   GET /home/money?period=week|month&date=      Rotor's older Money card: Collected and Scheduled for the week or month of a day (older clients)
//   GET /home/money?metric=&period=&from=&to=   one metric (collected | scheduled | arr) over a period (older clients)
//   GET /home/agenda?view=&date=   the Agenda: day | week | month
//   PUT /home/layout { cards }     Edit Home
//
// The cards (each only for who may see it; a card that is off costs no read):
//   clock        Timesheet: today's hours and Clock in / out (time:own)
//   money        the top of Home (Nov 15, Flyra's): Revenue | ARR over
//                a range (GET /home has Revenue's 1M and ARR's next 12
//                months, the others read GET /home/money?metric=&range=).
//                Revenue (`revenue_view`, 1W 1M 3M 1Y YTD): Collected, its
//                average a day, its best day, a line per day. ARR
//                (`arr_view`, by month): ARR today, active plans, MRR (ARR /
//                12), and a bar a month that is the recurring revenue landing
//                in it (Nov 16 evening, the owner: "It's not that even"): the
//                plans' visits (their jobs) in it. The next 12 months (the
//                default): on the schedule, and projected by each plan's
//                cadence past its last visit; the plans renewing, ending and
//                starting. The past (6M 1Y YTD All): done and still
//                scheduled; the plans added and lost. Collected is the CRM's
//                payments after cutover or while the latest Rotor import is
//                3 days old or less (it brings Rotor's payments in), else
//                Rotor's snapshot; ARR the CRM's live plans: reports:read
//                or the office sign-in. (`collected` and `arr` stay for an
//                older phone's card.)
//   agenda       the day's (week's, month's) visits, and open tasks with no
//                due date (schedule:read; the tasks with tasks:read)
//   tasks        open tasks (tasks:read): an owner's whole team's, anyone else's own
//   goals        the owners' monthly revenue and jobs goals (settings "goals")
// On by default: the money, today, tasks and goals; the clock (Timesheet)
// only by choice (Dec 24, the owner: "since I'm an admin, can you remove the
// timesheet?"; before, on for an owner who goes out on visits). Edit Home
// shows, hides and orders them. The Leaderboard and Inbox cards left Home on Nov 16 (the
// owner: "I don't need to see the leaderboard ... I also don't need my
// inbox on the home page"); the Leaderboard is the Menu's, the Inbox the
// bar's. A saved layout naming them just drops them.
// What needs attention is the bell's and the tab's dot (GET /me/badges).
// A technician gets nothing here (their own Today is the tech app's).
// Every index is read once per request (crm-store's ixMemo): 16 storage
// calls cold for the default cards on Rotor's numbers (17 with a fresh
// import): the ARR bars add the jobs index's open shard and this year's and
// last year's.

import { withStoreScope, readIndex, readPointer, getRaw, settledWrite, K, getSetting } from "../../../crm-store.mjs";
import { officeSignedIn } from "../../core/auth.mjs";
import { now, localDate, isLocalDate } from "../../core/clock.mjs";
import { unreadCount } from "../../core/notify.mjs";
import { InputError, StaleError, ForbiddenError } from "../../core/errors.mjs";
import { safeErr } from "../../../referral-lib.mjs";
import { loadDashboard } from "../../../office-data.mjs";
import {
  periodOf, PERIODS, monthsOf, rotorCollected, crmCollected, scheduledDays, arrDays, arrOn, moneyCard, clockToday, agendaRange, AGENDA_VIEWS, AGENDA_MAX,
  latestImport, pairPeriod, PAIR_PERIODS, moneyPair, arrView, ARR_RANGES, arrMonthView, ARR_MONTH_RANGES, arrForwardView, revenueView, REVENUE_RANGES, previousStretch, previousOf, collectedOf, chosenLayout, LAYOUT_V,
  agendaOf, tasksOf, layoutOf, validateLayout, GOALS_DEFAULTS, validateGoals, jobsDoneIn,
} from "./home-kpis.mjs";

export const HOME_MAX_CALLS = 30;

// The owners' goals: a settings document (owners edit it from the Goals card).
export const homeSettings = {
  goals: { perm: "settings:owner", defaults: { ...GOALS_DEFAULTS }, validate: (v) => validateGoals(v) },
};

// ------------------------------------------------------------ the Rotor snapshot

// Opened once per warm instance (the box and the key decide; tests and the
// phone checks hand a synthetic box sealed for their throwaway key through
// globalThis.__crmOfficeSnapshot, never a real one).
let snapCache = null;
export function officeSnapshot(env = process.env) {
  const box = globalThis.__crmOfficeSnapshot || undefined;
  const key = String(env.OFFICE_DATA_KEY || "");
  if (snapCache && snapCache.box === box && snapCache.key === key) return snapCache.got;
  const got = loadDashboard(env, box);
  snapCache = { box, key, got };
  return got;
}
export function clearSnapshotCache() { snapCache = null; }

// ------------------------------------------------------------ who may have which card

const isTech = (ctx) => !ctx.user || ctx.user.role === "tech";
// the office sign-in opens the money too (it is the office dashboard's), never for a technician
const seesMoney = (ctx) => !isTech(ctx) && (ctx.can("reports:read") || officeSignedIn(ctx.req));
export function availableCards(ctx) {
  if (isTech(ctx)) return [];
  const money = seesMoney(ctx);
  const out = [];
  if (ctx.can("time:own")) out.push("clock");
  if (money) out.push("money");
  if (ctx.can("schedule:read")) out.push("agenda");
  if (ctx.can("tasks:read")) out.push("tasks");
  if (money) out.push("goals");
  return out;
}

// ------------------------------------------------------------ reads (each index once per request)

const ix = (name, shard) => readIndex(name, shard).then((r) => r.rows);
const visitsIn = async (from, to) => (await Promise.all(monthsOf(from, to).map((m) => ix("visits", m)))).flat();
// the jobs a range's visits may belong to: the open ones, and those closed in its years
async function jobsFor(from, to) {
  const years = [...new Set([from.slice(0, 4), to.slice(0, 4)])];
  const shards = await Promise.all([ix("jobs", "open"), ...years.map((y) => ix("jobs", y))]);
  return new Map(shards.flat().map((r) => [r.id, r]));
}

// The plans' jobs the ARR view's bars need (the recurring revenue each
// month: the plans' visits): the open ones and those closed in the years
// given (the jobs index's shards), only the jobs of a plan. Nothing is read
// without a plan.
async function planJobsFor(plans, fromYear, toYear) {
  if (!plans.length) return [];
  const years = [];
  for (let y = Number(fromYear); y <= Number(toYear) && years.length < 12; y++) years.push(String(y));
  const shards = await Promise.all([ix("jobs", "open"), ...years.map((y) => ix("jobs", y))]);
  return shards.flat().filter((r) => r && r.pl);
}
// ARR by month, the next 12 months: today's plans, their open jobs and those
// closed this year or last (a plan's last visit, its cadence's anchor)
async function arrAhead(today) {
  const plans = await ix("plans", "");
  const y = Number(today.slice(0, 4));
  return arrForwardView(plans, await planJobsFor(plans, y - 1, y), today);
}
// ARR by month over a past range: the jobs closed in its years
async function arrPast(range, today) {
  const plans = await ix("plans", "");
  const first = arrMonthView(plans, [], range, today);
  if (first.total === null) return first;
  return arrMonthView(plans, await planJobsFor(plans, first.from.slice(0, 4), today.slice(0, 4)), range, today);
}

async function money(ctx, { metric = "collected", p, today, mode, goals = null }) {
  if (metric === "scheduled") {
    const [visits, jobs] = await Promise.all([visitsIn(p.from, p.to), jobsFor(p.from, p.to)]);
    return { ...moneyCard({ metric, p, series: scheduledDays(visits, jobs, p), source: "crm" }), updated_at: now().toISOString() };
  }
  if (metric === "arr") {
    const plans = await ix("plans", "");
    return { ...moneyCard({ metric, p, series: arrDays(plans, p, today), source: "crm" }), updated_at: now().toISOString() };
  }
  if (mode && mode.system_of_record === "crm") {
    const end = today < p.to ? today : p.to;
    const rows = end < p.from ? [] : (await Promise.all(monthsOf(p.from, end).map((m) => ix("payments", m)))).flat();
    return { ...moneyCard({ metric, p, series: crmCollected(rows, p, today), source: "crm", goals }), updated_at: now().toISOString() };
  }
  const snap = officeSnapshot();
  // why Rotor's numbers are missing (the office's one setup step), never the key itself
  if (!snap.ok) return { ...moneyCard({ metric, p, series: null, source: "rotor" }), missing: snap.reason || "missing" };
  const series = rotorCollected(snap.data, p, today);
  return moneyCard({ metric, p, series, source: "rotor", asOf: snap.data.as_of, goals });
}

// Collected for Rotor's card: the CRM's payments per day after cutover, or
// while the latest finished Rotor import is fresh (through that import's
// day: later days are null, never $0); else Rotor's snapshot.
// → { collected, source, asOf, missing }
async function collectedFor({ p, today, mode }) {
  const crm = !!(mode && mode.system_of_record === "crm");
  const imp = crm ? null : latestImport(await ix("import-runs", ""), today);
  if (crm || (imp && imp.fresh)) {
    const through = crm || imp.date > today ? today : imp.date;
    const end = through < p.to ? through : p.to;
    const rows = end < p.from ? [] : (await Promise.all(monthsOf(p.from, end).map((m) => ix("payments", m)))).flat();
    return { collected: crmCollected(rows, p, through), source: crm ? "crm" : "import", asOf: crm ? null : imp.date, missing: null };
  }
  const snap = officeSnapshot();
  // why Rotor's numbers are missing (the office's one setup step), never the key itself
  if (!snap.ok) return { collected: null, source: "rotor", asOf: null, missing: snap.reason || "missing" };
  return { collected: rotorCollected(snap.data, p, today), source: "rotor", asOf: snap.data.as_of, missing: null };
}

async function moneyBoth(ctx, { p, today, mode, col = null }) {
  const [c, visits, jobs, plans] = await Promise.all([col || collectedFor({ p, today, mode }), visitsIn(p.from, p.to), jobsFor(p.from, p.to), ix("plans", "")]);
  const arr = plans.length ? arrOn(plans, today) : null;
  return { ...moneyPair({ p, collected: c.collected, scheduled: scheduledDays(visits, jobs, p), source: c.source, asOf: c.asOf, arr, missing: c.missing }), updated_at: now().toISOString() };
}

// The top's Revenue view over a range (Collected wherever collectedFor finds it).
// (a custom range, Dec 24, Flyra's arrow at the end of the period row: any days, a year at most)
async function revenue({ range, today, mode, col = null, from = null, to = null }) {
  const p = range === "custom" ? periodOf("custom", today, { from, to }) : periodOf(REVENUE_RANGES[range], today);
  const c = await (col || collectedFor({ p, today, mode }));
  const v = revenueView({ p, range, collected: c.collected, source: c.source, asOf: c.asOf, missing: c.missing });
  // (Rotor's snapshot has only whole months and weeks, so it has nothing fair to compare with)
  let prev = null;
  if (v.total !== null && (c.source === "crm" || c.source === "import") && c.collected.through >= p.from) {
    const b = previousStretch(p, c.collected.through);
    const rows = (await Promise.all(monthsOf(b.from, b.to).map((m) => ix("payments", m)))).flat();
    prev = previousOf(v.total, collectedOf(rows, b.from, b.to));
    if (b.days) prev.days = b.days;
  }
  return { ...v, prev, updated_at: now().toISOString() };
}

async function agenda(ctx, view, date) {
  const range = agendaRange(view, date);
  const [visits, users] = await Promise.all([visitsIn(range.from, range.to), ix("users", "")]);
  return { view, date, ...range, ...agendaOf(visits, users, range, AGENDA_MAX[view]) };
}

const allTasks = (ctx) => ctx.user.role === "owner";
const tasks = async (ctx) => tasksOf(await ix("tasks/open", ""), ctx.user, { all: allTasks(ctx) });

async function goalsCard(ctx, { today, mode, goals, collected }) {
  const month = today.slice(0, 7);
  let jobs = null;
  if (goals.jobs_month) {
    if (mode && mode.system_of_record === "crm") jobs = jobsDoneIn(await ix("jobs", today.slice(0, 4)), month);
    else {
      const snap = officeSnapshot();
      const row = snap.ok ? ((snap.data.revenue || {}).monthly || []).find((m) => m && m.key === month) : null;
      jobs = row && Number.isFinite(Number(row.jobs)) ? Number(row.jobs) : null;
    }
  }
  return {
    month,
    revenue: goals.revenue_month_cents ? { target: goals.revenue_month_cents, value: collected } : null,
    jobs: goals.jobs_month ? { target: goals.jobs_month, value: jobs } : null,
    can_edit: ctx.can("settings:owner"),
  };
}

// ------------------------------------------------------------ GET /home

async function home(ctx) {
  return withStoreScope({ ixMemo: new Map() }, async () => {
    const t = now();
    const today = localDate(t);
    const empty = { date: today, now: t.toISOString(), user: null, mode: null, notifications: null, layout: [], cards: {} };
    if (isTech(ctx)) return { data: empty };
    const available = availableCards(ctx);
    const modeP = ctx.sysMode().catch(() => null);
    const [mode, saved, notifications] = await Promise.all([
      modeP,
      readPointer("home", ctx.user.id).catch(() => null),
      unreadCount(ctx.user.id).catch((e) => { console.error(`crm:home: the bell's count was left out (${safeErr(e)})`); return null; }),
    ]);
    const layout = layoutOf(chosenLayout(saved), available);
    const on = new Set(layout.filter((c) => c.on).map((c) => c.key));
    const goals = on.has("goals") ? await getSetting("goals").catch(() => ({ ...GOALS_DEFAULTS })) : null;
    const month = periodOf("month", today);
    const cards = {};
    const jobs = [];
    if (on.has("clock")) jobs.push(ix("timesheets", today.slice(0, 7)).then((rows) => { cards.clock = clockToday(rows, ctx.user.id, today, t.getTime()); }));
    // this month's Collected, once for the card and the goals
    const colP = on.has("money") || on.has("goals") ? collectedFor({ p: month, today, mode }) : null;
    if (on.has("money")) {
      jobs.push(Promise.all([revenue({ range: "1m", today, mode, col: colP }), colP, arrAhead(today)]).then(([rv, c, arr]) => {
        // ARR by month over the next 12 months (the owner's Nov 16 ask, "the ARR for next year per month"):
        // each month's bar the recurring revenue that lands in it (Nov 16 evening, "It's not that even")
        // (an older phone's card reads the month's collected and the ARR beside the views)
        cards.money = {
          ...moneyPair({ p: pairPeriod("month", today), collected: c.collected, scheduled: null, source: c.source, asOf: c.asOf, arr: arr.total, missing: c.missing }),
          revenue_view: rv, arr_view: arr, updated_at: rv.updated_at,
        };
      }));
    }
    const taskList = (on.has("agenda") || on.has("tasks")) && ctx.can("tasks:read") ? tasks(ctx) : null;
    if (on.has("agenda")) jobs.push(Promise.all([agenda(ctx, "day", today), taskList]).then(([a, tl]) => { cards.agenda = { ...a, tasks: tl ? tl.filter((x) => !x.due) : null }; }));
    if (on.has("tasks")) jobs.push(taskList.then((tl) => { cards.tasks = { items: tl, can_add: ctx.can("sales:work") }; }));
    if (on.has("goals")) jobs.push(colP.then((c) => goalsCard(ctx, { today, mode, goals, collected: c.collected ? c.collected.total : null })).then((g) => { cards.goals = g; }));
    await Promise.all(jobs);
    return {
      data: {
        ...empty,
        user: { first_name: ctx.user.first_name || String(ctx.user.name || "").split(" ")[0] || "", name: ctx.user.name || "", color: ctx.user.color || null },
        mode: mode ? { paused: !!mode.paused, paused_at: mode.paused_at || null, paused_reason: mode.paused_reason || null } : null,
        notifications, layout, cards,
      },
    };
  });
}

// ------------------------------------------------------------ the cards' own reads

async function moneyRoute(ctx) {
  if (!seesMoney(ctx)) throw new ForbiddenError("Money isn't open to this login.");
  const q = ctx.query;
  // Rotor's card: the week or month of a day
  if (!q.get("metric")) {
    const kind = q.get("period") || "month";
    if (!PAIR_PERIODS.includes(kind)) throw new InputError("Week or month?", "period");
    return withStoreScope({ ixMemo: new Map() }, async () => {
      const today = localDate(now());
      const date = q.get("date") || today;
      if (!isLocalDate(date) || Math.abs(Date.parse(date) - Date.parse(today)) > 5 * 366 * 86400000) throw new InputError("Which day?", "date");
      const mode = await ctx.sysMode().catch(() => null);
      return { data: await moneyBoth(ctx, { p: pairPeriod(kind, date), today, mode }) };
    });
  }
  const metric = q.get("metric");
  if (!["collected", "scheduled", "arr", "revenue"].includes(metric)) throw new InputError("Collected, scheduled or ARR?", "metric");
  // the top's Revenue view: 1W 1M 3M 1Y YTD
  if (metric === "revenue") {
    const range = q.get("range") || "1m";
    if (range !== "custom" && !REVENUE_RANGES[range]) throw new InputError("Pick 1W, 1M, 3M, 1Y or YTD.", "range");
    return withStoreScope({ ixMemo: new Map() }, async () => {
      const today = localDate(now());
      if (range === "custom" && isLocalDate(q.get("from")) && q.get("from") > today) throw new InputError("Pick days up to today.", "from");
      const mode = await ctx.sysMode().catch(() => null);
      return { data: await revenue({ range, today, mode, from: q.get("from"), to: q.get("to") }) };
    });
  }
  // the top's ARR view: the next 12 months (Nov 16, the default), by month over 6M 1Y YTD All (Nov 15);
  // 1W 1M 3M per day (an older phone's)
  if (metric === "arr" && q.get("range")) {
    const r = q.get("range");
    if (!Object.hasOwn(ARR_MONTH_RANGES, r) && !Object.hasOwn(ARR_RANGES, r)) throw new InputError("Pick the next year, 6M, 1Y, YTD or All.", "range");
    return withStoreScope({ ixMemo: new Map() }, async () => {
      const today = localDate(now());
      const v = r === "next12" ? await arrAhead(today) : Object.hasOwn(ARR_MONTH_RANGES, r) ? await arrPast(r, today) : { ...arrView(await ix("plans", ""), periodOf(ARR_RANGES[r], today), today), range: r };
      return { data: { ...v, updated_at: now().toISOString() } };
    });
  }
  const period = q.get("period") || "month";
  if (!PERIODS.includes(period)) throw new InputError("Pick a period.", "period");
  return withStoreScope({ ixMemo: new Map() }, async () => {
    const today = localDate(now());
    const p = periodOf(period, today, { from: q.get("from"), to: q.get("to") });
    const [mode, goals] = await Promise.all([ctx.sysMode().catch(() => null), metric === "collected" && period === "month" ? getSetting("goals").catch(() => null) : null]);
    return { data: await money(ctx, { metric, p, today, mode, goals }) };
  });
}

async function agendaRoute(ctx) {
  const view = ctx.query.get("view") || "day";
  if (!AGENDA_VIEWS.includes(view)) throw new InputError("Daily, weekly or monthly?", "view");
  const date = ctx.query.get("date") || localDate(now());
  if (!isLocalDate(date)) throw new InputError("Which day?", "date");
  return withStoreScope({ ixMemo: new Map() }, async () => ({ data: await agenda(ctx, view, date) }));
}

// Edit Home: the person's cards in their order, on or off (CAS on their pointer).
async function saveLayout(ctx) {
  if (isTech(ctx)) throw new InputError("Home is the office's.", "cards");
  const { cards } = validateLayout(ctx.body);
  const available = new Set(availableCards(ctx));
  const keep = cards.filter((c) => available.has(c.key));
  const key = K.ptr("home", ctx.user.id);
  for (let i = 0; i < 4; i++) {
    const cur = await getRaw(key);
    const w = await settledWrite(key, { cards: keep, v: LAYOUT_V, at: now().toISOString() }, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    if (w.ok) return { data: { layout: layoutOf({ cards: keep }, [...available]) } };
  }
  throw new StaleError(null, null, "Home kept changing. Try again.");
}

const route = (method, path, handler, more = {}) => ({ method, path, auth: "session", perm: "account:own", subject: "none", mode: "inline", maxCalls: HOME_MAX_CALLS, handler, ...more });
export const homeRoutes = [
  route("GET", "/home", home),
  route("GET", "/home/money", moneyRoute, { maxCalls: 40 }),
  route("GET", "/home/agenda", agendaRoute, { perm: "schedule:read" }),
  route("PUT", "/home/layout", saveLayout),
];
