// Home (the owner's Nov 12 choice: Rotor's phone Home with the best of
// Flyra's, as cards each person shows, hides and orders): GET /home, the
// cards' own reads and Edit Home, and the pure parts (home-kpis.mjs). Who
// gets which card, where the money comes from (the Money card is Rotor's:
// Week | Month, Collected and Scheduled side by side per day; Collected is
// the CRM's payments after cutover or while the latest Rotor import is 3
// days old or less, else Rotor's snapshot; Scheduled and ARR from the
// CRM's visits and plans; Nov 15, Flyra's top: Revenue | ARR over 1W 1M 3M
// 1Y YTD, Collected with its average a day and its best day), the clock,
// the agenda, goals, ARR ahead by month (Nov 16: the next 12 months, the
// default), the Leaderboard and Inbox cards gone from Home (Nov 16), and
// the request budget (a card that is off costs no read).
// Synthetic data only (tests/e2e/seed.mjs, tests/helpers/office-snapshot.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { crmTest } from "../../helpers/crm-http.mjs";
import { pin } from "../../helpers/crm-clock.mjs";
import { sealedSnapshot, syntheticSnapshot } from "../../helpers/office-snapshot.mjs";

const store = await import("../../../netlify/lib/crm-store.mjs");
const K = await import("../../../netlify/lib/crm/modules/system/home-kpis.mjs");
const H = await import("../../../netlify/lib/crm/modules/system/home.mjs");
const { navFor } = await import("../../../netlify/lib/crm/modules/system/me.mjs");

const sum = (xs) => xs.reduce((a, x) => a + (x || 0), 0);
const TODAY = "2026-11-17";

// ------------------------------------------------------------ pure: periods and money

test("the periods: This week, This month, Last 3 months, This year, a custom range", () => {
  assert.deepEqual(K.periodOf("week", TODAY), { period: "week", from: "2026-11-16", to: "2026-11-22", label: "Nov 16 – 22" });
  assert.deepEqual(K.periodOf("month", TODAY), { period: "month", from: "2026-11-01", to: "2026-11-30", label: "November" });
  assert.deepEqual(K.periodOf("3m", TODAY), { period: "3m", from: "2026-09-01", to: "2026-11-30", label: "September – November" });
  assert.deepEqual(K.periodOf("3m", "2026-01-10"), { period: "3m", from: "2025-11-01", to: "2026-01-31", label: "November – January" });
  assert.deepEqual(K.periodOf("year", TODAY), { period: "year", from: "2026-01-01", to: "2026-12-31", label: "2026" });
  assert.deepEqual(K.periodOf("custom", TODAY, { from: "2026-10-28", to: "2026-11-03" }), { period: "custom", from: "2026-10-28", to: "2026-11-03", label: "Oct 28 – Nov 3" });
  assert.throws(() => K.periodOf("custom", TODAY, { from: "2026-11-03", to: "2026-10-28" }), /comes after/);
  assert.throws(() => K.periodOf("custom", TODAY, { from: "2025-01-01", to: "2026-11-03" }), /year at most/);
  assert.throws(() => K.periodOf("custom", TODAY, { from: "nope", to: "2026-11-03" }), /first and the last day/);
  assert.equal(K.periodOf("anything else", TODAY).period, "month");
});

test("Rotor's collected: the snapshot's month totals and its weeks; a period it doesn't hold is null", () => {
  const snap = syntheticSnapshot("2026-11-16");
  const cents = (d) => Math.round(d * 100);
  const month = K.rotorCollected(snap, K.periodOf("month", TODAY), TODAY);
  assert.equal(month.total, cents(snap.revenue.this_month));
  assert.equal(month.grain, "week");
  assert.deepEqual(month.points.map((p) => p.key), ["2026-11-02", "2026-11-09", "2026-11-16"], "Rotor's weeks that start in the month");
  assert.equal(month.through, "2026-11-16");
  const card = K.moneyCard({ metric: "collected", p: K.periodOf("month", TODAY), series: month, source: "rotor", asOf: snap.as_of });
  assert.equal(card.avg, Math.round(card.total / 16), "per day, through the snapshot's day");
  assert.deepEqual([card.peak.key, card.peak.label], ["2026-11-02", "week of Nov 2"]);
  // three months: the months' totals, its weeks for the chart
  const m3 = K.rotorCollected(snap, K.periodOf("3m", TODAY), TODAY);
  const monthly = Object.fromEntries(snap.revenue.monthly.map((m) => [m.key, cents(m.cur)]));
  assert.equal(m3.total, monthly["2026-09"] + monthly["2026-10"] + cents(snap.revenue.this_month));
  assert.ok(m3.points.every((p) => p.key >= "2026-09-01") && m3.points.length >= 10);
  // the year: its months, the ones ahead null
  const y = K.rotorCollected(snap, K.periodOf("year", TODAY), TODAY);
  assert.equal(y.grain, "month");
  assert.equal(y.points.length, 12);
  assert.equal(y.points[11].value, null, "December is ahead");
  assert.equal(y.total, sum(y.points.map((p) => p.value)));
  // this week: Rotor's week, no chart
  const w = K.rotorCollected(snap, K.periodOf("week", TODAY), TODAY);
  assert.equal(w.total, cents(snap.revenue.weekly.find((x) => x.key === "2026-11-16").value));
  assert.deepEqual(w.points, []);
  // what the snapshot doesn't hold: a custom range, or a month after its day
  assert.equal(K.rotorCollected(snap, K.periodOf("custom", TODAY, { from: "2026-11-01", to: "2026-11-10" }), TODAY).total, null);
  assert.equal(K.rotorCollected(syntheticSnapshot("2026-10-28"), K.periodOf("month", TODAY), TODAY).total, null, "November isn't in an October snapshot");
  assert.equal(K.rotorCollected({ as_of: "not a date" }, K.periodOf("month", TODAY), TODAY), null);
});

test("the CRM's collected (after cutover): succeeded payments less refunds, tips in, dry-run never; days ahead null", () => {
  const pay = (on, a, extra = {}) => ({ k: "payment", st: "succeeded", on, a, tip: 0, sim: 0, ...extra });
  const rows = [pay("2026-11-01", 20000), pay("2026-11-03", 30000, { tip: 4500 }), pay("2026-11-03", 1000, { k: "refund" }), pay("2026-11-10", 99900, { sim: 1 }), pay("2026-11-12", 50000, { st: "failed" }), pay("2026-11-18", 70000)];
  const p = K.periodOf("month", TODAY);
  const s = K.crmCollected(rows, p, TODAY);
  assert.equal(s.total, 20000 + 34500 - 1000);
  assert.equal(s.points.length, 30);
  assert.equal(s.points.find((x) => x.key === "2026-11-03").value, 33500);
  assert.equal(s.points.find((x) => x.key === "2026-11-18").value, null, "a day still ahead");
  const card = K.moneyCard({ metric: "collected", p, series: s, source: "crm", goals: { revenue_month_cents: 100000 } });
  assert.equal(card.avg, Math.round(53500 / 17));
  assert.deepEqual([card.peak.value, card.peak.label], [33500, "Nov 3"]);
  assert.deepEqual(card.goal, { target: 100000, value: 53500, pct: 54 }, "the month's revenue goal under the big number");
  assert.equal(K.moneyCard({ metric: "collected", p: K.periodOf("week", TODAY), series: s, source: "crm", goals: { revenue_month_cents: 100000 } }).goal, null, "the goal is a month's");
  assert.equal(K.collectedOf([{ k: "refund", st: "succeeded", on: "2026-11-02", a: 100, tip: 0 }], "2026-11-01", "2026-11-30"), -100);
});

test("scheduled: the value of the visits booked, a job's total once on its first visit, dead and unbilled ones out", () => {
  const jobs = new Map([["jb_a", { tot: 30000 }], ["jb_b", { tot: 50000 }], ["jb_c", { tot: 9000, bill: false }]]);
  const v = (d, j, extra = {}) => ({ d, j, st: "scheduled", ord: 1, ...extra });
  const visits = [v("2026-11-17", "jb_a"), v("2026-11-17", "jb_b"), v("2026-11-18", "jb_b", { ord: 2 }), v("2026-11-19", "jb_a", { st: "cancelled" }), v("2026-11-20", "jb_c"), v("2026-11-21", "jb_x"), v("2026-12-01", "jb_a")];
  const s = K.scheduledDays(visits, jobs, K.periodOf("week", TODAY));
  assert.equal(s.total, 80000);
  assert.deepEqual(s.points.map((p) => p.value), [0, 80000, 0, 0, 0, 0, 0]);
  const card = K.moneyCard({ metric: "scheduled", p: K.periodOf("week", TODAY), series: s, source: "crm" });
  assert.deepEqual([card.avg, card.peak.label], [Math.round(80000 / 7), "Nov 17"]);
});

test("ARR from a row made before Nov 14 (no year's value yet): its term value scaled to a year; the change over the period; no plans at all is null", () => {
  // a first-term quarterly plan (12 months: its sale value is a year), a renewed quarterly term (3 months × 4),
  // one cancelled from Nov 10, one waiting for a signature
  const plans = [
    { st: "active", ck: "quarterly", sv: 100000, at: "2026-03-02T15:00:00Z", te: "2027-03-01" },
    { st: "active", ck: "quarterly", sv: 25000, at: "2024-03-02T15:00:00Z", te: "2027-01-01" },
    { st: "ended", ck: "biannual", sv: 40000, at: "2026-02-01T15:00:00Z", te: "2027-02-01", eff: "2026-11-10" },
    { st: "pending", ck: "monthly", sv: 300000, at: "2026-11-05T15:00:00Z", te: "2027-11-05" },
    { st: "active", ck: "quarterly", sv: 100000, at: "2026-11-12T15:00:00Z", te: "2027-11-12" },
  ];
  assert.equal(K.planArr(plans[0]), 100000);
  assert.equal(K.planArr(plans[1]), 100000, "a 3-month renewal term × 4");
  const s = K.arrDays(plans, K.periodOf("month", TODAY), TODAY);
  assert.equal(s.total, 300000, "two old plans and the new one");
  assert.equal(s.points.find((p) => p.key === "2026-11-09").value, 240000, "the cancelled plan still counts before Nov 10");
  assert.equal(s.points.find((p) => p.key === "2026-11-18").value, null);
  const card = K.moneyCard({ metric: "arr", p: K.periodOf("month", TODAY), series: s, source: "crm" });
  assert.equal(card.change, 300000 - 240000, "Nov 1 had the cancelled one; the new plan came on Nov 12");
  assert.equal(card.avg, null);
  assert.equal(K.arrDays([], K.periodOf("month", TODAY), TODAY), null);
});

test("ARR is a year of each recurring plan's visit prices (the owner's Nov 14 check against Rotor)", () => {
  const at = "2026-03-02T15:00:00Z";
  const plans = [
    // live recurring plans count a year of their prices (ay), whatever their term's sale value says
    { k: "recurring", ck: "biannual", st: "active", sv: 103500, ay: 69000, ar: 1, tm: 12, at, te: "2027-03-01" },
    { k: "recurring", ck: "quarterly", st: "active", sv: 19500, ay: 78000, ar: 1, tm: 12, at: "2024-03-02T15:00:00Z", te: "2027-02-01" },
    // paused still counts; cancelling counts until its cancellation takes effect
    { k: "recurring", ck: "biannual", st: "paused", ay: 50000, ar: 1, tm: 12, at, te: "2027-03-01" },
    { k: "recurring", ck: "biannual", st: "cancelling", ay: 40000, ar: 1, tm: 12, at, te: "2027-03-01", eff: "2026-11-20" },
    // a renewing lights plan sold for 3 seasons counts one season a year
    { k: "lights_annual", ck: "lights_annual", st: "active", sv: 324000, ay: 108000, ar: 1, tm: 36, at, te: "2029-10-31" },
    // never: a lights install sold for one season without renewing, a one-time series, a plan whose term ended without renewing
    { k: "lights_annual", ck: "lights_annual", st: "active", sv: 59500, ay: 59500, ar: 0, tm: 12, at, te: "2027-10-31" },
    { k: "one_time_series", ck: "custom", st: "active", ay: 30000, ar: 0, tm: 12, at, te: "2027-03-01" },
    { k: "recurring", ck: "biannual", st: "active", ay: 60000, ar: 0, tm: 12, at, te: "2026-11-10" },
    // nor a plan waiting for its signature, nor one that expired
    { k: "recurring", ck: "monthly", st: "pending", ay: 300000, ar: 1, tm: 12, at, te: "2027-03-01" },
    { k: "recurring", ck: "biannual", st: "expired", ay: 45000, ar: 1, tm: 12, at, te: "2026-03-01" },
  ];
  const counted = 69000 + 78000 + 50000 + 40000 + 108000;
  assert.equal(K.arrOn(plans, TODAY), counted);
  assert.equal(K.arrOn(plans, "2026-11-09"), counted + 60000, "the plan that didn't renew counted until its term ended");
  assert.equal(K.arrOn(plans, "2026-11-20"), counted - 40000, "the cancellation took effect");
  assert.equal(K.planArr(plans[0]), 69000);
  assert.equal(K.planArr({ ...plans[0], ay: 0 }), 0, "a plan with no prices is $0, not its stale sale value");
  assert.equal(K.recursOn(plans[5], TODAY), false);
  assert.equal(K.recursOn({ ...plans[5], tm: 36, te: "2029-10-31" }, TODAY), true, "a 3-season lights contract recurs through its term");
  assert.equal(K.recursOn(plans[6], TODAY), false);
  assert.equal(K.recursOn({ k: "recurring", st: "active", sv: 1000 }, TODAY), true, "a row from before Nov 14 (no ar) still counts");
  const s = K.arrDays(plans, K.periodOf("month", TODAY), TODAY);
  assert.equal(s.total, counted);
});

