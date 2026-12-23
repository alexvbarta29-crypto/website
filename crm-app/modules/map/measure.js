// Measure: tap points on the map. Two or more give the feet along the line
// (a gutter run, a roofline for lights); three or more also give the square
// feet inside. A satellite picture is flat and a little soft, so it's a
// good guess for a price, not a tape measure.

import { html, attrs, render, toast, copyText, statGrid } from "../../core/ui.js";
import * as mv from "./mapview.js";
import { ensureStyles } from "./kit.js";

const FT = 3.28084, R = 6371008.8, rad = (d) => (d * Math.PI) / 180;
// Feet between two [lng, lat] points, along a line of them, and the square feet inside a ring (pure).
export function feetBetween(a, b) {
  const h = Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * FT;
}
export const feetAlong = (pts, closed = false) => pts.reduce((s, p, i) => (i ? s + feetBetween(pts[i - 1], p) : s), 0) + (closed && pts.length > 2 ? feetBetween(pts[pts.length - 1], pts[0]) : 0);
export function squareFeet(pts) {
  if (pts.length < 3) return 0;
  const [x0, y0] = pts[0], k = Math.cos(rad(y0));
  const xy = pts.map(([x, y]) => [rad(x - x0) * R * k * FT, rad(y - y0) * R * FT]);
  return Math.abs(xy.reduce((s, [x, y], i) => { const [u, v] = xy[(i + 1) % xy.length]; return s + x * v - u * y; }, 0)) / 2;
}
const n = (x) => Math.round(x).toLocaleString("en-US");
let M = null;
const stop = () => { if (M && M.map) M.map.remove(); M = null; };
function paint() {
  if (!M) return;
  const p = M.pts, box = M.el.querySelector("[data-ms-out]");
  if (box) render(box, out(p));
  if (M.map) M.map.setData("draw", mv.collection([p.length > 1 ? mv.line(p.length > 2 ? [...p, p[0]] : p) : null, ...p.map((x) => mv.point(x[0], x[1]))]));
}
const out = (p) => html`${statGrid([{ label: "Along the line", value: `${n(feetAlong(p))} ft` }, { label: "All the way around", value: p.length > 2 ? `${n(feetAlong(p, true))} ft` : "-" }, { label: "Inside", value: p.length > 2 ? `${n(squareFeet(p))} sq ft` : "-" }], { label: "Measured" })}
  <div class="mp-ms-acts"><button type="button" class="btn" data-ms="undo" ${attrs({ disabled: !p.length })}>Undo</button><button type="button" class="btn" data-ms="clear" ${attrs({ disabled: !p.length })}>Clear</button><button type="button" class="btn primary" data-ms="copy" ${attrs({ disabled: p.length < 2 })}>Copy</button></div>`;

export default {
  title: "Measure",
  async load(params, ctx) { ensureStyles(); const r = await ctx.api("/map/knock"); return { sources: r.data.sources, center: r.data.center }; },
  render: (s) => html`<div class="stack mp-measure"><p class="rs-empty mp-ms-tip">Find the house, then tap its corners.</p>
    <div class="mp-ms-bar"><button type="button" class="btn" data-ms="here">Where I am</button>${s.sources && s.sources.aerial ? html`<button type="button" class="btn" data-ms="aerial" aria-pressed="true">Satellite</button>` : ""}</div>
    <div class="mp-ms-map rs-card" data-ms-map role="application" aria-label="Map to measure on"></div><div data-ms-out>${out([])}</div>
    <p class="foot-note">A picture from above is flat: a steep roof is bigger than it looks. Good for a price, not for cutting.</p></div>`,
  async mount(el, s) {
    stop();
    M = { el, pts: [], map: null, aerial: true };
    const mine = M;
    try {
      const m = await mv.createMap(el.querySelector("[data-ms-map]"), { sources: s.sources, center: s.center, zoom: 17, aerial: true });
      if (M !== mine) { m.remove(); return; }
      M.map = m;
      m.onTap(({ lng, lat }) => { if (M !== mine || M.pts.length >= 60) return; M.pts.push([lng, lat]); paint(); });
    } catch (err) { toast(err.message || "The map didn't load.", { bad: true }); }
  },
  unmount: stop,
  events: {
    "click [data-ms]": async (e, el) => {
      if (!M) return;
      const k = el.dataset.ms;
      if (k === "undo") M.pts.pop();
      else if (k === "clear") M.pts = [];
      else if (k === "aerial") { M.aerial = !M.aerial; el.setAttribute("aria-pressed", String(M.aerial)); if (M.map) M.map.setAerial(M.aerial); return; }
      else if (k === "here") { const at = await mv.locateOnce(); if (!at || at.denied) toast("Your phone didn't share where you are.", { bad: true }); else if (M && M.map) M.map.flyTo([at.lng, at.lat], 18.5); return; }
      else if (k === "copy") { const p = M.pts; toast((await copyText(p.length > 2 ? `${n(feetAlong(p, true))} ft around, ${n(squareFeet(p))} sq ft` : `${n(feetAlong(p))} ft`)) === false ? "That didn't copy." : "Copied"); return; }
      paint();
    },
  },
};
