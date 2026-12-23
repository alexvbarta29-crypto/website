// A room, new or changed: its name, what it's for, who's in it, and whether
// only the office writes there.

import { html, attrs, toast } from "../../core/ui.js";
import { field, checkbox, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles, cid, enc } from "./kit.js";

export default {
  title: (s) => (s && s.room ? "Room settings" : "New room"),
  async load(params, ctx) {
    ensureStyles();
    if (!params.id) return { room: null, team: (await ctx.api("/chat/rooms", { cache: false })).data.team, client_id: cid() };
    const { data } = await ctx.api(`/chat/rooms/${enc(params.id)}`, { cache: false });
    return { room: data.room, team: data.team };
  },
  render(s) {
    const r = s.room || {};
    const inRoom = new Set(r.member_ids || []);
    return html`<div class="rs-page"><form class="form" data-room novalidate>
      <div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: r.name || "", maxlength: 40, placeholder: "Whole crew", autocomplete: "off" })}
      ${field({ label: "What it's for", name: "about", value: r.about || "", maxlength: 160, autocomplete: "off" })}
      ${checkbox({ label: "Only the office writes here (everyone reads)", name: "office_only", checked: !!r.office_only })}
      ${checkbox({ label: "Only the people picked below can open it", name: "locked", checked: !!r.locked })}
      <fieldset class="field cw-people"><legend>People</legend>${s.team.map((p) => html`<label class="check"><input type="checkbox" ${attrs({ "data-person": p.uid, checked: inRoom.has(p.uid) })}><span>${p.name}</span></label>`)}
        <small>The office can open every room.</small></fieldset>
      <button type="submit" class="btn primary block">${s.room ? "Save" : "Make the room"}</button></form></div>`;
  },
  events: {
    "submit [data-room]": async (e, form, ctx) => {
      e.preventDefault();
      clearErrors(form);
      const s = ctx.state, v = readForm(form);
      if (!v.name) { showError(form, { field: "name", message: "Name the room." }); return; }
      const body = { name: v.name, about: v.about, office_only: v.office_only, locked: v.locked, member_ids: [...form.querySelectorAll("[data-person]:checked")].map((x) => x.dataset.person) };
      const btn = form.querySelector("[type=submit]");
      busy(btn, true);
      try {
        const r = s.room ? await ctx.api(`/chat/rooms/${enc(s.room.id)}`, { method: "PATCH", body }) : await ctx.api("/chat/rooms", { method: "POST", body: { ...body, client_id: s.client_id } });
        toast(s.room ? "Saved" : "Room made");
        ctx.go(`/chat/${enc(r.data.room.id)}`, { replace: true });
      } catch (err) { busy(btn, false); showError(form, err); }
    },
  },
};