test("the money card's ARR view (the owner's Nov 14 ask, Flyra's ARR): ARR, its change in $ and %, active plans, MRR and a line per day over 1M 3M 1Y YTD", () => {
  const plans = [
    { k: "recurring", ck: "biannual", st: "active", ay: 60000, ar: 1, tm: 12, at: "2026-03-02T15:00:00Z", te: "2027-03-01" },
    { k: "recurring", ck: "quarterly", st: "active", ay: 80000, ar: 1, tm: 12, at: "2026-10-15T15:00:00Z", te: "2027-10-14" },
    { k: "recurring", ck: "quarterly", st: "active", ay: 40000, ar: 1, tm: 12, at: "2026-11-05T15:00:00Z", te: "2027-11-04" },
    { k: "recurring", ck: "biannual", st: "cancelled", ay: 20000, ar: 1, tm: 12, at: "2026-01-05T15:00:00Z", te: "2027-01-04", eff: "2026-11-10" },
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 59500, ar: 0, tm: 12, at: "2026-11-02T15:00:00Z", te: "2027-10-31" },
  ];
  const m = K.arrView(plans, K.periodOf(K.ARR_RANGES["1m"], TODAY), TODAY);
  assert.deepEqual([m.period, m.from, m.to, m.through, m.label], ["month", "2026-11-01", "2026-11-30", TODAY, "November"]);
  assert.equal(m.total, 60000 + 80000 + 40000, "the one-season lights install and the cancelled plan are not ARR");
  assert.equal(m.change, 40000 - 20000, "Nov 5's plan in, Nov 10's cancellation out");
  assert.equal(m.pct, Math.round((20000 / 160000) * 1000) / 10);
  assert.deepEqual([m.plans, m.mrr], [3, 15000]);
  assert.equal(m.points.length, 30);
  assert.equal(m.points.find((x) => x.key === TODAY).value, m.total);
  assert.equal(m.points.find((x) => x.key === "2026-11-18").value, null, "days ahead have no point");
  const y = K.arrView(plans, K.periodOf(K.ARR_RANGES["1y"], TODAY), TODAY);
  assert.deepEqual([y.from, y.to, y.label, y.change], ["2025-12-01", "2026-11-30", "Dec 2025 – Nov 2026", 180000], "12 months: every plan came in");
  assert.equal(y.pct, null, "no ARR before: no %");
  const ytd = K.arrView(plans, K.periodOf(K.ARR_RANGES.ytd, TODAY), TODAY);
  assert.deepEqual([ytd.from, ytd.to], ["2026-01-01", "2026-12-31"]);
  assert.deepEqual(K.periodOf(K.ARR_RANGES["3m"], TODAY).from, "2026-09-01");
  assert.deepEqual([K.periodOf(K.ARR_RANGES["1w"], TODAY).from, K.periodOf(K.ARR_RANGES["1w"], TODAY).to], ["2026-11-16", "2026-11-22"], "1W: this week, Monday first");
  const none = K.arrView([], K.periodOf("month", TODAY), TODAY);
  assert.deepEqual([none.total, none.change, none.plans, none.mrr, none.points], [null, null, 0, null, []]);
});

test("ARR by month (the owner's Nov 15 ask): ARR at each month's end, the plans added and lost in it, over 6M 1Y YTD All", () => {
  const rec = (ay, at, more = {}) => ({ k: "recurring", ck: "quarterly", st: "active", ay, ar: 1, tm: 12, at, te: "2027-12-31", ...more });
  const plans = [
    rec(60000, "2025-08-10T16:00:00Z"),
    // started in March, cancelled mid-year (from Jun 20)
    rec(40000, "2026-03-15T16:00:00Z", { st: "cancelled", eff: "2026-06-20" }),
    // 11:30 PM on Mar 31 (daylight time, already UTC's Apr 1): March's
    rec(15000, "2026-04-01T04:30:00Z"),
    // made and cancelled in May: added and lost the same month
    rec(25000, "2026-05-04T16:00:00Z", { st: "cancelled", eff: "2026-05-20" }),
    // didn't renew: counts until its term ends on Aug 14
    rec(12000, "2026-07-08T16:00:00Z", { ar: 0, te: "2026-08-14" }),
    // 3-season lights contracts count one season a year (renewing or not)
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 108000, ar: 1, tm: 36, at: "2026-09-03T16:00:00Z", te: "2029-10-31" },
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 50000, ar: 0, tm: 36, at: "2026-09-20T16:00:00Z", te: "2029-10-31" },
    // the night daylight time ends: 11:30 PM Oct 31 (UTC's Nov 1) is October's; 12:30 AM Nov 1 is November's
    rec(20000, "2026-11-01T04:30:00Z"),
    rec(10000, "2026-11-01T05:30:00Z"),
    // cancelled from Nov 10 (lost this month); cancelling from Nov 25 (still counts today: not lost yet)
    rec(30000, "2026-10-05T16:00:00Z", { st: "cancelled", eff: "2026-11-10" }),
    rec(18000, "2026-10-06T16:00:00Z", { st: "cancelling", eff: "2026-11-25" }),
    // never ARR: a one-time series, a one-season lights install, a plan waiting for its signature
    { k: "one_time_series", ck: "custom", st: "active", ay: 30000, ar: 0, tm: 12, at: "2026-02-02T16:00:00Z", te: "2027-03-01" },
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 59500, ar: 0, tm: 12, at: "2026-10-02T16:00:00Z", te: "2027-10-31" },
    rec(300000, "2026-06-02T16:00:00Z", { st: "pending" }),
  ];
  const pts = K.arrMonths(plans, "2025-12", "2026-11", TODAY);
  assert.deepEqual(pts.map((x) => x.label), ["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]);
  assert.deepEqual(pts.map((x) => x.value), [60000, 60000, 60000, 115000, 115000, 115000, 75000, 87000, 75000, 233000, 301000, 281000]);
  assert.deepEqual(pts.map((x) => x.mrr), [5000, 5000, 5000, 9583, 9583, 9583, 6250, 7250, 6250, 19417, 25083, 23417], "each month's MRR: its ARR / 12, rounded");
  assert.deepEqual(pts.map((x) => [x.added, x.lost]), [[0, 0], [0, 0], [0, 0], [2, 0], [0, 0], [1, 1], [0, 1], [1, 0], [0, 1], [2, 0], [3, 0], [1, 1]]);
  assert.deepEqual([pts[5].added_cents, pts[5].lost_cents], [25000, 25000], "May's plan made and cancelled");
  // each month's end is a local day; the current month ends today
  assert.deepEqual([pts[0].from, pts[0].to, pts[3].to, pts[11].from, pts[11].to], ["2025-12-01", "2025-12-31", "2026-03-31", "2026-11-01", TODAY]);
  for (const [i, x] of pts.entries()) {
    assert.equal(x.value, K.arrOn(plans, x.to), `${x.key}: the same filters as ARR on a day`);
    assert.equal(x.plans, K.arrAt(plans, x.to).plans);
    if (i) assert.equal(x.value - pts[i - 1].value, x.added_cents - x.lost_cents, `${x.key}: added less lost is the month's change`);
  }
  // a month still ahead has no point
  const ahead = K.arrMonths(plans, "2026-11", "2026-12", TODAY);
  assert.deepEqual(ahead.map((x) => [x.key, x.value, x.mrr, x.added]), [["2026-11", 281000, 23417, 1], ["2026-12", null, null, null]]);

  // the view: ARR today, its change since the period began and this month, by range
  const y = K.arrMonthView(plans, [], "1y", TODAY);
  assert.deepEqual([y.range, y.period, y.grain, y.from, y.to, y.label, y.through], ["1y", "months", "month", "2025-12-01", TODAY, "Dec 2025 – Nov 2026", TODAY]);
  assert.deepEqual([y.total, y.change, y.pct, y.month_change, y.plans, y.mrr], [281000, 221000, 368.3, -20000, 7, Math.round(281000 / 12)]);
  assert.deepEqual(y.points.map((x) => [x.key, x.arr, x.added, x.lost, x.added_cents, x.lost_cents]), pts.map((x) => [x.key, x.value, x.added, x.lost, x.added_cents, x.lost_cents]), "each month's ARR at its end rides along");
  assert.ok(y.points.every((x) => x.value === 0 && x.visits === 0) && y.sum === 0, "no jobs: no plan visits, no recurring revenue landed");
  const six = K.arrMonthView(plans, [], "6m", TODAY);
  assert.deepEqual([six.from, six.label, six.points.length, six.change, six.pct], ["2026-06-01", "Jun – Nov 2026", 6, 281000 - 115000, 144.3]);
  const ytd = K.arrMonthView(plans, [], "ytd", TODAY);
  assert.deepEqual([ytd.from, ytd.label, ytd.points.length, ytd.change], ["2026-01-01", "Jan – Nov 2026", 11, 281000 - 60000]);
  const all = K.arrMonthView(plans, [], "all", TODAY);
  assert.deepEqual([all.from, all.label, all.points.length, all.points[0].added, all.change, all.pct], ["2025-08-01", "Aug 2025 – Nov 2026", 16, 1, 281000, null], "since the first plan's month: no ARR before it, no %");
  // January: YTD is one month; All without a plan before this month is this month
  assert.deepEqual(K.arrMonthView(plans, [], "ytd", "2026-01-09").points.map((x) => [x.key, x.arr]), [["2026-01", 60000]]);
  assert.deepEqual(K.arrMonthView([rec(5000, "2026-11-03T16:00:00Z")], [], "all", TODAY).points.map((x) => [x.key, x.arr, x.added]), [["2026-11", 5000, 1]]);
  // All reaches back 10 years at most
  assert.equal(K.arrMonthView([rec(5000, "2009-04-03T16:00:00Z")], [], "all", TODAY).points.length, K.MAX_ARR_MONTHS);
  // no plan at all: "-"
  const none = K.arrMonthView([], [], "1y", TODAY);
  assert.deepEqual([none.total, none.change, none.month_change, none.plans, none.mrr, none.points, none.label], [null, null, null, 0, null, [], "Dec 2025 – Nov 2026"]);
  // only plans that never count: $0 every month, nobody added
  const zero = K.arrMonthView(plans.slice(-3), [], "6m", TODAY);
  assert.ok(zero.total === 0 && zero.points.every((x) => x.value === 0 && x.added === 0 && x.lost === 0));
  assert.equal(K.planWindow(plans[11]), null);
  assert.deepEqual(K.planWindow(plans[4]), { start: "2026-07-08", stop: "2026-08-15" });
});

