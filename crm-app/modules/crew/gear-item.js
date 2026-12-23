// One item: how many are here, who has the rest, take some, return some,
// and (the office) mark it serviced.

import { html, attrs, toast, statGrid, listCard, listRow, sectionLabel, confirmSheet } from "../../core/ui.js";
import { dateShort, dateYear, money, localDate } from "../../core/format.js";
import { field, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, enc } from "./kit.js";

async function send(ctx, form, path, body, ok) {
  clearErrors(form);
  const btn = form.querySelector("[type=submit]");
  busy(btn, true);
  try { await ctx.api(`/gear/${enc(ctx.state.item.id)}/${path}`, { method: "POST", body }); toast(ok); ctx.refresh(); }
  catch (err) { busy(btn, false); showError(form, err); }
}

export default {
  title: (s) => (s && s.item ? s.item.name : "Item"),
  async load(params, ctx) { ensureStyles(); const r = await ctx.api(`/gear/${enc(params.id)}`, { cache: false }); return { ...r.data }; },
  more: (s, ctx) => (s && s.item && ctx.can("crew:manage") ? [[{ label: "Edit", icon: "edit", href: `#/gear/${enc(s.item.id)}/edit` }, { label: "Delete the item", icon: "trash", danger: true, run: () => del(ctx) }]] : []),
  render(s, ctx) {
    const g = s.item, supply = g.kind === "supply", mine = s.holders.find((h) => h.mine);
    const due = g.service_on && g.service_on <= s.today;
    return html`<div class="stack">
      ${statGrid([{ label: supply ? "Left" : "Here", value: String(g.left) }, supply ? null : { label: "Owned", value: String(g.have) }, g.low_at !== undefined && g.low_at !== null ? { label: "Low at", value: String(g.low_at) } : null, g.cost_cents ? { label: "Each costs", value: money(g.cost_cents) } : null].filter(Boolean), { label: g.name })}
      ${g.note ? html`<p class="cw-about">${g.note}</p>` : ""}
      ${g.left > 0 ? html`<form class="form rs-card cw-act" data-take novalidate><div class="err" data-form-err hidden></div>
        ${field({ label: supply ? "How many are you using?" : "How many are you taking?", name: "n", value: "1", inputmode: "numeric", autocomplete: "off" })}
        ${supply ? "" : field({ label: "Where it's going (optional)", name: "note", maxlength: 200, autocomplete: "off" })}
        <button type="submit" class="btn primary block">${supply ? "Use from the shop" : "Take it"}</button></form>` : html`<p class="rs-empty">${supply ? "None left. Time to buy more." : "All of them are out."}</p>`}
      ${mine ? html`<form class="form rs-card cw-act" data-return novalidate><div class="err" data-form-err hidden></div>
        ${field({ label: `You have ${mine.n}. How many are back?`, name: "n", value: String(mine.n), inputmode: "numeric", autocomplete: "off" })}
        <button type="submit" class="btn block">Return</button></form>` : ""}
      ${supply ? "" : html`${sectionLabel("Who has it")}${listCard(s.holders.map((h) => listRow({ title: h.mine ? "You" : h.who, sub: [`${h.n} since ${dateShort(localDate(new Date(h.at)))}`, h.note].filter(Boolean).join(" · "),
        action: !h.mine && ctx.can("crew:manage") ? { icon: "undo", label: `Return what ${h.who} has`, data: { back: h.uid, n: h.n, who: h.who } } : null })), { label: "Who has it", empty: "All here." })}`}
      ${g.service_on || g.serviced_on || ctx.can("crew:manage") ? html`${sectionLabel("Service")}<div class="rs-card cw-act">
        <p ${attrs({ class: due ? "cw-due" : "" })}>${g.service_on ? `${due ? "Was due" : "Next"} ${dateYear(g.service_on)}` : "No service day set"}${g.serviced_on ? `. Last done ${dateYear(g.serviced_on)}.` : "."}</p>
        ${ctx.can("crew:manage") ? html`<form class="form" data-serviced novalidate><div class="err" data-form-err hidden></div>${field({ label: "Done today. Next one (optional)", name: "next_on", type: "date" })}<button type="submit" class="btn block">Mark serviced</button></form>` : ""}</div>` : ""}</div>`;
  },
  events: {
    "submit [data-take]": (e, form, ctx) => { e.preventDefault(); const v = readForm(form); send(ctx, form, "take", { n: Number(v.n), note: v.note || undefined }, ctx.state.item.kind === "supply" ? "Counted" : "It's yours"); },
    "submit [data-return]": (e, form, ctx) => { e.preventDefault(); send(ctx, form, "return", { n: Number(readForm(form).n) }, "Returned"); },
    "submit [data-serviced]": (e, form, ctx) => { e.preventDefault(); send(ctx, form, "serviced", { next_on: readForm(form).next_on || null }, "Marked serviced"); },
    "click [data-back]": async (e, el, ctx) => {
      const { back, n, who } = el.dataset;
      if (!(await confirmSheet(`Mark all ${n} that ${who} has as returned?`, { title: "Return", yes: "Returned" }))) return;
      try { await ctx.api(`/gear/${enc(ctx.state.item.id)}/return`, { method: "POST", body: { n: Number(n), uid: back } }); toast("Returned"); ctx.refresh(); }
      catch (err) { toast(err.message || "That didn't work.", { bad: true }); }
    },
  },
};
async function del(ctx) {
  if (!(await confirmSheet("Delete this item?", { title: "Delete", yes: "Delete", danger: true }))) return;
  try { await ctx.api(`/gear/${enc(ctx.state.item.id)}`, { method: "DELETE" }); toast("Deleted"); ctx.go("/gear", { replace: true }); }
  catch (err) { toast(err.message || "That didn't delete.", { bad: true }); }
}
