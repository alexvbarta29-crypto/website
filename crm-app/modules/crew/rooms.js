// Crew Chat: the rooms you're in, the latest first; an unread one is bold
// with a dot. Only the team sees any of it.

import { html, listCard, listRow, sectionLabel, toast } from "../../core/ui.js";
import { pickFrom } from "../../core/pickers.js";
import { ago } from "../../core/format.js";
import { ensureStyles, enc } from "./kit.js";

export default {
  title: "Crew Chat",
  async load(params, ctx) { ensureStyles(); return (await ctx.api("/chat/rooms", { cache: false })).data; },
  action: (s, ctx) => (ctx.can("crew:manage") ? { label: "New room", run: () => ctx.go("/chat/new") } : null),
  render(s, ctx) {
    const row = (r) => listRow({ title: r.name, sub: r.last_at ? `${r.last_name ? r.last_name + ": " : ""}${r.last_text} · ${ago(r.last_at)}` : "Nothing written yet", pill: r.unread ? { label: "New", tone: "red" } : null, href: "#/chat/" + enc(r.key) });
    const two = s.rooms.filter((r) => r.direct);
    return html`<div class="stack cw-rooms">${sectionLabel("Rooms")}${listCard(s.rooms.filter((r) => !r.direct).map((r) => listRow({
      title: r.name,
      sub: r.last_at ? `${r.last_name ? r.last_name + ": " : ""}${r.last_text} · ${ago(r.last_at)}` : r.about || "Nothing written yet",
      tag: r.locked ? "Picked people" : r.office_only ? "Notices" : null,
      pill: r.unread ? { label: "New", tone: "red" } : null, href: "#/chat/" + enc(r.key),
    })), { label: "Rooms", empty: { icon: "chat", title: "No rooms yet", text: ctx.can("crew:manage") ? "Start with one for the whole crew." : "The office sets up the rooms.", action: ctx.can("crew:manage") ? { label: "New room", href: "#/chat/new" } : null } })}
      ${sectionLabel("One to one")}${listCard(two.map(row), { label: "One to one", empty: "Write to one person. Only the two of you see it." })}
      <button type="button" class="btn block" data-direct>Write to someone</button>
      <p class="foot-note">Only the team sees Crew Chat. Nothing here is texted to a customer.</p></div>`;
  },
  events: {
    "click [data-direct]": async (e, el, ctx) => {
      const me = (ctx.user || {}).id;
      const uid = await pickFrom({ title: "Write to", items: ctx.state.team.filter((p) => p.uid !== me).map((p) => ({ value: p.uid, label: p.name })) });
      if (!uid) return;
      try { const r = await ctx.api("/chat/direct", { method: "POST", body: { uid: uid.value || uid } }); ctx.go("/chat/" + enc(r.data.key)); } catch (err) { toast(err.message || "That didn't open.", { bad: true }); }
    },
  },
};