test("ARR ahead by month (the owner's Nov 16 ask, \"the ARR for next year per month\"): renewals at their regular year, terms that end, scheduled cancellations, later starts", () => {
  const rec = (ay, at, more = {}) => ({ k: "recurring", ck: "quarterly", st: "active", ay, ar: 1, tm: 12, at, te: "2027-12-31", ...more });
  const plans = [
    // A: renews Mar 2 (its term ends Mar 1) at a year of its regular visits (no first-visit discount any more)
    rec(60000, "2026-03-02T16:00:00Z", { ay: 60000, ry: 64500, te: "2027-03-01" }),
    // B: doesn't renew: counts through May 9, gone at May's end (a plan ending mid-year)
    rec(40000, "2026-05-10T16:00:00Z", { ar: 0, te: "2027-05-09" }),
    // C: a 3-season lights contract that renews: one season a year all through
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 108000, ry: 120000, ar: 1, tm: 36, at: "2025-11-01T16:00:00Z", te: "2028-10-31" },
    // D: a 3-season lights contract that doesn't renew: its last season ends Oct 19 2027
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 50000, ar: 0, tm: 36, at: "2024-10-20T16:00:00Z", te: "2027-10-19" },
    // E: sold this month, signed, its first term starts Apr 1 2027: counted from April ahead (today's ARR has it from the sale)
    rec(30000, "2026-11-05T16:00:00Z", { so: "2027-04-01", te: "2028-03-31" }),
    // F: cancelling from Jan 15; G: from Dec 1 (the first day: November's end still has it)
    rec(20000, "2026-06-01T16:00:00Z", { st: "cancelling", eff: "2027-01-15", te: "2027-05-31" }),
    rec(10000, "2026-06-02T16:00:00Z", { st: "cancelling", eff: "2026-12-01", te: "2027-06-01" }),
    // L: made at 11:30 PM today (UTC's tomorrow): today's; L2: 12:30 AM tomorrow: not yet a plan of today's
    rec(7000, "2026-11-18T05:30:00Z", { te: "2027-11-16" }),
    rec(99000, "2026-11-18T06:30:00Z", { te: "2027-11-16" }),
    // M: in a renewal term already, renews again Feb 15; a row without ry renews at ay
    rec(16000, "2025-02-15T16:00:00Z", { te: "2027-02-14", aa: 1 }),
    // O: cancelled already, effective Feb 1 ahead: counts until then
    rec(5000, "2026-04-04T16:00:00Z", { st: "cancelled", eff: "2027-02-01", te: "2027-04-03" }),
    // P: would renew Apr 1 but its cancellation takes effect Mar 1: it ends, it doesn't renew
    rec(4000, "2026-04-01T16:00:00Z", { st: "cancelling", eff: "2027-03-01", te: "2027-03-31", ry: 9000 }),
    // S: a renewing plan whose term ended before today (the index not rebuilt yet): stays at ay, no renewal ahead
    rec(9000, "2025-10-02T16:00:00Z", { te: "2026-10-01" }),
    // never: cancelled before today, a plan waiting for its signature (a 2027 start too), a one-season lights install,
    // a one-time series, a draft, a plan that didn't renew and whose term ended
    rec(30000, "2026-10-05T16:00:00Z", { st: "cancelled", eff: "2026-11-10" }),
    rec(300000, "2026-11-02T16:00:00Z", { st: "pending", so: "2027-03-01" }),
    { k: "lights_annual", ck: "lights_annual", st: "active", ay: 59500, ar: 0, tm: 12, at: "2026-10-02T16:00:00Z", te: "2027-10-31" },
    { k: "one_time_series", ck: "custom", st: "active", ay: 30000, ar: 0, tm: 12, at: "2026-02-02T16:00:00Z", te: "2027-03-01" },
    rec(70000, "2026-11-03T16:00:00Z", { st: "draft" }),
    rec(11000, "2025-09-01T16:00:00Z", { ar: 0, te: "2026-08-31" }),
  ];
  const pts = K.arrForward(plans, "2026-11", 12, TODAY);
  assert.deepEqual(pts.map((x) => x.key), ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10"]);
  assert.deepEqual(pts.map((x) => x.label), ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"]);
  // each month's end, a local day: the current month's too (a projection, not today)
  assert.deepEqual([pts[0].from, pts[0].to, pts[3].to, pts[4].to, pts[11].to], ["2026-11-01", "2026-11-30", "2027-02-28", "2027-03-31", "2027-10-31"]);
  // Nov: A B C D F G L M O P S = 329,000; Dec: G gone; Jan: F gone; Feb: O gone; Mar: P gone, A renews (+4,500);
  // Apr: E starts; May: B's term ended; Oct: D's last season ended
  assert.deepEqual(pts.map((x) => x.value), [329000, 319000, 299000, 294000, 294500, 324500, 284500, 284500, 284500, 284500, 284500, 234500]);
  assert.deepEqual(pts.map((x) => x.mrr), pts.map((x) => Math.round(x.value / 12)), "each month's MRR: its ARR / 12");
  assert.deepEqual(pts.map((x) => x.plans), [11, 10, 9, 8, 7, 8, 7, 7, 7, 7, 7, 6]);
  assert.deepEqual(pts.map((x) => [x.renewing, x.ending, x.starting]), [[0, 0, 0], [0, 1, 0], [0, 1, 0], [1, 1, 0], [1, 1, 0], [0, 0, 1], [0, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 1, 0]]);
  assert.deepEqual([pts[4].renewing_cents, pts[4].ending_cents, pts[3].renewing_cents, pts[5].starting_cents, pts[6].ending_cents, pts[11].ending_cents], [4500, 4000, 0, 30000, 40000, 50000], "Mar: A's renewal adds 4,500, P's 4,000 ends; Feb: M renews at the same; Apr: E starts; May: B; Oct: D");
  for (const [i, x] of pts.entries()) if (i) assert.equal(x.value - pts[i - 1].value, x.renewing_cents + x.starting_cents - x.ending_cents, `${x.key}: renewals, starts and ends are the month's change`);

  // the view: today's ARR (the big number: E counted from its sale), where it ends up in 12 months and the change
  const v = K.arrForwardView(plans, [], TODAY);
  assert.deepEqual([v.range, v.ahead, v.period, v.grain, v.from, v.to, v.label, v.through], ["next12", true, "months", "month", TODAY, "2027-10-31", "Nov 2026 – Oct 2027", TODAY]);
  assert.equal(v.total, K.arrOn(plans, TODAY), "today's ARR, as every ARR view has it");
  assert.deepEqual([v.total, v.plans, v.mrr], [329000 + 30000, 12, Math.round(359000 / 12)]);
  assert.equal(pts[0].value + 30000, v.total, "this month's end less the plan that starts in April");
  assert.deepEqual([v.end, v.change, v.pct], [234500, 234500 - 359000, -34.7]);
  assert.deepEqual(v.points.map((x) => [x.key, x.arr, x.renewing, x.ending, x.starting]), pts.map((x) => [x.key, x.value, x.renewing, x.ending, x.starting]), "each month's ARR at its end rides along");
  // a year from January (DST and a leap year's Feb 29 ahead): the months still end on local days
  assert.deepEqual(K.arrForward([], "2027-01", 15, "2027-01-09").map((x) => x.to).filter((d) => /-0[23]-/.test(d)), ["2027-02-28", "2027-03-31", "2028-02-29", "2028-03-31"]);
  // no plan at all: "-"
  const none = K.arrForwardView([], [], TODAY);
  assert.deepEqual([none.total, none.end, none.change, none.pct, none.plans, none.mrr, none.points, none.label], [null, null, null, null, 0, null, [], "Nov 2026 – Oct 2027"]);
  // only plans that never count: $0 every month
  const zero = K.arrForwardView(plans.slice(-6), [], TODAY);
  assert.ok(zero.total === 0 && zero.end === 0 && zero.pct === null && zero.points.every((x) => x.value === 0 && !x.renewing && !x.ending && !x.starting));
  // one plan, by hand
  assert.equal(K.planAhead(plans[14], TODAY), null, "pending: never");
  assert.deepEqual(K.planAhead(plans[0], TODAY), { start: "2026-03-02", stop: null, renew: "2027-03-02", before: 60000, after: 64500 });
  assert.deepEqual(K.planAhead(plans[11], TODAY), { start: "2026-04-01", stop: "2027-03-01", renew: null, before: 4000, after: 4000 });
  assert.deepEqual(K.planAhead(plans[4], TODAY), { start: "2027-04-01", stop: null, renew: "2028-04-01", before: 30000, after: 30000 });
  assert.equal(K.ARR_MONTH_RANGES.next12, "The next 12 months");
});

