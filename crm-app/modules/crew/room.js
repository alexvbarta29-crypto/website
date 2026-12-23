// One room: the notes with their writer's color down the side, a day line
// between days, and the box to write in. New notes arrive by themselves
// every 12 seconds while the room is open and on screen. A tap on your own
// note (any note, for the office) offers to remove it.

import { html, attrs, render, toast, confirmSheet, icon, sheet } from "../../core/ui.js";
import { dateShort, time, localDate } from "../../core/format.js";
import { ensureStyles, cid, enc, tint } from "./kit.js";

const EVERY_MS = 12000;
export const REACTIONS = [["yes", "👍", "Yes"], ["love", "❤️", "Love it"], ["ha", "😂", "Funny"], ["done", "✅", "Done"], ["eyes", "👀", "Looking"]];
const faceOf = (k) => (REACTIONS.find(([x]) => x === k) || [k, ""])[1];
let timer = null;

export function notesHtml(notes) {
  let day = "", who = "";
  return html`${notes.map((n) => {
    const d = localDate(new Date(n.at));
    const newDay = d !== day, same = !newDay && who === n.who;
    day = d; who = n.who;
    return html`${newDay ? html`<li class="cw-day"><span>${dateShort(d)}</span></li>` : ""}<li ${attrs({ class: "cw-note" + (n.mine ? " mine" : "") + (same ? " same" : ""), style: tint(n.color) })}>
      ${same ? "" : html`<span class="cw-by"><b>${n.mine ? "You" : n.who}</b> ${time(n.at)}</span>`}
      <button type="button" class="cw-body" ${attrs({ "data-react-to": n.key, "aria-label": `${n.body}. React` })}>${n.body}</button>${n.can_remove ? html`<button type="button" class="cw-x" ${attrs({ "data-remove": n.key, "aria-label": "Remove this note" })}>${icon("close")}</button>` : ""}${(n.said || []).length ? html`<span class="cw-said">${n.said.map((r) => html`<button type="button" ${attrs({ class: "cw-re" + (r.mine ? " mine" : ""), "data-re": n.key, "data-with": r.with, "aria-pressed": String(!!r.mine), "aria-label": `${labelFor(r.with)}: ${r.who}` })}>${faceOf(r.with)} <b>${r.n}</b></button>`)}</span>` : ""}</li>`;
  })}`;
}
const labelFor = (k) => (REACTIONS.find(([x]) => x === k) || [k, "", k])[2];
const toEnd = () => { if (typeof window !== "undefined") window.scrollTo(0, document.documentElement.scrollHeight); };
const get = (ctx, id) => ctx.api(`/chat/rooms/${enc(id)}`, { cache: false }).then((r) => r.data);
async function freshen(el, ctx, { end = false } = {}) {
  const s = ctx.state;
  const d = await get(ctx, s.room.id);
  const last = (x) => x.length + ":" + (x.length ? x[x.length - 1].key : "") + ":" + x.map((n) => (n.said || []).map((r) => r.with + r.n + r.mine).join()).join("|");
  if (last(d.notes) === last(s.notes)) return;
  const low = end || window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 160;
  s.notes = d.notes;
  const box = el.querySelector("[data-notes]");
  if (box) render(box, notesHtml(s.notes));
  const none = el.querySelector("[data-none]");
  if (none) none.hidden = s.notes.length > 0;
  if (low) toEnd();
}

async function say(ctx, page, key, w) {
  try { await ctx.api(`/chat/rooms/${enc(ctx.state.room.id)}/notes/${enc(key)}/react`, { method: "POST", body: { with: w } }); await freshen(page, ctx); }
  catch (err) { toast(err.message || "That didn't work.", { bad: true }); }
}

export default {
  title: (s) => (s && s.room ? s.room.name : "Room"),
  async load(params, ctx) { ensureStyles(); return { ...(await get(ctx, params.id)), client_id: cid() }; },
  more: (s) => (s && s.can_manage ? [[{ label: "Room settings", icon: "gear", href: `#/chat/${enc(s.room.id)}/edit` }]] : []),
  mount(el, s, ctx) {
    clearInterval(timer);
    toEnd();
    timer = setInterval(() => { if (!document.hidden) freshen(el, ctx).catch(() => {}); }, EVERY_MS);
  },
  unmount() { clearInterval(timer); timer = null; },
  render(s) {
    return html`<div class="stack cw-room">
      ${s.room.about ? html`<p class="cw-about">${s.room.about}</p>` : ""}
      <p class="rs-empty" data-none ${attrs({ hidden: s.notes.length > 0 })}>Nothing here yet. Write the first note.</p>
      <ol class="cw-notes" data-notes aria-label="Notes">${notesHtml(s.notes)}</ol>
      ${s.can_write ? html`<form class="cw-write" data-write><label class="sr" for="cw-body">Your note</label>
        <textarea id="cw-body" name="body" rows="1" maxlength="2000" ${attrs({ placeholder: s.room.direct ? `Write to ${String(s.room.name).split(" ")[0]}` : "Write to the crew" })}></textarea>
        <button type="submit" class="btn primary">Send</button></form><p class="foot-note">${s.room.direct ? "Only the two of you see this in the CRM." : "@ and a first name puts it in their notifications. @all tells everyone here."}</p>`
      : html`<p class="foot-note">Only the office writes in this room.</p>`}</div>`;
  },
  events: {
    "submit [data-write]": async (e, form, ctx) => {
      e.preventDefault();
      const s = ctx.state, box = form.elements.body, body = box.value.trim(), btn = form.querySelector("[type=submit]");
      if (!body || btn.disabled) return;
      btn.disabled = true;
      try {
        await ctx.api(`/chat/rooms/${enc(s.room.id)}/notes`, { method: "POST", body: { client_id: s.client_id, body } });
        s.client_id = cid();
        box.value = "";
        await freshen(form.closest(".cw-room"), ctx, { end: true });
      } catch (err) { toast(err.message || "That didn't send. Try again.", { bad: true }); }
      btn.disabled = false;
      box.focus();
    },
    "click [data-react-to]": (e, el, ctx) => {
      const key = el.dataset.reactTo, page = el.closest(".cw-room");
      const sh = sheet({ title: "React", body: html`<div class="cw-faces">${REACTIONS.map(([k, face, l]) => html`<button type="button" ${attrs({ "data-face": k, "aria-label": l })}>${face}</button>`)}</div>`, events: { "click [data-face]": (ev, b) => { sh.close(); say(ctx, page, key, b.dataset.face); } } });
    },
    "click [data-re]": (e, el, ctx) => say(ctx, el.closest(".cw-room"), el.dataset.re, el.dataset.with),
    "click [data-remove]": async (e, el, ctx) => {
      if (!(await confirmSheet("Remove this note for everyone?", { title: "Remove", yes: "Remove", danger: true }))) return;
      const page = el.closest(".cw-room");
      try { await ctx.api(`/chat/rooms/${enc(ctx.state.room.id)}/notes/${enc(el.dataset.remove)}`, { method: "DELETE" }); await freshen(page, ctx); }
      catch (err) { toast(err.message || "That didn't work.", { bad: true }); }
    },
  },
};
