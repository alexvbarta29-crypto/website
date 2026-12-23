// Teams: who races together in a contest "by team". Someone on no team
// races alone.

import { html, attrs, listCard, listRow, sheet, toast } from "../../core/ui.js";
import { field, readForm, showError, clearErrors, busy } from "../../core/forms.js";
import { ensureStyles } from "./kit.js";

const save = async (ctx, teams) => { const r = await ctx.api("/teams", { method: "PUT", body: { teams } }); ctx.state.teams = r.data.teams; ctx.rerender(); };
function editor(ctx, i) {
  const s = ctx.state, t = i === null ? { member_ids: [] } : s.teams[i];
  const taken = new Map(s.teams.flatMap((x, j) => (j === i ? [] : x.member_ids.map((m) => [m, x.name]))));
  const sh = sheet({
    title: i === null ? "New team" : t.name,
    body: html`<form class="form" data-team novalidate><div class="err" data-form-err hidden></div>
      ${field({ label: "Name", name: "name", value: t.name || "", maxlength: 40, placeholder: "The Squeegees", autocomplete: "off" })}
      <fieldset class="field cw-set"><legend>Who's on it</legend>${s.people.map((p) => html`<label class="check"><input type="checkbox" ${attrs({ "data-member": p.uid, checked: t.member_ids.includes(p.uid), disabled: taken.has(p.uid) })}><span>${p.name}${taken.has(p.uid) ? ` (on ${taken.get(p.uid)})` : ""}</span></label>`)}</fieldset>
      <button type="submit" class="btn primary block">Save</button>
      ${i === null ? "" : html`<button type="button" class="btn block danger" data-drop>Delete the team</button>`}</form>`,
    events: {
      "submit [data-team]": async (e, form) => {
        e.preventDefault();
        clearErrors(form);
        const name = readForm(form).name;
        if (!name) { showError(form, { field: "name", message: "Name the team." }); return; }
        const next = { ...(t.key ? { key: t.key } : {}), ...(t.color ? { color: t.color } : {}), name, member_ids: [...form.querySelectorAll("[data-member]:checked")].map((x) => x.dataset.member) };
        const btn = form.querySelector("[type=submit]");
        busy(btn, true);
        try { await save(ctx, i === null ? [...s.teams, next] : s.teams.map((x, j) => (j === i ? next : x))); sh.close(); toast("Saved"); } catch (err) { busy(btn, false); showError(form, err); }
      },
      "click [data-drop]": async (e, el) => { busy(el, true); try { await save(ctx, s.teams.filter((_, j) => j !== i)); sh.close(); toast("Deleted"); } catch (err) { busy(el, false); toast(err.message || "That didn't delete.", { bad: true }); } },
    },
  });
}
export default {
  title: "Teams",
  async load(params, ctx) { ensureStyles(); return (await ctx.api("/teams", { cache: false })).data; },
  action: (s, ctx) => ({ label: "New team", run: () => editor(ctx, null) }),
  render(s) {
    const name = new Map(s.people.map((p) => [p.uid, p.name]));
    return html`<div class="stack">${listCard(s.teams.map((t, i) => listRow({ title: t.name, sub: t.member_ids.map((m) => name.get(m)).filter(Boolean).join(", ") || "No one yet", data: { "team-i": i } })), { label: "Teams", empty: { icon: "team", title: "No teams yet", text: "Make two or more, then start a contest where teams race.", action: { label: "New team", data: { "team-new": true } } } })}</div>`;
  },
  events: { "click [data-team-i]": (e, el, ctx) => editor(ctx, Number(el.dataset.teamI)), "click [data-team-new]": (e, el, ctx) => editor(ctx, null) },
};