test("the ARR bars are the recurring revenue that lands in each month (the owner's Nov 16 check, \"It's not that even\"): plan visits scheduled, projected by cadence, done", () => {
  const plan = (id, ay, more = {}) => ({ id, k: "recurring", ck: "biannual", vy: 2, st: "active", ay, ar: 1, tm: 12, at: "2025-03-02T16:00:00Z", te: "2027-12-31", ...more });
  const job = (pl, tot, more = {}) => ({ id: `jb_${pl}_${more.fv || more.tm || more.done}`, pl, st: "completed", tot, bill: true, ...more });
  // A and B: semi-annual plans whose visits are in April and October
  const A = plan("pl_a", 60000), B = plan("pl_b", 50000);
  // C: quarterly, no job at all yet (made in August: its visits every 3 months from then)
  const C = plan("pl_c", 80000, { ck: "quarterly", vy: 4, at: "2026-08-03T16:00:00Z" });
  // D: a 3-season lights contract: November's install (done), January's takedown (not billed)
  const D = { id: "pl_d", k: "lights_annual", ck: "lights_annual", vy: 1, st: "active", ay: 108000, ar: 1, tm: 36, at: "2025-09-03T16:00:00Z", te: "2028-10-31" };
  // E: quarterly, cancelling from Feb 1: December's visit still counts, March's never comes, nothing projected after
  const E = plan("pl_e", 40000, { ck: "quarterly", vy: 4, st: "cancelling", eff: "2027-02-01" });
  // H: cancelled from Nov 10, its Nov 5 visit was done (that money came in)
  const H = plan("pl_h", 18000, { st: "cancelled", eff: "2026-11-10" });
  // never: a plan waiting for its signature, a hidden one-time series
  const F = plan("pl_f", 70000, { st: "pending" });
  const G = { ...plan("pl_g", 30000), k: "one_time_series", ar: 0 };
  const jobs = [
    job("pl_a", 30000, { fv: "2026-04-14" }), job("pl_a", 30000, { fv: "2026-10-06" }),
    job("pl_a", 30000, { st: "unscheduled", tm: "2027-04" }), job("pl_a", 30000, { st: "unscheduled", tm: "2027-10" }),
    job("pl_a", 30000, { st: "cancelled", tm: "2027-01" }),
    job("pl_b", 25000, { fv: "2026-04-20" }), job("pl_b", 25000, { fv: "2026-10-12" }),
    job("pl_d", 108000, { fv: "2026-11-03" }), job("pl_d", 0, { st: "scheduled", fv: "2027-01-10", bill: false }),
    job("pl_e", 10000, { st: "unscheduled", tm: "2026-12" }), job("pl_e", 10000, { st: "unscheduled", tm: "2027-03" }),
    job("pl_h", 9000, { fv: "2026-11-05" }),
    job("pl_f", 70000, { st: "scheduled", fv: "2026-12-02" }), job("pl_g", 30000, { st: "scheduled", fv: "2026-12-03" }),
    // a job of no plan is not recurring revenue
    { id: "jb_x", pl: null, st: "scheduled", tot: 99000, bill: true, fv: "2026-12-04" },
  ];
  const plans = [A, B, C, D, E, H, F, G];
  const pts = K.revenueAhead(plans, jobs, "2026-11", 12, TODAY);
  assert.deepEqual(pts.map((x) => x.label), ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"]);
  // Nov: D's install and H's visit done, C projected; Dec: E's; Apr and Oct: A's on the schedule, B's projected
  // from its last visit (Oct 12) every 6 months; C every 3 months from August
  assert.deepEqual(pts.map((x) => x.value), [137000, 10000, 0, 20000, 0, 55000, 20000, 0, 0, 20000, 0, 55000]);
  assert.deepEqual(pts.map((x) => x.scheduled), [117000, 10000, 0, 0, 0, 30000, 0, 0, 0, 0, 0, 30000]);
  assert.deepEqual(pts.map((x) => x.projected), [20000, 0, 0, 20000, 0, 25000, 20000, 0, 0, 20000, 0, 25000]);
  assert.deepEqual(pts.map((x) => [x.visits, x.projected_visits, x.plans]).filter((_, i) => [0, 5].includes(i)), [[3, 1, 3], [2, 1, 2]]);
  assert.ok(pts.every((x) => x.value === x.scheduled + x.projected));
  // uneven: the semi-annual plans alone are money in April and October only
  const semi = K.revenueAhead([A, B], jobs, "2026-11", 12, TODAY);
  assert.deepEqual(semi.filter((x) => x.value).map((x) => [x.label, x.value]), [["Apr", 55000], ["Oct", 55000]]);
  // the sanity rule: a regular year's months add up to the plans' year values, today's ARR
  const regular = [A, B, C, D];
  const sum = K.revenueAhead(regular, jobs, "2026-11", 12, TODAY).reduce((a, x) => a + x.value, 0);
  assert.equal(sum, 60000 + 50000 + 80000 + 108000);
  assert.equal(sum, K.arrOn(regular, TODAY));
  // ARR at each month's end rides along (the plans renewing, ending, starting)
  assert.deepEqual(pts.map((x) => x.arr), K.arrForward(plans, "2026-11", 12, TODAY).map((x) => x.value));
  // a plan renewing at a higher year (ry): the visits projected after it renews are at the renewed price;
  // a tri-annual plan (3 visits a year): every 4 months; a plan whose term doesn't renew stops with it
  const R = plan("pl_r", 40000, { ry: 48000, te: "2027-06-30" });
  const T = plan("pl_t", 36000, { ck: "custom", vy: 3 });
  const N = plan("pl_n", 40000, { ar: 0, te: "2027-03-31" });
  const more = [job("pl_r", 20000, { fv: "2026-07-08" }), job("pl_t", 12000, { fv: "2026-09-15" }), job("pl_n", 20000, { fv: "2026-09-01" })];
  const rp = K.revenueAhead([R, T, N], more, "2026-11", 12, TODAY);
  assert.deepEqual(rp.filter((x) => x.value).map((x) => [x.label, x.value]), [["Jan", 32000], ["Mar", 20000], ["May", 12000], ["Jul", 24000], ["Sep", 12000]], "R: Jan 20,000 + T: Jan 12,000; N: Mar; R after it renews: Jul 24,000");
  // a row from before Nov 16 (no vy): its catalog's visits a year
  assert.deepEqual([K.cadenceOf({ ck: "biannual" }), K.cadenceOf({ ck: "quarterly" }), K.cadenceOf({ ck: "monthly" }), K.cadenceOf({ k: "lights_annual", ck: "lights_annual" }), K.cadenceOf({ ck: "custom", vy: 3 }), K.cadenceOf({ vy: 52 })], [6, 3, 1, 12, 4, 1]);
  // a job lands on its first visit's local day, else the day it was completed (local), else its target month
  assert.equal(K.jobDay({ st: "completed", done: "2026-07-01T03:00:00Z" }), "2026-06-30");
  assert.equal(K.jobDay({ st: "unscheduled", tm: "2027-04" }), "2027-04-01");
  assert.equal(K.jobDay({ st: "unscheduled" }), null);

  // the past: what landed in each month, done and still scheduled (the current month's rest)
  const J = plan("pl_j", 60000, { ck: "quarterly", vy: 4 });
  const past = [...jobs, job("pl_a", 5000, { done: "2026-07-01T03:00:00Z" }), job("pl_j", 15000, { st: "scheduled", fv: "2026-11-24" }), job("pl_f", 70000, { fv: "2026-10-20" })];
  const mp = K.revenueMonths([A, B, D, H, J, F], past, "2026-06", "2026-11", TODAY);
  assert.deepEqual(mp.map((x) => [x.label, x.value, x.done, x.scheduled, x.visits, x.plans]), [
    ["Jun", 5000, 5000, 0, 1, 1], ["Jul", 0, 0, 0, 0, 0], ["Aug", 0, 0, 0, 0, 0], ["Sep", 0, 0, 0, 0, 0], ["Oct", 55000, 55000, 0, 2, 2], ["Nov", 132000, 117000, 15000, 3, 3],
  ], "A's job done 10 PM Jun 30 is June's; the pending plan's October visit never counts");
  assert.deepEqual(mp.map((x) => x.arr), K.arrMonths([A, B, D, H, J, F], "2026-06", "2026-11", TODAY).map((x) => x.value));
  assert.deepEqual(K.revenueMonths([A], jobs, "2026-11", "2026-12", TODAY).map((x) => [x.key, x.value, x.visits]), [["2026-11", 0, 0], ["2026-12", null, null]], "a month still ahead has no point");
  const v = K.arrMonthView([A, B, D, H, J, F], past, "6m", TODAY);
  assert.deepEqual([v.sum, v.done, v.scheduled, v.total], [192000, 177000, 15000, K.arrOn([A, B, D, H, J, F], TODAY)]);
  const f = K.arrForwardView(plans, jobs, TODAY);
  assert.deepEqual([f.sum, f.scheduled, f.projected, f.total, f.mrr, f.end], [317000, 187000, 130000, K.arrOn(plans, TODAY), Math.round(K.arrOn(plans, TODAY) / 12), pts[11].arr]);
});

test("the top's Revenue view (Nov 15, Flyra's): Collected over 1W 1M 3M 1Y YTD, its average a day and its best day; nothing counted yet is '-'", () => {
  const rows = [
    { st: "succeeded", k: "payment", a: 19500, on: "2026-11-13" },
    { st: "succeeded", k: "payment", a: 6000, tip: 500, on: "2026-11-02" },
    { st: "succeeded", k: "refund", a: 1000, on: "2026-11-02" },
    { st: "succeeded", k: "payment", a: 9900, on: "2026-10-20" },
    { st: "succeeded", k: "payment", a: 77700, on: "2026-11-05", sim: 1 },
  ];
  const p = K.periodOf(K.REVENUE_RANGES["1m"], TODAY);
  const v = K.revenueView({ p, range: "1m", collected: K.crmCollected(rows, p, TODAY), source: "crm" });
  assert.deepEqual([v.range, v.period, v.from, v.to, v.label, v.source, v.grain], ["1m", "month", "2026-11-01", "2026-11-30", "November", "crm", "day"]);
  assert.equal(v.total, 19500 + 6500 - 1000, "refunds out, tips in, dry-run never");
  assert.equal(v.avg, Math.round(v.total / 17), "a day on average, through today");
  assert.deepEqual([v.peak.value, v.peak.key, v.peak.label], [19500, "2026-11-13", "Nov 13"]);
  assert.equal(v.points.length, 30);
  assert.equal(v.points.find((x) => x.key === "2026-11-18").value, null, "days ahead have no point");
  assert.equal(v.metric, undefined);
  // 3M and YTD reach back; a week the import hasn't reached is '-', never $0
  const q = K.periodOf(K.REVENUE_RANGES["3m"], TODAY);
  assert.equal(K.revenueView({ p: q, range: "3m", collected: K.crmCollected(rows, q, TODAY), source: "crm" }).total, 25000 + 9900);
  const w = K.periodOf(K.REVENUE_RANGES["1w"], TODAY);
  const early = K.revenueView({ p: w, range: "1w", collected: K.crmCollected(rows, w, "2026-11-15"), source: "import", asOf: "2026-11-15" });
  assert.deepEqual([early.total, early.avg, early.peak, early.as_of], [null, null, null, "2026-11-15"]);
  // Rotor's snapshot: its weeks (a month) or its months (12 months), the best week or month
  const snap = syntheticSnapshot("2026-11-16");
  const y = K.periodOf(K.REVENUE_RANGES["1y"], TODAY);
  const ry = K.revenueView({ p: y, range: "1y", collected: K.rotorCollected(snap, y, TODAY), source: "rotor", asOf: snap.as_of });
  assert.equal(ry.grain, "month");
  assert.ok(ry.total > 0 && ry.peak && ry.points.length === 12, JSON.stringify([ry.total, ry.peak, ry.points.length]));
  const missing = K.revenueView({ p, range: "1m", collected: null, source: "rotor", missing: "no-key" });
  assert.deepEqual([missing.total, missing.avg, missing.peak, missing.missing, missing.points], [null, null, null, "no-key", []]);
});

test("the Money line is a running total: it climbs to the big number, a partial last bucket never dives, gaps stay gaps", async () => {
  const { cumulative } = await import("../../../crm-app/modules/system/home-charts.js");
  const snap = syntheticSnapshot("2026-11-16");
  const month = K.rotorCollected(snap, K.periodOf("month", TODAY), TODAY);
  const run = cumulative(month.points, month.total);
  assert.deepEqual(run.map((p) => p.own), month.points.map((p) => p.value), "each point keeps its own amount");
  assert.equal(run.at(-1).value, month.total, "the line ends at the big number (Nov 1, before the first Monday, folded into the first point)");
  for (let i = 1; i < run.length; i++) assert.ok(run[i].value >= run[i - 1].value, "never down");
  const days = cumulative([{ value: 100 }, { value: 0 }, { value: 50 }, { value: null }], 150);
  assert.deepEqual(days.map((p) => [p.value, p.own]), [[100, 100], [100, 0], [150, 50], [null, null]]);
});

// ------------------------------------------------------------ pure: the other cards

test("Rotor's Money card (pure): the latest finished import and its age, the week or month of a day, Rotor's weeks", () => {
  // the newest finished import by its export's day (else the day it finished); an unfinished one never counts
  const runs = [{ id: "ir_a", st: "done", asof: "2026-11-09", fin: "2026-11-09T20:00:00Z" }, { id: "ir_b", st: "done", fin: "2026-11-14T03:00:00Z" }, { id: "ir_c", st: "running", asof: "2026-11-17" }, { id: "ir_d", st: "failed", asof: "2026-11-16" }];
  assert.deepEqual(K.latestImport(runs, TODAY), { date: "2026-11-13", age: 4, fresh: false }, "finished 9 PM Nov 13 in Delano: 4 days old");
  assert.deepEqual(K.latestImport([...runs, { id: "ir_e", st: "done", asof: "2026-11-14" }], TODAY), { date: "2026-11-14", age: 3, fresh: true }, "3 days old is fresh");
  assert.equal(K.latestImport([{ st: "cancelled", asof: "2026-11-17" }, null, "x"], TODAY), null);
  assert.equal(K.latestImport([], TODAY), null);
  assert.equal(K.IMPORT_FRESH_DAYS, 3);
  // the period of a day: Monday's week, or the month with its year
  assert.deepEqual(K.pairPeriod("month", "2026-10-09"), { period: "month", from: "2026-10-01", to: "2026-10-31", label: "October 2026" });
  assert.deepEqual(K.pairPeriod("week", "2026-11-01"), { period: "week", from: "2026-10-26", to: "2026-11-01", label: "Oct 26 – Nov 1" });
  // Rotor's weekly Collected: Scheduled is summed to the same weeks (one scale); a week that began before the month counts from the 1st
  const p = K.pairPeriod("month", TODAY);
  const days = K.dates(p.from, p.to).map((d) => ({ key: d, label: K.dayLabel(d), value: d === "2026-11-01" ? 100 : d === "2026-11-03" ? 200 : d === "2026-11-08" ? 50 : d === "2026-11-30" ? 7 : 0 }));
  assert.deepEqual(K.byWeek(days, p).map((x) => [x.key, x.to, x.value]), [["2026-11-01", "2026-11-01", 100], ["2026-11-02", "2026-11-08", 250], ["2026-11-09", "2026-11-15", 0], ["2026-11-16", "2026-11-22", 0], ["2026-11-23", "2026-11-29", 0], ["2026-11-30", "2026-11-30", 7]]);
  const snap = syntheticSnapshot("2026-11-16");
  const weekly = K.moneyPair({ p, collected: K.rotorCollected(snap, p, TODAY), scheduled: { total: 357, points: days }, source: "rotor", asOf: "2026-11-16", arr: 480000 });
  assert.equal(weekly.grain, "week");
  assert.deepEqual(weekly.collected.points.map((x) => x.key), ["2026-11-02", "2026-11-09", "2026-11-16"]);
  assert.equal(weekly.collected.total, Math.round(snap.revenue.this_month * 100));
  assert.deepEqual([weekly.scheduled.total, weekly.scheduled.points.length, weekly.arr, weekly.source, weekly.as_of, weekly.label], [357, 6, 480000, "rotor", "2026-11-16", "November 2026"]);
  // per day (the CRM's payments): both lines per day; Rotor's one week total has no points; nothing counted yet is null, not $0
  const daily = K.moneyPair({ p, collected: K.crmCollected([{ st: "succeeded", k: "payment", a: 5000, on: "2026-11-03" }], p, "2026-11-13"), scheduled: { total: 357, points: days }, source: "import", asOf: "2026-11-13" });
  assert.equal(daily.grain, "day");
  assert.equal(daily.collected.points.length, 30);
  assert.deepEqual([daily.collected.total, daily.collected.points[2].value, daily.collected.points[12].value, daily.collected.points[13].value], [5000, 5000, 0, null], "through the import's day");
  const wk = K.pairPeriod("week", TODAY);
  const one = K.moneyPair({ p: wk, collected: K.rotorCollected(snap, wk, TODAY), scheduled: { total: 0, points: [] }, source: "rotor" });
  assert.deepEqual([one.grain, one.collected.points], ["day", []]);
  assert.equal(one.collected.total, Math.round(snap.revenue.weekly.find((w) => w.key === "2026-11-16").value * 100));
  const ahead = K.moneyPair({ p: K.pairPeriod("month", "2026-12-05"), collected: K.crmCollected([], K.pairPeriod("month", "2026-12-05"), "2026-11-13"), scheduled: null, source: "import" });
  assert.deepEqual([ahead.collected.total, ahead.scheduled.total, ahead.arr], [null, null, null]);
});

test("the clock: today's finished shifts and the open one so far; nobody else's", () => {
  const now = Date.parse("2026-11-17T18:00:00Z");
  const rows = [
    { uid: "us_me", st: "closed", d: TODAY, min: 95, s: "2026-11-17T13:00:00Z", e: "2026-11-17T14:35:00Z" },
    { uid: "us_me", st: "open", d: TODAY, s: "2026-11-17T17:00:00Z", e: null, cat: "sales" },
    { uid: "us_me", st: "closed", d: "2026-11-16", min: 300 },
    { uid: "us_other", st: "open", d: TODAY, s: "2026-11-17T12:00:00Z" },
    { uid: "us_me", st: "rejected", d: TODAY, min: 60 },
  ];
  assert.deepEqual(K.clockToday(rows, "us_me", TODAY, now), { minutes: 95 + 60, open: { start_at: "2026-11-17T17:00:00Z", category: "sales" } });
  assert.deepEqual(K.clockToday([], "us_me", TODAY, now), { minutes: 0, open: null });
});

test("the agenda: a day, a week or a month of visits in time order with who goes; tasks", () => {
  assert.deepEqual(K.agendaRange("day", TODAY), { from: TODAY, to: TODAY });
  assert.deepEqual(K.agendaRange("week", TODAY), { from: "2026-11-16", to: "2026-11-22" });
  assert.deepEqual(K.agendaRange("month", TODAY), { from: "2026-11-01", to: "2026-11-30" });
  const users = [{ id: "us_a", name: "Theo Tech", first_name: "Theo", color: "#0a7d55" }];
  const visits = [
    { id: "vs_2", d: TODAY, s: "13:00", e: "15:00", cn: "Pat Example", st: "scheduled", a: ["us_a"] },
    { id: "vs_1", d: TODAY, s: "08:00", e: "12:00", cn: "Sam Sample", st: "completed", a: ["us_a", "us_gone"], pl: "pl_1" },
    { id: "vs_3", d: TODAY, do: true, cn: "Lee Demo", st: "scheduled", a: [], k: "lights_install" },
    { id: "vs_4", d: TODAY, s: "09:00", cn: "Dana Tester", st: "cancelled", a: [] },
    { id: "vs_5", d: "2026-11-18", s: "09:00", cn: "Chris Demo", st: "scheduled", a: [] },
  ];
  const day = K.agendaOf(visits, users, K.agendaRange("day", TODAY));
  assert.equal(day.count, 3);
  assert.deepEqual(day.items.map((v) => [v.id, v.kind]), [["vs_1", "Plan visit"], ["vs_2", "Job"], ["vs_3", "Lights install"]]);
  assert.deepEqual(day.items[0].people.map((p) => [p.first_name, p.color]), [["Theo", "#0a7d55"], ["", null]]);
  assert.equal(K.agendaOf(visits, users, K.agendaRange("week", TODAY)).count, 4);
  // Monthly's calendar gets the whole month (a busy one too), so every day has its dots and its list
  const busy = Array.from({ length: 300 }, (_, i) => ({ id: `vs_b${i}`, d: `2026-11-${String((i % 30) + 1).padStart(2, "0")}`, s: "09:00", e: "10:00", cn: "Pat Example", st: "scheduled", a: ["us_a"] }));
  const month = K.agendaOf(busy, users, K.agendaRange("month", TODAY), K.AGENDA_MAX.month);
  assert.deepEqual([month.count, month.items.length, new Set(month.items.map((v) => v.date)).size], [300, 300, 30]);
  assert.equal(K.agendaOf(busy, users, K.agendaRange("month", TODAY), K.AGENDA_MAX.day).items.length, 120, "a day or a week keeps its 120");
  const me = { id: "us_me" };
  const tasks = [
    { id: "tk_1", t: "Call back", st: "open", due: null, a: ["us_me"], u: "2026-11-10" },
    { id: "tk_2", t: "Check spouts", st: "in_progress", due: "2026-11-18T15:00:00Z", a: ["us_me"] },
    { id: "tk_3", t: "Someone else's", st: "open", due: null, a: ["us_x"] },
  ];
  assert.deepEqual(K.tasksOf(tasks, me).map((t) => t.id), ["tk_2", "tk_1"], "their own, due ones first");
  assert.deepEqual(K.tasksOf(tasks, me, { all: true }).map((t) => t.id).sort(), ["tk_1", "tk_2", "tk_3"], "an owner's whole team's");
});

test("the person's cards: their order first, then the defaults; a card they can't have is dropped", () => {
  const all = ["clock", "money", "agenda", "tasks", "goals"];
  // the money, then the cards; the clock (Timesheet) only by choice
  assert.deepEqual(K.layoutOf(null, all), [{ key: "money", on: true }, { key: "clock", on: false }, { key: "agenda", on: true }, { key: "tasks", on: true }, { key: "goals", on: true }]);
  // (Dec 24, the owner: "since I'm an admin, can you remove the timesheet?": a layout saved before then carried the
  // old default and can't turn it on; one saved since can)
  const withClock = { cards: [{ key: "money", on: true }, { key: "clock", on: true }] };
  assert.deepEqual(K.layoutOf(K.chosenLayout(withClock), all).slice(0, 2).map((c) => `${c.key}:${c.on}`), ["money:true", "clock:false"], "an older save: off");
  assert.deepEqual(K.layoutOf(K.chosenLayout({ ...withClock, v: K.LAYOUT_V }), all).slice(0, 2).map((c) => `${c.key}:${c.on}`), ["money:true", "clock:true"], "chosen since: on");
  assert.deepEqual(withClock.cards[1], { key: "clock", on: true }, "the saved layout itself is left alone");
  assert.equal(K.chosenLayout(null), null);
  assert.deepEqual(K.layoutOf({ cards: [{ key: "tasks", on: true }, { key: "money", on: false }] }, ["money", "agenda", "tasks"]),
    [{ key: "tasks", on: true }, { key: "money", on: false }, { key: "agenda", on: true }], "agenda wasn't saved: its default, after the card it follows");
  // a layout saved with the Leaderboard and the Inbox (before Nov 16): they just drop
  assert.deepEqual(K.layoutOf({ cards: ["money", "leaderboard", "agenda", "inbox", "tasks", "goals"].map((key) => ({ key, on: true })) }, all).map((c) => `${c.key}:${c.on}`),
    ["money:true", "clock:false", "agenda:true", "tasks:true", "goals:true"]);
  assert.deepEqual(K.layoutOf({ cards: [{ key: "tasks", on: true }, { key: "money", on: true }] }, all).map((c) => c.key), ["tasks", "goals", "money", "clock", "agenda"], "each after the card it follows in Home's order");
  assert.deepEqual(K.validateLayout({ cards: [{ key: "agenda" }, { key: "agenda", on: false }, { key: "money", on: false }] }), { cards: [{ key: "agenda", on: true }, { key: "money", on: false }] });
  // an older phone's Edit Home still sends them: dropped, never refused
  assert.deepEqual(K.validateLayout({ cards: [{ key: "leaderboard", on: false }, ...["money", "clock", "agenda", "inbox", "tasks", "goals"].map((key) => ({ key }))] }).cards.map((c) => `${c.key}:${c.on}`), ["money:true", "clock:true", "agenda:true", "tasks:true", "goals:true"]);
  assert.ok(!K.CARDS.includes("leaderboard") && !K.CARDS.includes("inbox") && !K.DEFAULT_ON.includes("leaderboard"), "the Leaderboard and the Inbox left Home (Nov 16)");
  assert.throws(() => K.validateLayout({ cards: [{ key: "<script>" }] }), /isn't a Home card/);
  assert.throws(() => K.validateLayout({}), /cards/);
  assert.deepEqual(K.validateGoals({ revenue_month_cents: 2500000, jobs_month: "" }), { revenue_month_cents: 2500000, jobs_month: null });
  assert.throws(() => K.validateGoals({ revenue_month_cents: -5 }), /Revenue/);
  assert.throws(() => K.validateGoals({ jobs_month: 2.5 }), /Jobs/);
});

test("the tab bar: Home · Schedule · Inbox · Map · Menu for the office (Flyra's); techs keep theirs", () => {
  assert.deepEqual(navFor({ role: "owner" }), ["home", "schedule", "inbox", "map", "menu"]);
  assert.deepEqual(navFor({ role: "admin" }), ["home", "schedule", "inbox", "map", "menu"]);
  assert.deepEqual(navFor({ role: "tech" }), ["today", "inbox", "time", "pay", "me"]);
});

// ------------------------------------------------------------ GET /home and the cards' reads

const KEY = randomBytes(32).toString("base64");
let t, fx;
before(async () => {
  t = await crmTest({ now: "2026-11-17T15:00:00Z", env: { OFFICE_DATA_KEY: KEY } });
  globalThis.__crmOfficeSnapshot = sealedSnapshot(KEY, "2026-11-16");
  H.clearSnapshotCache();
  fx = {
    owner: await t.user("owner"), admin: await t.user("admin"), tech: await t.user("tech"),
    noReports: await t.user("admin", { denies: ["reports:read"] }),
  };
  const { seed } = await import("../../e2e/seed.mjs");
  fx.world = await store.withStoreScope({ requestId: "home-seed" }, () => seed({ contacts: 6 }));
  for (let i = 0; i < 4 && t.stores.data.keys("q/").length; i++) await t.runWorker({ lane: "fast" });
});
after(() => { delete globalThis.__crmOfficeSnapshot; H.clearSnapshotCache(); t.done(); });

async function counted(path, opts) {
  const c0 = t.stores.data.calls.length;
  const res = await t.api(path, opts);
  return { res, calls: t.stores.data.calls.slice(c0).map((c) => `${c.op} ${c.key}`) };
}
const cold = async () => {
  (await import("../../../netlify/lib/crm/core/sessions.mjs")).clearSessionCache();
  (await import("../../../netlify/lib/crm/core/auth.mjs")).clearPermissionsCache();
};
async function setMode(sor) {
  await store.withStoreScope({ requestId: "home-mode" }, async () => {
    const cur = await store.getRaw("sys/mode");
    await store.settledWrite("sys/mode", { system_of_record: sor, paused: false, cutover_n: 1 }, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
  });
}
const home = async (as, opts = {}) => (await t.api("/home", { as, ...opts })).body.data;

test("an owner's Home: the header, the money at the top (Revenue | ARR, ARR the next 12 months), Today, Tasks and Goals on; the clock offered, off for someone who doesn't clock in; no Leaderboard, no Inbox", async () => {
  const res = await t.api("/home", { as: fx.owner });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.equal(d.date, TODAY);
  assert.equal(d.user.first_name, "Olive");
  assert.deepEqual(d.layout, [{ key: "money", on: true }, { key: "clock", on: false }, { key: "agenda", on: true }, { key: "tasks", on: true }, { key: "goals", on: true }], "the money first; no Leaderboard, no Inbox (Nov 16)");
  assert.deepEqual(Object.keys(d.cards).sort(), ["agenda", "goals", "money", "tasks"], "a card that is off isn't computed");
  assert.equal(d.cards.clock, undefined, "the clock is off: not read");
  // the top's Revenue view, this month: Collected from Rotor's snapshot (no import yet) by its weeks, its average a day and its best week
  const m = d.cards.money;
  const r = m.revenue_view;
  assert.deepEqual([r.range, r.period, r.from, r.to, r.label, r.source, r.as_of, r.grain], ["1m", "month", "2026-11-01", "2026-11-30", "November", "rotor", "2026-11-16", "week"]);
  assert.equal(r.total, Math.round(syntheticSnapshot("2026-11-16").revenue.this_month * 100));
  assert.equal(r.avg, Math.round(r.total / 16), "a day on average, through the snapshot's day");
  assert.ok(r.peak && r.peak.value === Math.max(...r.points.map((x) => x.value)) && /^week of /.test(r.peak.label), JSON.stringify(r.peak));
  assert.ok(r.points.length > 1 && r.points.every((x) => x.key >= r.from && x.key <= r.to));
  // (an older phone's card: the month's collected and the ARR beside the views; no Scheduled read any more)
  assert.deepEqual([m.collected.total, m.label, m.scheduled.total], [r.total, "November 2026", null]);
  assert.ok(m.arr > 0, "the seed's live plans");
  // the ARR view: the next 12 months (Nov 16), today's ARR, the same number, with its plans, MRR, a point a month ahead,
  // where it ends up and the change
  const v = m.arr_view;
  assert.deepEqual([v.range, v.ahead, v.period, v.grain, v.from, v.to, v.label, v.total, v.mrr], ["next12", true, "months", "month", TODAY, "2027-10-31", "Nov 2026 – Oct 2027", m.arr, Math.round(m.arr / 12)]);
  assert.ok(v.plans > 0 && v.points.length === 12 && v.end === v.points[11].arr && v.change === v.end - v.total, JSON.stringify([v.end, v.change]));
  assert.deepEqual([v.points[0].key, v.points[0].to, v.points[11].key], ["2026-11", "2026-11-30", "2027-10"]);
  assert.ok(v.points.every((x) => Number.isInteger(x.renewing) && Number.isInteger(x.ending) && Number.isInteger(x.starting) && x.value === x.scheduled + x.projected && Number.isInteger(x.visits)));
  // each bar the recurring revenue landing in its month: the seed's plans' jobs on the schedule, the rest projected by cadence;
  // a year of it is close to the ARR (plans are priced by the year, jobs by the visit)
  assert.equal(v.sum, v.points.reduce((a, x) => a + x.value, 0));
  assert.ok(v.scheduled > 0 && v.sum === v.scheduled + v.projected, JSON.stringify([v.scheduled, v.projected]));
  assert.ok(Math.abs(v.sum - v.total) <= v.total * 0.25, `12 months of bars ${v.sum} against ARR ${v.total}`);
  assert.ok(new Set(v.points.map((x) => x.value)).size > 3, "uneven months: " + v.points.map((x) => x.value).join(" "));
  assert.equal(m.goal, undefined, "no goal on the card (the Goals card has it)");
  // today: the seed's four visits, with who goes, and the open tasks without a due date
  const a = d.cards.agenda;
  assert.deepEqual([a.view, a.date, a.count], ["day", TODAY, 4]);
  for (const v of a.items) {
    assert.match(v.id, /^vs_/);
    assert.ok(v.name && v.start && v.kind && v.people.length && v.people.every((p) => p.first_name && p.color), JSON.stringify(v));
    assert.equal(v.contact_id, undefined, "names for the list, no contact ids");
  }
  assert.deepEqual(a.items.map((v) => v.start), [...a.items.map((v) => v.start)].sort());
  assert.ok(Array.isArray(a.tasks) && a.tasks.every((x) => !x.due && x.title));
  assert.equal(typeof d.notifications, "number");
});

test("who sees what: the money needs reports:read or the office sign-in; a technician gets nothing", async () => {
  const admin = await home(fx.admin);
  assert.ok(admin.cards.money && admin.layout.some((c) => c.key === "goals"), "the office has reports:read");
  const denied = await home(fx.noReports);
  assert.ok(!denied.layout.some((c) => ["money", "goals"].includes(c.key)), JSON.stringify(denied.layout));
  assert.equal(denied.cards.money, undefined);
  assert.ok(denied.cards.agenda, "the schedule still");
  assert.equal((await t.api("/home/money", { as: fx.noReports })).status, 403);
  const withOffice = await home(fx.noReports, { office: true });
  assert.ok(withOffice.cards.money && withOffice.cards.money.collected.total > 0, "the office sign-in opens the office dashboard's numbers");
  for (const office of [false, true]) {
    const res = await t.api("/home", { as: fx.tech, office });
    assert.equal(res.status, 200);
    assert.deepEqual({ ...res.body.data, now: null }, { date: TODAY, now: null, user: null, mode: null, notifications: null, layout: [], cards: {} }, "a technician never gets Home");
    assert.equal((await t.api("/home/money", { as: fx.tech, office })).status, 403);
    assert.equal((await t.api("/home/money?period=week", { as: fx.tech, office })).status, 403);
    assert.equal((await t.api("/home/layout", { method: "PUT", as: fx.tech, body: { cards: [] } })).status, 400);
  }
  assert.equal((await t.api("/home", { office: true })).status, 401, "the office cookie alone is not a CRM sign-in");
});

test("the budget: a cold default Home is 16 storage calls, each read once, nothing for the cards that are off", async () => {
  await cold();
  const { res, calls } = await counted("/home", { as: fx.owner, office: true });
  assert.equal(res.status, 200);
  const keys = calls.map((c) => c.replace(/^\S+ /, "").replace(/us_\w+\/?$/, "{user}").replace(/^ses\/\w+$/, "ses/{id}")).sort();
  // (the clock is off: no timesheets; the top: the import runs (is the latest fresh?), the plans for the ARR view; no
  // Scheduled; the ARR bars: the plans' jobs, open and closed this year and last (Nov 16); Today: the month's visits and the
  // people; no Leaderboard (no sold quotes) and no Inbox (Nov 16))
  assert.deepEqual(keys, ["cfg/goals", "cfg/permissions", "ix/import-runs", "ix/jobs/2025", "ix/jobs/2026", "ix/jobs/open", "ix/plans", "ix/tasks/open", "ix/users", "ix/visits/2026-11", "ptr/home/{user}", "rec/user/{user}", "rel/user-unread/{user}", "ses/{id}", "sys/auth-epoch", "sys/mode"], calls.join("\n"));
  assert.ok(keys.length <= 16, `${keys.length} calls`);
  assert.equal(new Set(calls).size, calls.length, "nothing read twice");
  assert.ok(!calls.some((c) => c.includes("ix-dirty/")), "no dirty markers");
  for (const gone of ["ix/sales-attention", "ix/merge-candidates", "sys/health", "ix/payments/2026-11", "ix/inbox/open", "ix/quotes/open"]) assert.ok(!calls.some((c) => c.endsWith(" " + gone)), `${gone} is not read`);
});

test("Edit Home: the person's cards on, off and in their order, saved per person; the others' untouched", async () => {
  const save = (as, cards) => t.api("/home/layout", { method: "PUT", as, body: { cards } });
  // (an older phone still sends the Leaderboard and the Inbox: they drop)
  const r = await save(fx.owner, [{ key: "tasks", on: true }, { key: "agenda", on: true }, { key: "money", on: true }, { key: "clock", on: false }, { key: "inbox", on: true }, { key: "goals", on: true }, { key: "leaderboard", on: true }]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.data.layout.map((c) => `${c.key}:${c.on}`), ["tasks:true", "agenda:true", "money:true", "clock:false", "goals:true"]);
  const d = await home(fx.owner);
  assert.deepEqual(d.layout.filter((c) => c.on).map((c) => c.key), ["tasks", "agenda", "money", "goals"]);
  assert.deepEqual(Object.keys(d.cards).sort(), ["agenda", "goals", "money", "tasks"], "the clock is off: not read");
  assert.ok(Array.isArray(d.cards.tasks.items) && d.cards.tasks.can_add);
  assert.deepEqual(d.cards.goals, { month: "2026-11", revenue: null, jobs: null, can_edit: true });
  // another person's Home is their own
  assert.deepEqual((await home(fx.admin)).layout.filter((c) => c.on).map((c) => c.key), ["money", "agenda", "tasks", "goals"]);
  // hostile input
  assert.equal((await save(fx.owner, [{ key: "../../etc" }])).status, 400);
  assert.equal((await t.api("/home/layout", { method: "PUT", as: fx.owner, body: { cards: "all" } })).status, 400);
  // back to the defaults for the tests below
  assert.equal((await save(fx.owner, [{ key: "money", on: true }, { key: "clock", on: true }, { key: "agenda", on: true }])).status, 200);
});

test("goals: owners set a monthly revenue and jobs goal; the Money card shows the revenue's progress", async () => {
  assert.equal((await t.api("/settings/goals", { method: "PUT", as: fx.admin, ifMatch: "new", body: { revenue_month_cents: 100 } })).status, 403, "owners only");
  const put = await t.api("/settings/goals", { method: "PUT", as: fx.owner, ifMatch: "new", body: { revenue_month_cents: 2500000, jobs_month: 60 } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await t.api("/settings/goals", { method: "PUT", as: fx.owner, ifMatch: put.body.data.etag, body: { revenue_month_cents: -1 } })).status, 400);
  const m = (await home(fx.owner)).cards.money;
  assert.equal(m.goal, undefined, "Rotor's card has no goal line");
  await t.api("/home/layout", { method: "PUT", as: fx.owner, body: { cards: [{ key: "goals", on: true }] } });
  const g = (await home(fx.owner)).cards.goals;
  assert.deepEqual([g.revenue.target, g.revenue.value, g.jobs.target], [2500000, m.collected.total, 60], "the month's Collected, as the Money card counts it");
  assert.equal(g.jobs.value, syntheticSnapshot("2026-11-16").revenue.monthly.find((x) => x.key === "2026-11").jobs, "Rotor's paid jobs until cutover");
  await t.api("/home/layout", { method: "PUT", as: fx.owner, body: { cards: [] } });
});

test("Rotor's card's own read: Week | Month of any day (the arrows), both lines; bad input refused; inside its budget", async () => {
  const get = async (q) => t.api(`/home/money?${new URLSearchParams(q)}`, { as: fx.owner });
  const month = (await get({ period: "month" })).body.data;
  assert.deepEqual([month.period, month.from, month.label, month.source], ["month", "2026-11-01", "November 2026", "rotor"]);
  const week = (await get({ period: "week", date: TODAY })).body.data;
  assert.deepEqual([week.from, week.to, week.label, week.grain], ["2026-11-16", "2026-11-22", "Nov 16 – 22", "day"]);
  assert.equal(week.collected.total, Math.round(syntheticSnapshot("2026-11-16").revenue.weekly.find((w) => w.key === "2026-11-16").value * 100), "Rotor's week total, no points");
  assert.deepEqual(week.collected.points, []);
  assert.equal(week.scheduled.points.length, 7);
  assert.equal(week.scheduled.total, sum(week.scheduled.points.map((x) => x.value)));
  const oct = (await get({ period: "month", date: "2026-10-31" })).body.data;
  assert.deepEqual([oct.from, oct.to, oct.label], ["2026-10-01", "2026-10-31", "October 2026"]);
  assert.equal(oct.collected.total, Math.round(syntheticSnapshot("2026-11-16").revenue.monthly.find((x) => x.key === "2026-10").cur * 100), "the previous month from Rotor's months");
  const dec = (await get({ period: "month", date: "2026-12-01" })).body.data;
  assert.equal(dec.collected.total, null, "a month ahead of Rotor's snapshot: '-'");
  assert.equal((await get({ period: "year" })).status, 400);
  assert.equal((await get({ period: "week", date: "tomorrow" })).status, 400);
  assert.equal((await get({ period: "week", date: "2040-01-01" })).status, 400);
  await cold();
  const { res, calls } = await counted("/home/money?period=month&date=2026-10-15", { as: fx.owner });
  assert.equal(res.status, 200);
  assert.ok(calls.length <= 14, `${calls.length} calls`);
});

test("Collected follows the latest Rotor import: per day from the CRM's payments while it is 3 days old or less, Rotor's snapshot after", async () => {
  const O = { by: "system:test", origin: "api", actor_kind: "user", requestId: "home-import", mode: { system_of_record: "rotor", paused: false } };
  const contact = fx.world.contacts.customer;
  let run;
  await store.withStoreScope({ requestId: "home-import" }, async () => {
    // a finished import of the Nov 14 export (synthetic: counts only) and the payments it brought in
    run = (await store.createRecord("import_run", { status: "done", as_of: "2026-11-14", requested_by: "system" }, O)).data;
    for (const [on, cents, extra] of [["2026-11-04", 41000, {}], ["2026-11-12", 9000, { tip_cents: 500 }], ["2026-11-12", 2000, { kind: "refund" }], ["2026-11-13", 6600, { simulated: true }], ["2026-10-30", 9900, {}]]) {
      await store.createRecord("payment", { contact_id: contact, kind: "payment", method: "check", status: "succeeded", amount_cents: cents, received_on: on, ...extra }, O);
    }
  });
  try {
    await cold();
    const { res, calls } = await counted("/home", { as: fx.owner, office: true });
    const m = res.body.data.cards.money;
    assert.deepEqual([m.source, m.as_of, m.grain], ["import", "2026-11-14", "day"]);
    assert.equal(m.collected.total, 41000 + 9500 - 2000, "as /money/summary counts: refunds out, tips in, dry-run never");
    assert.equal(m.collected.points.length, 30);
    assert.deepEqual(["2026-11-04", "2026-11-12", "2026-11-14", "2026-11-15"].map((k) => m.collected.points.find((x) => x.key === k).value), [41000, 7500, 0, null], "through the import's day");
    const rv = m.revenue_view;
    assert.deepEqual([rv.source, rv.as_of, rv.grain, rv.total, rv.avg, rv.peak.value, rv.peak.label], ["import", "2026-11-14", "day", m.collected.total, Math.round(m.collected.total / 14), 41000, "Nov 4"], "the top: its average over the days the import counted, its best day");
    assert.deepEqual(res.body.data.cards.goals.revenue, { target: 2500000, value: m.collected.total }, "the Goals card counts the same");
    // one more read (this month's payments), still each once
    assert.ok(calls.some((c) => c.endsWith(" ix/payments/2026-11")));
    assert.ok(calls.length <= 19, `${calls.length} calls`);
    assert.equal(new Set(calls).size, calls.length);
    // October through the older card's arrows, and 3M on the top: the CRM's payments too
    const oct = (await t.api("/home/money?period=month&date=2026-10-01", { as: fx.owner })).body.data;
    assert.deepEqual([oct.source, oct.collected.total], ["import", 9900]);
    const q3 = (await t.api("/home/money?metric=revenue&range=3m", { as: fx.owner })).body.data;
    assert.deepEqual([q3.source, q3.from, q3.total, q3.grain], ["import", "2026-09-01", 9900 + 41000 + 9500 - 2000, "day"]);
    const wk = (await t.api("/home/money?metric=revenue&range=1w", { as: fx.owner })).body.data;
    assert.deepEqual([wk.from, wk.total, wk.avg], ["2026-11-16", null, null], "this week is after the import's day: '-', never $0");
    // a custom range (Dec 24, Flyra's arrow at the end of the period row): any days, against as many days right before
    const cu = await t.api("/home/money?metric=revenue&range=custom&from=2026-11-03&to=2026-11-12", { as: fx.owner });
    assert.equal(cu.status, 200, JSON.stringify(cu.body));
    const c = cu.body.data;
    assert.deepEqual([c.range, c.period, c.from, c.to, c.source, c.grain, c.points.length], ["custom", "custom", "2026-11-03", "2026-11-12", "import", "day", 10]);
    assert.equal(c.total, m.collected.points.filter((x) => x.key >= "2026-11-03" && x.key <= "2026-11-12").reduce((a, x) => a + (x.value || 0), 0), "the same payments, those days only");
    assert.ok(c.total > 0 && typeof c.label === "string" && c.label.length > 0);
    assert.equal(c.prev.days, 10, "against the 10 days before (Oct 24 to Nov 2)");
    for (const bad of ["from=2026-11-03", "from=2026-11-12&to=2026-11-03", "from=2025-01-01&to=2026-11-12", "from=2026-12-01&to=2026-12-05", "from=yesterday&to=today"]) {
      assert.equal((await t.api(`/home/money?metric=revenue&range=custom&${bad}`, { as: fx.owner })).status, 400, bad);
    }
    // four days old: back to Rotor's snapshot and its weeks
    pin("2026-11-18T15:00:00Z");
    const stale = (await home(fx.owner)).cards.money;
    assert.deepEqual([stale.source, stale.as_of, stale.grain], ["rotor", "2026-11-16", "week"]);
  } finally {
    pin("2026-11-17T15:00:00Z");
    await store.withStoreScope({ requestId: "home-import" }, () => store.updateRecord("import_run", run.id, (r) => ({ ...r, status: "cancelled" }), O));
  }
  assert.equal((await home(fx.owner)).cards.money.source, "rotor");
});

test("the Money card's reads: Scheduled from the CRM's visits, ARR from its plans, Collected by period; bad input refused", async () => {
  const get = async (q) => t.api(`/home/money?${new URLSearchParams(q)}`, { as: fx.owner });
  const sch = (await get({ metric: "scheduled", period: "month" })).body.data;
  assert.equal(sch.source, "crm");
  assert.ok(sch.total > 0, "the seed's jobs have prices");
  assert.equal(sch.points.length, 30);
  assert.equal(sch.total, sum(sch.points.map((p) => p.value)));
  assert.ok(sch.peak && sch.avg > 0);
  const arr = (await get({ metric: "arr", period: "month" })).body.data;
  assert.ok(arr.total > 0, "the seed's live plans");
  assert.equal(typeof arr.change, "number");
  for (const period of ["week", "3m", "year"]) {
    const c = (await get({ metric: "collected", period })).body.data;
    assert.equal(c.period, period);
    assert.equal(c.source, "rotor");
    assert.ok(c.total > 0, period);
  }
  const custom = (await get({ metric: "collected", period: "custom", from: "2026-11-01", to: "2026-11-10" })).body.data;
  assert.deepEqual([custom.total, custom.label], [null, "Nov 1 – 10"], "Rotor's snapshot has no custom range: '-'");
  assert.equal((await get({ metric: "profit" })).status, 400);
  assert.equal((await get({ period: "decade" })).status, 400);
  assert.equal((await get({ period: "custom", from: "2026-11-10", to: "2026-11-01" })).status, 400);
  // a year of scheduled stays inside the route's budget
  await cold();
  const { res, calls } = await counted(`/home/money?${new URLSearchParams({ metric: "scheduled", period: "year" })}`, { as: fx.owner });
  assert.equal(res.status, 200);
  assert.ok(calls.length <= 22, `${calls.length} calls`);
});

test("after cutover the collected money is the CRM's own payments, by day", async () => {
  const O = { by: "system:test", origin: "api", actor_kind: "user", requestId: "home-pay", mode: { system_of_record: "crm", paused: false } };
  const contact = fx.world.contacts.customer;
  await store.withStoreScope({ requestId: "home-pay" }, async () => {
    for (const [on, cents, extra] of [["2026-11-02", 30000, {}], ["2026-11-16", 12000, { tip_cents: 1800 }], ["2026-11-03", 5000, { kind: "refund" }], ["2026-11-10", 77700, { simulated: true }]]) {
      await store.createRecord("payment", { contact_id: contact, kind: "payment", method: "check", status: "succeeded", amount_cents: cents, received_on: on, ...extra }, O);
    }
  });
  await setMode("crm");
  try {
    const m = (await home(fx.owner)).cards.money;
    assert.deepEqual([m.source, m.as_of, m.grain], ["crm", null, "day"]);
    // (the import test's payments are in the CRM too: Nov 4 and 12)
    assert.equal(m.collected.total, 30000 + 13800 - 5000 + 41000 + 9500 - 2000);
    assert.equal(m.collected.points.find((p) => p.key === "2026-11-16").value, 13800);
    assert.equal(m.collected.points.find((p) => p.key === "2026-11-18").value, null, "a day ahead");
    assert.ok(m.updated_at);
    const old = (await t.api("/home/money?metric=collected&period=month", { as: fx.owner })).body.data;
    assert.equal(old.total, m.collected.total, "the older one-metric read agrees");
  } finally { await setMode("rotor"); }
});

test("the clock: Clock in from Home shows the open shift; Clock out adds its minutes to today's", async () => {
  // (off by default for an owner who doesn't go out on visits: Edit Home turns it on)
  assert.equal((await t.api("/home/layout", { method: "PUT", as: fx.owner, body: { cards: [{ key: "money", on: true }, { key: "clock", on: true }] } })).status, 200);
  try {
    const cin = await t.api("/clock", { method: "POST", as: fx.owner, body: { action: "in", category: "sales", client_id: randomUUID(), client_at: "2026-11-17T15:00:00Z" } });
    assert.ok([200, 201].includes(cin.status), JSON.stringify(cin.body));
    pin("2026-11-17T16:30:00Z");
    const on = (await home(fx.owner)).cards.clock;
    assert.deepEqual([on.open && on.open.category, on.minutes], ["sales", 90]);
    const out = await t.api("/clock", { method: "POST", as: fx.owner, body: { action: "out", client_id: randomUUID(), client_at: "2026-11-17T16:30:00Z" } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const off = (await home(fx.owner)).cards.clock;
    assert.deepEqual([off.open, off.minutes], [null, 90]);
  } finally { pin("2026-11-17T15:00:00Z"); }
});

test("the agenda's own read: a week and a month; a day with nothing booked is empty", async () => {
  const get = async (q) => (await t.api(`/home/agenda?${new URLSearchParams(q)}`, { as: fx.owner })).body.data;
  const week = await get({ view: "week", date: TODAY });
  assert.deepEqual([week.from, week.to], ["2026-11-16", "2026-11-22"]);
  assert.ok(week.count >= 4);
  assert.ok((await get({ view: "month", date: TODAY })).count >= week.count);
  const empty = await get({ view: "day", date: "2026-11-15" });
  assert.deepEqual([empty.count, empty.items], [0, []]);
  assert.equal((await t.api("/home/agenda?view=year", { as: fx.owner })).status, 400);
  assert.equal((await t.api("/home/agenda?date=tomorrow", { as: fx.owner })).status, 400);
});

test("the Leaderboard and the Inbox left Home (Nov 16): a layout naming them drops them, no board read; the top's reads over the next 12 months, 6M 1Y YTD All, 1W 1M 3M 1Y YTD", async () => {
  // a layout saved with the Leaderboard and the Inbox (before Nov 16): they just drop, and nothing reads them
  await store.withStoreScope({ requestId: "home-old-layout" }, async () => {
    const cur = await store.getRaw(`ptr/home/${fx.owner.id}`);
    const old = { cards: ["money", "leaderboard", "agenda", "inbox", "tasks", "goals"].map((key) => ({ key, on: true })), at: "2026-11-15T12:00:00Z" };
    await store.settledWrite(`ptr/home/${fx.owner.id}`, old, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
  });
  await cold();
  const { res: hr, calls: hc } = await counted("/home", { as: fx.owner });
  const d = hr.body.data;
  assert.deepEqual(d.layout.filter((c) => c.on).map((c) => c.key), ["money", "agenda", "tasks", "goals"]);
  assert.ok(!("leaderboard" in d.cards) && !("inbox" in d.cards));
  assert.ok(!hc.some((c) => /ix\/(quotes|inbox)\//.test(c)), hc.join("\n"));
  assert.equal((await t.api("/home/leaderboard?board=sales", { as: fx.owner })).status, 404, "Home's own board read is gone (the Menu's Leaderboard has the full board)");
  // ARR ahead: the next 12 months (the default), the same as GET /home's
  const ahead = await t.api("/home/money?metric=arr&range=next12", { as: fx.owner });
  assert.equal(ahead.status, 200, JSON.stringify(ahead.body));
  const fv = ahead.body.data;
  assert.deepEqual([fv.range, fv.ahead, fv.from, fv.label, fv.points.length, fv.total, fv.end], ["next12", true, TODAY, "Nov 2026 – Oct 2027", 12, d.cards.money.arr, d.cards.money.arr_view.end]);
  assert.deepEqual(fv.points, d.cards.money.arr_view.points);
  assert.ok(fv.updated_at && fv.mrr === Math.round(fv.total / 12));
  // the top's reads: ARR and Revenue over each range
  // ARR by month: 6M 1Y YTD All (All: since the seed's first plan, this month)
  for (const [range, from, n] of [["6m", "2026-06-01", 6], ["1y", "2025-12-01", 12], ["ytd", "2026-01-01", 11], ["all", "2026-11-01", 1]]) {
    const a = await t.api(`/home/money?metric=arr&range=${range}`, { as: fx.owner });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual([a.body.data.range, a.body.data.grain, a.body.data.from, a.body.data.points.length, a.body.data.total, a.body.data.points[n - 1].arr], [range, "month", from, n, d.cards.money.arr, d.cards.money.arr]);
    assert.ok(a.body.data.mrr === Math.round(a.body.data.total / 12) && a.body.data.updated_at);
  }
  // an older phone's ARR per day (1W 1M 3M) still answers
  for (const [range, from] of [["1w", "2026-11-16"], ["1m", "2026-11-01"], ["3m", "2026-09-01"]]) {
    const a = await t.api(`/home/money?metric=arr&range=${range}`, { as: fx.owner });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual([a.body.data.range, a.body.data.from, a.body.data.total, a.body.data.grain], [range, from, d.cards.money.arr, "day"]);
    assert.ok(a.body.data.points.length >= 7 && a.body.data.mrr === Math.round(a.body.data.total / 12));
  }
  for (const [range, from] of [["1w", "2026-11-16"], ["1m", "2026-11-01"], ["3m", "2026-09-01"], ["1y", "2025-12-01"], ["ytd", "2026-01-01"]]) {
    const r = await t.api(`/home/money?metric=revenue&range=${range}`, { as: fx.owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.range, r.body.data.from, r.body.data.source], [range, from, "rotor"]);
    assert.ok(r.body.data.total > 0 && r.body.data.avg > 0 && r.body.data.updated_at, range);
  }
  for (const bad of ["metric=arr&range=5y", "metric=revenue&range=all", "metric=arr&range=constructor", "metric=arr&range=__proto__", "metric=revenue&range=next12"]) assert.equal((await t.api(`/home/money?${bad}`, { as: fx.owner })).status, 400, bad);
  assert.equal((await t.api("/home/money?metric=arr&range=1m", { as: fx.noReports })).status, 403);
  assert.equal((await t.api("/home/money?metric=revenue&range=1m", { as: fx.noReports })).status, 403);
  await cold();
  const { res, calls } = await counted("/home/money?metric=revenue&range=1y", { as: fx.owner });
  assert.equal(res.status, 200);
  assert.ok(calls.length <= 12, `${calls.length} calls`);
  await cold();
  const arrCalls = (await counted("/home/money?metric=arr&range=all", { as: fx.owner })).calls;
  assert.deepEqual(arrCalls.filter((c) => c.endsWith(" ix/plans")).length, 1, "ARR by month: the plans index, read once");
  assert.ok(arrCalls.length <= 8 && new Set(arrCalls).size === arrCalls.length, arrCalls.join("\n"));
  await cold();
  const aheadCalls = (await counted("/home/money?metric=arr&range=next12", { as: fx.owner })).calls;
  assert.deepEqual(aheadCalls.filter((c) => c.endsWith(" ix/plans")).length, 1, "ARR ahead: the plans index, read once");
  assert.ok(aheadCalls.length <= 8, aheadCalls.join("\n"));
  await t.api("/home/layout", { method: "PUT", as: fx.owner, body: { cards: [] } });
});

test("the snapshot is opened once per warm instance, and a missing key says why without numbers", async () => {
  H.clearSnapshotCache();
  const a = H.officeSnapshot();
  assert.equal(H.officeSnapshot(), a);
  assert.deepEqual(H.officeSnapshot({ OFFICE_DATA_KEY: "" }), { ok: false, reason: "no-key" });
  H.clearSnapshotCache();
  const saved = process.env.OFFICE_DATA_KEY;
  delete process.env.OFFICE_DATA_KEY;
  try {
    const d = await home(fx.owner);
    assert.deepEqual([d.cards.money.collected.total, d.cards.money.missing, d.cards.money.source], [null, "no-key", "rotor"]);
    const r = d.cards.money.revenue_view;
    assert.deepEqual([r.total, r.avg, r.peak, r.missing, r.points], [null, null, null, "no-key", []], "the top says why, without numbers");
    assert.ok(d.cards.money.arr_view.total > 0, "ARR is the CRM's own");
    assert.ok(!JSON.stringify(d).includes(KEY.slice(0, 12)));
  } finally {
    process.env.OFFICE_DATA_KEY = saved;
    H.clearSnapshotCache();
  }
});

// ------------------------------------------------------------ the client

test("Home keeps the modules' Today cards off; Edit Home is in My account; the Menu and Home's route", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../../crm-app/modules/system/home.js", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/cards\.js|loadCards|\/me\/badges/.test(src), "no module cards, no badges call");
  assert.match(fs.readFileSync(new URL("../../../crm-app/modules/system/me.js", import.meta.url), "utf8"), /#\/today\?edit=1/);
  const { MANIFESTS } = await import("../../../crm-app/modules/index.js");
  const sys = MANIFESTS.find((m) => m.name === "system");
  const today = sys.routes.find((r) => r.path === "/today");
  assert.equal(today.title({ role: "owner" }), "Home");
  assert.equal(today.title({ role: "tech" }), "Today");
  assert.ok(sys.routes.some((r) => r.path === "/dashboard/:view"), "the full dashboards stay (Money's See more)");
});

test("the client's ARR by month: the bars' recurring revenue (Nov 16), what's scheduled and projected, ARR's change, the month picked", async () => {
  const C = await import("../../../crm-app/modules/system/home.js");
  assert.deepEqual(C.ARR_RANGES.map((r) => r[0]), ["next12", "6m", "1y", "ytd", "all"], "the next 12 months first (Nov 16), then the past");
  assert.deepEqual(C.ARR_RANGES.map((r) => r[1]), ["Next year", "Past 6M", "Past year", "YTD", "All"]);
  assert.deepEqual(C.RANGES.map((r) => r[1]), ["1W", "1M", "3M", "1Y", "YTD"], "Revenue's stay");
  // the past: ARR's change since the period began, and the recurring revenue its months had
  const m = (key, value, more = {}) => ({ key, value, done: value, scheduled: 0, visits: value ? 2 : 0, added: 0, lost: 0, arr: 281000, ...more });
  const v = { grain: "month", total: 281000, change: 221000, pct: 368.3, month_change: -20000, mrr: 23417, sum: 172000, points: [m("2025-12", 0), m("2026-10", 55000), m("2026-11", 117000, { done: 102000, scheduled: 15000, visits: 3 })] };
  assert.deepEqual(C.sideStats("arr", v).map((x) => [x.label, x.value, x.sub || "", x.tone]), [["Change", "+$2,210", "+368.3%", "up"], ["Recurring", "$1,720", "", undefined]]);
  assert.equal(C.sideStats("arr", v)[0].title, "ARR +$2,210 (368.3%) since the start of Dec 2025");
  assert.deepEqual(C.sideStats("arr", { ...v, total: null, change: null, pct: null, month_change: null, sum: null, points: [] }).map((x) => x.value), ["-", "-"]);
  assert.deepEqual(C.sideStats("arr", { total: 1000, change: 0, mrr: 83 }).map((x) => x.label), ["Change", "MRR"], "an older per-day answer");
  assert.deepEqual(C.sideStats("arr", { loading: true }).map((x) => x.label), ["Change", "Recurring"]);
  assert.equal(C.pctText({ change: 5, pct: null }), "");
  assert.equal(C.monthPicked(v, "2026-10").value, 55000);
  assert.equal(C.monthPicked(v, "2031-01").key, "2026-11", "a month not on screen: this one");
  assert.equal(C.monthPicked({ points: [] }, null), null);
  // ahead: what's on the schedule and what's projected over the 12 months; this month picked to start with (the first bar)
  const pt = (key, scheduled, projected, more = {}) => ({ key, value: scheduled + projected, scheduled, projected, visits: 0, projected_visits: 0, renewing: 0, ending: 0, starting: 0, ...more });
  const f = { ahead: true, range: "next12", grain: "month", total: 359000, end: 234500, change: -124500, pct: -34.7, mrr: 29917, sum: 352000, scheduled: 240000, projected: 112000,
    points: [pt("2026-11", 137000, 20000, { visits: 3 }), pt("2027-03", 0, 0, { renewing: 1, ending: 1 }), pt("2027-04", 30000, 25000, { visits: 2, starting: 1 }), pt("2027-10", 0, 25000, { visits: 1, ending: 1 })] };
  assert.deepEqual(C.sideStats("arr", f).map((x) => [x.label, x.value]), [["Scheduled", "$2,400"], ["Projected", "$1,120"]]);
  assert.deepEqual(C.sideStats("arr", { ...f, total: null, end: null, change: null, pct: null, points: [] }).map((x) => x.value), ["-", "-"]);
  assert.deepEqual(C.sideStats("arr", { ahead: true, loading: true }).map((x) => x.label), ["Scheduled", "Projected"]);
  assert.equal(C.monthPicked(f, null).key, "2026-11", "ahead: this month first");
  assert.equal(C.monthPicked(f, "2027-03").key, "2027-03");
  // a bar's lighter part: projected ahead, still to do in the past
  assert.deepEqual([C.softOf(f.points[2], true), C.softOf(v.points[2]), C.softOf({ key: "2027-01", value: null }, true)], [25000, 15000, 0]);
  const read = (x, ahead) => String(C.monthRead(x, ahead)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.equal(read(f.points[1], true), "Mar 2027 Revenue $0 Plan visits 0 visits Scheduled $0 Projected $0 Renewing 1 plan Ending 1 plan");
  assert.equal(read(f.points[2], true), "Apr 2027 Part projected Revenue $550 Plan visits 2 visits Scheduled $300 Projected $250 Renewing 0 plans Ending 0 plans Starting 1 plan");
  assert.equal(read(f.points[3], true), "Oct 2027 Projected Revenue $250 Plan visits 1 visit Scheduled $0 Projected $250 Renewing 0 plans Ending 1 plan");
  assert.equal(read({ ...v.points[2], added: 1 }), "Nov 2026 Revenue $1,170 Plan visits 3 visits Done $1,020 Scheduled $150 Added 1 plan Lost 0 plans");
});

test("the money line (Dec 24: a smooth line for Revenue and ARR, not bars): a point's short value, the month names that fit, a smooth path", async () => {
  const C = await import("../../../crm-app/modules/system/home.js");
  const H = await import("../../../crm-app/modules/system/home-charts.js");
  // the short value over the dot picked
  assert.deepEqual([0, 4200, 15400, 99900, 320000, 994900, 995000, 1250000, 12000000, 123456700].map((c) => C.mrrShort(c)), ["$0", "$42", "$154", "$999", "$3.2k", "$9.9k", "$10k", "$13k", "$120k", "$1.2M"]);
  assert.deepEqual([C.mrrShort(320000, true), C.mrrShort(-15400), C.mrrShort(null)], ["3.2k", "−$154", "-"]);
  // the month names under the line: every one where there is room (an iPhone SE's 12 months), else every k-th, always this month's
  const names = ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"];
  const w = names.map((t) => H.labelWidth(t, 11));
  assert.ok(w.every((x) => x > 18 && x < 25), w.join(" "));
  assert.equal(H.xMarks(w, 28, 0).length, 12, "an iPhone 13: all 12");
  assert.equal(H.xMarks(names.map((t) => H.labelWidth(t.slice(0, 1), 11)), 26.5, 0).length, 12, "an iPhone SE: all 12 initials");
  const tight = H.xMarks(w, 18, 0);
  assert.deepEqual(tight, [0, 2, 4, 6, 8, 10], "too narrow: every other, from this month");
  assert.ok(H.xMarks(w, 18, 11).includes(11), "counted back from this month when it is last");
  const all = H.xMarks(Array.from({ length: 60 }, () => 22), 4.5, 59);
  assert.ok(all.includes(59) && all.length < 15 && all.every((i, k) => !k || (i - all[k - 1]) * 4.5 >= 22 + 4), "All over five years: never on each other");
  assert.deepEqual(H.xMarks([], 30), []);
  // the line through the points: a smooth curve (cubic), never above the highest point or under the baseline
  const d = H.smoothPath([[0, 100], [10, 0], [20, 100], [30, 100]]);
  assert.match(d, /^M0,100C/);
  const ys = [...d.matchAll(/-?\d+(?:\.\d+)?,(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  assert.ok(ys.every((y) => y >= 0 && y <= 100), ys.join(" "));
});

// ------------------------------------------------------------ the client's navigation

test("the Menu: every manifest's Menu entry has its place; an older shell's bar becomes today's", async () => {
  const nav = await import("../../../crm-app/core/nav.js");
  const { MANIFESTS } = await import("../../../crm-app/modules/index.js");
  const entries = MANIFESTS.flatMap((m) => (m.nav || []).filter((n) => n.where === "more").map((n) => ({ ...n, module: m.name })));
  assert.ok(entries.length >= 20);
  // every Menu entry has one place: a section (core/nav.js SECTIONS: a tab or its "..."), a link in its own screen
  // (IN_SCREEN), the person's sheet (ME_ROWS), the Settings hub, or (Settings, My account, the Tab bar) its own button
  const placed = new Set([...nav.SECTIONS.flatMap((x) => [x.path, ...(x.tabs || []).map((t) => t[2]), ...(x.more || []).map(([p]) => p)]), "/knock", ...Object.keys(nav.IN_SCREEN), ...nav.ME_ROWS.map(([p]) => p), ...nav.IN_SETTINGS, "/settings", "/me", "/tab-bar"]);
  assert.deepEqual(entries.filter((n) => !placed.has(n.path)).map((n) => `${n.module}: ${n.label}`), [], "each entry has its place");
  // and every section a row in the Menu (Flyra's, MENU): its own, or one of its tabs'
  const named = new Set(nav.MENU.flatMap((g) => [...(g.rows || []), ...(g.tiles || [])]).flatMap((e) => (e.sec ? [e.sec] : nav.SECTIONS.filter((x) => x.path === e.path || (x.tabs || []).some((t) => t[2] === e.path)).map((x) => x.key))));
  assert.deepEqual(nav.SECTIONS.map((x) => x.key).filter((k) => !named.has(k)), [], "every section is in the Menu");
  assert.deepEqual(nav.normalize(["today", "inbox", "contacts", "schedule", "dashboard", "more"]), ["home", "schedule", "inbox", "map", "menu"]);
  assert.deepEqual(nav.normalize(["today", "inbox", "time", "pay", "me"]), ["today", "inbox", "time", "pay", "me"]);
  assert.deepEqual(nav.normalize(navFor({ role: "owner" })), navFor({ role: "owner" }));
  for (const key of navFor({ role: "owner" })) assert.ok(nav.TABS[key], `a tab for ${key}`);
  assert.deepEqual(nav.TABS.sales.group.map(([p]) => p), ["/pipeline", "/leads", "/calls", "/quotes", "/tasks"]);
  const sys = MANIFESTS.find((m) => m.name === "system");
  assert.ok(sys.routes.some((r) => r.path === "/menu"));
  // Reports (M7b) is drawer → Analytics → Reports and Money's "See more"; the office dashboards open from it (and old office links)
  assert.ok(!navFor({ role: "owner" }).includes("dashboard"));
  assert.ok(sys.routes.some((r) => r.path === "/dashboard/:view"));
  assert.equal(nav.SECTIONS.find((x) => x.key === "analytics").path, "/reports", "Analytics opens Reports");
});

test("Revenue against the same stretch of the period before (Dec 24)", () => {
  const at = (period, today, through) => K.previousStretch(K.periodOf(period, today), through);
  assert.deepEqual(at("month", "2026-11-17", "2026-11-15"), { from: "2026-10-01", to: "2026-10-15" });
  assert.deepEqual(at("month", "2026-03-30", "2026-03-30"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(at("month", "2027-02-28", "2027-02-28"), { from: "2027-01-01", to: "2027-01-31" }, "a whole month against a whole month");
  assert.deepEqual(at("week", "2026-11-18", "2026-11-18"), { from: "2026-11-09", to: "2026-11-11" });
  assert.deepEqual(at("3m", "2026-12-24", "2026-12-24"), { from: "2026-07-01", to: "2026-09-24" });
  assert.deepEqual(at("year", "2026-12-24", "2026-12-24"), { from: "2025-01-01", to: "2025-12-24" });
  assert.deepEqual(K.previousStretch(K.periodOf("custom", "2026-12-24", { from: "2026-12-01", to: "2026-12-10" }), "2026-12-10"), { from: "2026-11-21", to: "2026-11-30", days: 10 }, "a custom range: as many days right before");
  assert.deepEqual(K.previousOf(23300, 10000), { total: 10000, pct: 133 });
  assert.equal(K.previousOf(500, 0).pct, null, "nothing to compare with");
});
