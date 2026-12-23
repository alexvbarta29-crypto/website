// Fill a Day: past customers near the work already on a day, nearest first.
// Text opens that one person's conversation; nothing is sent from here.

import { html, attrs, listCard, listRow, emptyCard } from "../../core/ui.js";
import { dateLong, dateYear, plural } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";

const MILES = [1, 2, 3, 5, 10];
export default {
  title: "Fill a Day",
  async load(params, ctx) {
    ensureStyles();
    const miles = ctx.keep.miles || 3;
    const q = new URLSearchParams({ miles: String(miles), ...(ctx.keep.date ? { date: ctx.keep.date } : {}) });
    const r = await ctx.api(`/fill-day?${q}`, { cache: false });
    return { rows: r.data, ...r.meta };
  },
  render(s) {
    const head = !s.visits ? "Nothing is booked this day yet, so there's no neighborhood to fill in." : !s.mapped ? `${plural(s.visits, "visit")} booked, but none has a map point yet.` : `${plural(s.visits, "visit")} booked. ${s.found ? `${plural(s.found, "past customer")} within ${plural(s.miles, "mile")} and not booked.` : `No past customers within ${plural(s.miles, "mile")}. Try a wider circle.`}`;
    return html`<div class="stack"><div class="rc-bar">
        <label class="field"><span>Day</span><input type="date" data-fill-date ${attrs({ value: s.date, min: s.today })}></label>
        <label class="field"><span>Within</span><select data-fill-miles>${MILES.map((m) => html`<option ${attrs({ value: m, selected: m === s.miles })}>${plural(m, "mile")}</option>`)}</select></label></div>
      <p class="rc-say"><b>${dateLong(s.date)}.</b> ${head}</p>
      ${s.rows.length ? listCard(s.rows.map((c) => listRow({ title: c.name, sub: [`${c.miles} mi from ${c.near}`, c.address, c.last_on ? `last visit ${dateYear(c.last_on)}` : null].filter(Boolean).join(" · "), href: "#/contacts/" + enc(c.id),
        action: { icon: "text", label: `Text ${c.name}`, href: "#/inbox/" + enc(c.id) } })), { label: "People nearby" }) : s.mapped ? "" : emptyCard({ icon: "map", title: "No one to show", text: "Pick a day that has work on it." })}
      ${s.rows.length ? html`<p class="foot-note">Leaves out anyone booked from today on, paused, or who said STOP. Read their conversation first, then write it like you know them.</p>` : ""}</div>`;
  },
  events: {
    "change [data-fill-date]": (e, el, ctx) => { if (el.value) { ctx.keep.date = el.value; ctx.refresh(); } },
    "change [data-fill-miles]": (e, el, ctx) => { ctx.keep.miles = Number(el.value); ctx.refresh(); },
  },
};
