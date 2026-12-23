// One contest: how long is left, the prizes, and the standings as bars
// measured against the leader. The numbers are the Leaderboard's.

import { html, attrs, statusPill, sectionLabel, toast, confirmSheet } from "../../core/ui.js";
import { dateShort, money, plural } from "../../core/format.js";
import { ensureStyles, enc, metricLabel, STATE, tint } from "./kit.js";

const days = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);
export function whenText(c, state, today) {
  if (state === "soon") return `Starts ${dateShort(c.start_on)}`;
  if (state === "done") return `Ended ${dateShort(c.end_on)}`;
  const n = days(today, c.end_on);
  return n === 0 ? "Last day" : `${plural(n, "day")} left`;
}
const ORD = ["1st", "2nd", "3rd"];

export default {
  title: (s) => (s && s.contest ? s.contest.name : "Contest"),
  async load(params, ctx) { ensureStyles(); return (await ctx.api(`/contests/${enc(params.id)}`, { cache: false })).data; },
  more: (s, ctx) => (s && s.contest && ctx.can("crew:manage") ? [[{ label: "Edit", icon: "edit", href: `#/contests/${enc(s.contest.id)}/edit` }, { label: "Delete the contest", icon: "trash", danger: true, run: () => del(ctx) }]] : []),
  render(s) {
    const c = s.contest, top = s.standings.length ? s.standings[0].value : 0;
    const prizes = c.prizes || [];
    return html`<div class="stack">
      <div class="rs-card cw-race"><div class="cw-race-h"><b>${whenText(c, s.state, s.today)}</b>${statusPill(STATE[s.state].label, STATE[s.state].tone)}</div>
        <p>${metricLabel(c.metric)}, ${dateShort(c.start_on)} to ${dateShort(c.end_on)}</p>${c.note ? html`<p>${c.note}</p>` : ""}
        ${prizes.length ? html`<dl class="cw-prizes">${prizes.map((p, i) => html`<div><dt>${ORD[i]}</dt><dd>${p}</dd></div>`)}</dl>` : ""}</div>
      ${sectionLabel(s.state === "done" ? "Final standings" : "Standings")}
      ${s.standings.length ? html`<ol class="rs-card cw-stand">${s.standings.map((p) => html`<li ${attrs({ class: p.me ? "me" : null, style: tint(p.color) })}><span class="cw-pl num">${String(p.place)}</span>
        <span class="cw-nm">${p.name}${p.me ? " (you)" : ""}</span>${p.value === undefined ? "" : html`<b class="num">${s.dollars ? money(p.value).replace(/\.00$/, "") : String(p.value)}</b>`}
        ${p.value === undefined ? "" : html`<span class="cw-bar" aria-hidden="true"><i ${attrs({ style: `width:${Math.max(3, Math.round((p.value / top) * 100))}%` })}></i></span>`}</li>`)}</ol>`
      : html`<div class="rs-card"><p class="rs-empty">${s.state === "soon" ? "It hasn't started yet." : "No one is on the board yet."}</p></div>`}</div>`;
  },
};
async function del(ctx) {
  if (!(await confirmSheet("Delete this contest? Nobody's sales change.", { title: "Delete", yes: "Delete", danger: true }))) return;
  try { await ctx.api(`/contests/${enc(ctx.state.contest.id)}`, { method: "DELETE" }); toast("Deleted"); ctx.go("/contests", { replace: true }); }
  catch (err) { toast(err.message || "That didn't delete.", { bad: true }); }
}
