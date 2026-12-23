// "Supplies used" on a visit: tap what went into the job. Each one comes
// off the shop's count and is kept with the visit.

import { html, sheet, toast, listRow, render } from "../../core/ui.js";
import { ensureStyles, cid, enc } from "./kit.js";

const body = (rows, used) => (rows.length ? html`<p class="muted small">Tap one each time you use it.</p>${rows.map((g, i) => listRow({ title: g.name, sub: g.left ? `${g.left} left` : "None left", pill: used.get(g.key) ? { label: `${used.get(g.key)} used`, tone: "green" } : null, data: { "use-i": i } }))}` : html`<p class="muted">No supplies are listed yet. The office adds them under Truck &amp; Shop.</p>`);
export default {
  async run(data, ctx) {
    ensureStyles();
    let rows;
    try { rows = (await ctx.api("/gear", { cache: false })).data.filter((g) => g.kind === "supply"); } catch (err) { toast(err.message || "That didn't load.", { bad: true }); return; }
    const used = new Map();
    let going = false;
    const sh = sheet({
      title: "Supplies used", body: html`<div data-supplies>${body(rows, used)}</div>`,
      events: {
        "click [data-use-i]": async (e, el) => {
          const g = rows[Number(el.dataset.useI)];
          if (!g || going) return;
          if (!g.left) { toast("None left.", { bad: true }); return; }
          going = true;
          try {
            await ctx.api(`/gear/${enc(g.key)}/take`, { method: "POST", body: { n: 1, visit_id: data.visit.id, client_id: cid() } });
            g.left -= 1;
            used.set(g.key, (used.get(g.key) || 0) + 1);
            render(sh.el.querySelector("[data-supplies]"), body(rows, used));
          } catch (err) { toast(err.message || "That didn't count.", { bad: true }); }
          going = false;
        },
      },
    });
  },
};
