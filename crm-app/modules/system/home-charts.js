// Home's charts, drawn in the CRM itself: the top's line for Revenue and ARR
// (moneyLine: Flyra's line of Nov 15; Dec 24, ARR's bars by month became the
// same smooth line) and Rotor's Money chart (pairChart, Reports uses it):
// Collected in coral and Scheduled in grey per day of
// a week or a month, smooth lines (monotone: a day of $0 never dips under
// the baseline), a dashed grid, $ ticks at the left, a few dates under it
// that never collide, a readout on tap. Labels in ink, never in a series
// color. Every value is also in a table for screen readers (srTable).
// Drawn at the element's own size (its CSS height, else spec.height) and
// again whenever that changes (a ResizeObserver), so text never scales.

import { html, render } from "../../core/ui.js";

// 0 and up to three (or `most`) clean steps (1, 2, 2.5 or 5 × 10^k) whose top is the
// least headroom over the data: 22,700 → 0, 10K, 20K, 30K; 16 → 0, 10, 20.
export function ticks(max, { whole = false, most = 3 } = {}) {
  if (!(max > 0)) return [0, 1, 2];
  let best = null;
  for (const least of [2, 1]) {
    for (let k = Math.floor(Math.log10(max)) - 2; k <= Math.floor(Math.log10(max)) + 1; k++) {
      for (const m of [1, 2, 2.5, 5]) {
        const step = m * 10 ** k;
        if (whole && !Number.isInteger(step)) continue;
        const n = Math.ceil(max / step - 1e-9);
        if (n < least || n > most) continue;
        if (!best || n * step < best.top || (n * step === best.top && n > best.n)) best = { step, n, top: n * step };
      }
    }
    if (best) break;
  }
  return Array.from({ length: best.n + 1 }, (_, i) => Math.round(best.step * i * 1000) / 1000);
}

const fix = (n) => Math.round(n * 10) / 10;

// A smooth path through points (monotone cubic: it never overshoots, so a
// day of $0 never dips below the baseline).
export function smoothPath(pts) {
  if (!pts.length) return "";
  if (pts.length === 1) return `M${fix(pts[0][0])},${fix(pts[0][1])}`;
  const n = pts.length;
  const dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1); }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  let d = `M${fix(pts[0][0])},${fix(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${fix(pts[i][0] + h)},${fix(pts[i][1] + h * t[i])} ${fix(pts[i + 1][0] - h)},${fix(pts[i + 1][1] - h * t[i + 1])} ${fix(pts[i + 1][0])},${fix(pts[i + 1][1])}`;
  }
  return d;
}

// Rotor's Money chart: the period's days across, Collected (coral) and
// Scheduled (grey) as smooth lines on one $ scale, a dashed grid both ways,
// the $ ticks at the left, a date every few days (Nov 1, Nov 7, Nov 13, ...),
// a dot on each line and a readout for the day under a tap, a drag, the
// pointer or the arrow keys (today's, or the latest, to start with).
//
//   const c = pairChart(el, { keys, label(i), series: [{ cls, dot, values, join? }], axis, onRead(i), start?, height? })
//   c.destroy()
//
// keys: the period's days (YYYY-MM-DD); values: one per key, null where a
// series has no point. A null breaks a line, unless the series is `join`
// (Rotor's weekly points: drawn through the days that have one).
// onRead(i) fills the readout for day i (the caller's words).
export function pairChart(el, spec) {
  const keys = spec.keys || [];
  const n = keys.length;
  const series = (spec.series || []).map((x) => ({ ...x, values: x.values || [] }));
  const val = (s, i) => (s.values[i] === null || s.values[i] === undefined ? null : Number(s.values[i]));
  const any = (i) => i >= 0 && i < n && series.some((s) => val(s, i) !== null);
  const filled = keys.map((_, i) => i).filter(any);
  const start = spec.start ? keys.indexOf(spec.start) : -1;
  // today's day, else the latest point on or before it (a weekly point's week), else the latest
  const before = spec.start ? filled.filter((i) => keys[i] <= spec.start) : [];
  let sel = any(start) ? start : before.length ? before[before.length - 1] : filled.length ? filled[filled.length - 1] : -1;
  let width = 0, height = 0, geo = null;

  function draw() {
    const W = Math.max(160, Math.floor(el.clientWidth));
    width = el.clientWidth;
    height = el.clientHeight;
    const H = Math.max(110, Math.floor(el.clientHeight) || spec.height || 180);
    const top = 8, band = 26;
    const max = Math.max(0, ...series.flatMap((s) => s.values.map((_, i) => val(s, i) || 0)));
    const tk = ticks(max, { most: 4 });
    const top1 = tk[tk.length - 1];
    const gutter = Math.max(...tk.map((v) => spec.axis(v).length)) * 6.6 + 12;
    const x0 = gutter, x1 = W - 6, y1 = H - band;
    const x = (i) => (n <= 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1));
    const y = (v) => y1 - (Math.max(0, v || 0) / top1) * (y1 - top);
    const paths = series.map((s) => {
      const runs = [];
      let cur = [];
      for (let i = 0; i < n; i++) {
        const v = val(s, i);
        if (v !== null) cur.push([x(i), y(v)]);
        else if (!s.join && cur.length) { runs.push(cur); cur = []; }
      }
      if (cur.length) runs.push(cur);
      return { cls: s.cls, d: runs.map((p) => smoothPath(p)).join("") };
    });
    // a date every 6 days on a month (Rotor's Nov 1, 7, 13, 19, 25), every day or every other on a week
    let every = n > 14 ? 6 : 1;
    while (n > 1 && ((x1 - x0) / (n - 1)) * every < 46) every++;
    const marks = keys.map((_, i) => i).filter((i) => i % every === 0);
    render(el, html`<svg class="hc-svg" width="${W}" height="${H}" viewBox="${`0 0 ${W} ${H}`}" aria-hidden="true">
      ${marks.map((i) => html`<line class="hc-vgrid" x1="${fix(x(i)) + 0.5}" x2="${fix(x(i)) + 0.5}" y1="${top}" y2="${y1}"/>`)}
      ${tk.map((v) => html`<line class="hc-grid dash" x1="${x0}" x2="${x1}" y1="${fix(y(v)) + 0.5}" y2="${fix(y(v)) + 0.5}"/>
        <text class="hc-t" x="${x0 - 8}" y="${fix(y(v) + 4)}" text-anchor="end">${spec.axis(v)}</text>`)}
      ${paths.map((p) => (p.d ? html`<path class="${p.cls}" d="${p.d}"/>` : ""))}
      <line class="hc-cross" x1="0" x2="0" y1="${top}" y2="${y1}" visibility="hidden"/>
      ${series.map((s) => html`<circle class="${`hc-dot ${s.dot || ""}`}" r="4.5" cx="0" cy="0" visibility="hidden"/>`)}
      ${marks.map((i) => html`<text class="hc-t" x="${fix(Math.min(Math.max(x(i), x0 + 16), W - 20))}" y="${H - 6}" text-anchor="middle">${spec.label(i)}</text>`)}
    </svg>`);
    geo = { x, y, x0, x1 };
  }

  function show(i) {
    if (!filled.length || !geo) return;
    sel = any(i) ? i : filled.reduce((b, j) => (b < 0 || Math.abs(j - i) < Math.abs(b - i) ? j : b), -1);
    const cx = fix(geo.x(sel));
    const cross = el.querySelector(".hc-cross");
    if (cross) { cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible"); }
    el.querySelectorAll(".hc-dot").forEach((dot, k) => {
      const v = series[k] ? val(series[k], sel) : null;
      if (v === null) { dot.setAttribute("visibility", "hidden"); return; }
      dot.setAttribute("cx", cx);
      dot.setAttribute("cy", fix(geo.y(v)));
      dot.setAttribute("visibility", "visible");
    });
    if (spec.onRead) spec.onRead(sel);
  }
  const step = (d) => { const k = filled.indexOf(sel) + d; if (k >= 0 && k < filled.length) show(filled[k]); };
  const at = (e) => {
    if (!geo) return sel;
    const px = e.clientX - el.getBoundingClientRect().left;
    return n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - geo.x0) / (geo.x1 - geo.x0)) * (n - 1))));
  };
  const onPointer = (e) => show(at(e));
  const onKey = (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "Home") { e.preventDefault(); show(filled[0]); }
    else if (e.key === "End") { e.preventDefault(); show(filled[filled.length - 1]); }
  };
  el.addEventListener("pointerdown", onPointer);
  el.addEventListener("pointermove", onPointer);
  el.addEventListener("keydown", onKey);
  draw();
  show(sel);
  const redraw = () => { if (Math.abs(el.clientWidth - width) > 1 || Math.abs(el.clientHeight - height) > 1) { draw(); show(sel); } };
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => redraw()) : null;
  if (ro) ro.observe(el);
  return {
    redraw,
    destroy() { if (ro) ro.disconnect(); el.removeEventListener("pointerdown", onPointer); el.removeEventListener("pointermove", onPointer); el.removeEventListener("keydown", onKey); },
  };
}

// Home's money line (Dec 24, the owner: "fix the ARR and the revenue line to
// be a more smooth experience. Don't do like the bars, do the line graph"):
// one smooth line for both Revenue and ARR. A curved line in Barta's red
// with a soft wash under it, the values at the left on faint grid lines, a
// dotted baseline; ARR adds the short month names under it, a small point
// per month, a deeper wash under the firm part of each month (scheduled
// ahead, done in the past: the lighter band above it is what's only
// projected, or still to do) and the line dashed and lighter after today.
// A tap, a drag, the pointer or the arrow keys put a hairline, a dot and
// the point's short value on a point and call onRead(i). Revenue reads
// nothing until it is touched (leaving it calls onRead(null)); ARR keeps a
// point picked (`sticky`: this month to start with). The line draws in
// from the left once per data (none under Reduce Motion).
//
//   const c = moneyLine(el, { keys, values, axis, tip?, labels?, initials?, firm?, now?, nowAt?, start?, sticky?, points?, onRead })
//   c.destroy()
//
// values: one per key, null where there is no point (days still ahead: the
// line stops there). labels: the names under the points (as many as fit,
// always `now`'s; `initials` instead when they can't all fit). firm: the part of each value drawn deeper. nowAt: where
// today is, in points (1.5: halfway between the second and the third);
// the line after it is dashed. tip(v, i): a point's short value over its dot.
let lines = 0;
const drawn = new Set();
// which of n names under the points show: as many as fit without touching
// (each `gap` px apart at least), counted from `anchor` (this month's)
export function xMarks(widths, slot, anchor = widths.length - 1, gap = 4) {
  const n = widths.length;
  if (!n) return [];
  const widest = Math.max(0, ...widths);
  let every = 1;
  while (every < n && slot * every < widest + gap) every++;
  const a = Math.max(0, Math.min(n - 1, anchor));
  return Array.from({ length: n }, (_, i) => i).filter((i) => (((i - a) % every) + every) % every === 0);
}
// the runs of points a line goes through (a null breaks it)
function runsOf(vals, x, y) {
  const runs = [];
  let cur = [];
  vals.forEach((v, i) => {
    if (v !== null) cur.push([x(i), y(v)]);
    else if (cur.length) { runs.push(cur); cur = []; }
  });
  if (cur.length) runs.push(cur);
  return runs;
}
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
export function moneyLine(el, spec) {
  const keys = spec.keys || [];
  const n = keys.length;
  const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const vals = (spec.values || []).map(num);
  const firm = spec.firm ? keys.map((_, i) => (vals[i] === null ? null : Math.max(0, Math.min(vals[i], num(spec.firm[i]) || 0)))) : null;
  const filled = keys.map((_, i) => i).filter((i) => vals[i] !== null);
  const labels = spec.labels || null;
  const nowI = spec.now === undefined || spec.now === null ? -1 : spec.now;
  const id = `hf-${++lines}`;
  // draws in once per data on this page (a re-render with the same numbers keeps it still)
  const sig = `${keys[0] || ""}|${keys[n - 1] || ""}|${n}|${vals.join(",")}`;
  let animate = spec.animate !== false && !drawn.has(sig) && !still();
  drawn.add(sig);
  let sel = spec.sticky && spec.start !== undefined && spec.start !== null && vals[spec.start] !== null && spec.start >= 0 ? spec.start : spec.sticky && filled.length ? filled[0] : -1;
  // `--hf-bare: 1` on the element (a phone's Home): the line alone, edge to edge, no values, lines or names
  const isBare = () => getComputedStyle(el).getPropertyValue("--hf-bare").trim() === "1";
  if (isBare()) sel = -1;
  let width = 0, height = 0, geo = null;
  function draw() {
    const bare = isBare();
    const W = Math.max(160, Math.floor(el.clientWidth));
    const H = Math.max(120, Math.floor(el.clientHeight) || 210);
    width = el.clientWidth;
    height = el.clientHeight;
    const top = bare ? 40 : 30, bottom = bare ? 6 : labels ? 30 : 14;
    const max = Math.max(0, ...filled.map((i) => vals[i]));
    const tk = ticks(max, { most: 4 });
    const top1 = (bare ? max : tk[tk.length - 1]) || 1;
    const gutter = Math.max(...tk.map((v) => spec.axis(v).length)) * 6.6 + 12;
    // (bare: the last day counted is at the right edge, the days ahead left out)
    const last = bare && filled.length ? filled[filled.length - 1] : n - 1;
    const x0 = bare ? 0 : gutter, x1 = bare ? W : W - (labels ? 12 : 6), y1 = H - bottom;
    const x = (i) => (last < 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / last);
    const y = (v) => y1 - (Math.max(0, v || 0) / top1) * (y1 - top);
    const runs = runsOf(vals, x, y);
    const line = runs.map((p) => smoothPath(p)).join("");
    const shape = (rs) => rs.filter((p) => p.length > 1).map((p) => `${smoothPath(p)}L${fix(p[p.length - 1][0])},${y1}L${fix(p[0][0])},${y1}Z`).join("");
    const area = shape(runs);
    const deep = firm ? shape(runsOf(firm, x, y)) : "";
    // today: the line after it dashed and lighter (ARR ahead); none past the last point
    const cut = spec.nowAt === undefined || spec.nowAt === null || n < 2 || spec.nowAt >= n - 1 ? null : fix(Math.max(0, x0 + ((x1 - x0) * Math.max(0, spec.nowAt)) / (n - 1)));
    const slot = n > 1 ? (x1 - x0) / (n - 1) : x1 - x0;
    // the month names that fit (11 px); where some would have to go, each month's initial instead (iOS's
    // charts: "N D J F ..."), so every month keeps its name
    let names = labels;
    let named = labels ? xMarks(labels.map((t) => labelWidth(t, 11)), slot, nowI >= 0 ? nowI : n - 1, 2) : [];
    if (labels && spec.initials && named.length < n) { names = spec.initials; named = xMarks(names.map((t) => labelWidth(t, 11)), slot, nowI >= 0 ? nowI : n - 1); }
    const cls = (base, i) => base + (i === nowI ? " now" : "");
    const lx = (i) => { const w = labelWidth(names[i], 11) / 2 + 1; return fix(Math.min(Math.max(x(i), w), W - w)); };
    render(el, html`<svg class="hf-svg" width="${W}" height="${H}" viewBox="${`0 0 ${W} ${H}`}" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-w" x1="0" y1="0" x2="0" y2="1"><stop class="hf-wash-a" offset="0"/><stop class="hf-wash-b" offset="1"/></linearGradient>
        <linearGradient id="${id}-d" x1="0" y1="0" x2="0" y2="1"><stop class="hf-deep-a" offset="0"/><stop class="hf-deep-b" offset="1"/></linearGradient>
        <clipPath id="${id}-r"><rect x="0" y="0" width="${animate ? 0 : W}" height="${H}">${animate ? html`<animate attributeName="width" from="0" to="${W}" dur="0.9s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>` : ""}</rect></clipPath>
        ${cut !== null ? html`<clipPath id="${id}-p"><rect x="0" y="0" width="${cut}" height="${H}"/></clipPath><clipPath id="${id}-a"><rect x="${cut}" y="0" width="${fix(W - cut)}" height="${H}"/></clipPath>` : ""}
        ${deep ? html`<clipPath id="${id}-u"><path d="${area}"/></clipPath>` : ""}
      </defs>
      ${(bare ? [] : tk).map((v) => html`<line class="hf-grid" x1="${x0}" x2="${x1}" y1="${fix(y(v)) + 0.5}" y2="${fix(y(v)) + 0.5}"/>
        <text class="hf-t" x="${x0 - 10}" y="${fix(y(v) + 4)}" text-anchor="end">${spec.axis(v)}</text>`)}
      <line class="hf-base" x1="${x0}" x2="${x1}" y1="${y1 + 9.5}" y2="${y1 + 9.5}"/>
      <g class="hf-plot" clip-path="${`url(#${id}-r)`}">
        ${area ? (cut !== null ? html`<path class="hf-area" d="${area}" fill="${`url(#${id}-w)`}" clip-path="${`url(#${id}-p)`}"/><path class="hf-area ahead" d="${area}" fill="${`url(#${id}-w)`}" clip-path="${`url(#${id}-a)`}"/>`
          : html`<path class="hf-area" d="${area}" fill="${`url(#${id}-w)`}"/>`) : ""}
        ${deep ? html`<path class="hf-firm" d="${deep}" fill="${`url(#${id}-d)`}" clip-path="${`url(#${id}-u)`}"/>` : ""}
        ${line ? (cut !== null ? html`<path class="hf-line" d="${line}" clip-path="${`url(#${id}-p)`}"/><path class="hf-line ahead" d="${line}" clip-path="${`url(#${id}-a)`}"/>` : html`<path class="hf-line" d="${line}"/>`) : ""}
        ${spec.points ? filled.map((i) => html`<circle class="${cls("hf-pt", i)}" data-i="${i}" r="3" cx="${fix(x(i))}" cy="${fix(y(vals[i]))}"/>`) : ""}
      </g>
      <line class="hf-cross" x1="0" x2="0" y1="${top - 6}" y2="${y1}" visibility="hidden"/>
      <circle class="hf-halo" r="10" cx="0" cy="0" visibility="hidden"/>
      <circle class="hf-dot" r="5" cx="0" cy="0" visibility="hidden"/>
      <g class="hf-tip" visibility="hidden"><rect class="hf-tipbg" x="0" y="0" width="10" height="22" rx="11"/><text class="hf-tipt" x="0" y="15" text-anchor="middle"></text></g>
      ${(bare ? [] : named).map((i) => html`<text class="${cls("hf-x", i)}" data-i="${i}" x="${lx(i)}" y="${H - 8}" text-anchor="middle">${names[i]}</text>`)}
    </svg>`);
    animate = false;
    geo = { x, y, x0: bare ? 14 : x0, W, l: x0, r: x1, last, m: bare ? 10 : 1 };
  }
  function show(i, quiet = false) {
    if (!filled.length || !geo) return;
    sel = vals[i] !== null && vals[i] !== undefined ? i : filled.reduce((b, j) => (b < 0 || Math.abs(j - i) < Math.abs(b - i) ? j : b), -1);
    const cx = fix(geo.x(sel)), cy = fix(geo.y(vals[sel]));
    const set = (sel2, a) => { const e = el.querySelector(sel2); if (e) for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); };
    set(".hf-cross", { x1: cx, x2: cx, visibility: "visible" });
    set(".hf-dot", { cx, cy, visibility: "visible" });
    set(".hf-halo", { cx, cy, visibility: "visible" });
    const tip = el.querySelector(".hf-tip");
    if (tip && spec.tip) {
      const t = spec.tip(vals[sel], sel);
      const w = Math.ceil(labelWidth(t, 13)) + 18;
      const tx = Math.min(Math.max(cx, geo.x0 + w / 2 - 6), geo.W - w / 2 - geo.m);
      const to = [fix(tx - w / 2), fix(Math.max(0, cy - 36))];
      tip.setAttribute("transform", `translate(${to[0]},${to[1]})`);
      // (the same place as a style too, so the pill glides from point to point; it lands at once the first time)
      if (tip.getAttribute("visibility") === "hidden") { tip.style.transition = "none"; requestAnimationFrame(() => { tip.style.transition = ""; }); }
      tip.style.transform = `translate(${to[0]}px,${to[1]}px)`;
      tip.querySelector("rect").setAttribute("width", w);
      const tt = tip.querySelector("text");
      tt.setAttribute("x", fix(w / 2));
      tt.textContent = t;
      tip.setAttribute("visibility", "visible");
    }
    el.querySelectorAll(".hf-x, .hf-pt").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === sel));
    if (spec.onRead && !quiet) spec.onRead(sel);
  }
  function hide() {
    if (spec.sticky && !isBare()) return;
    sel = -1;
    el.querySelectorAll(".hf-cross,.hf-dot,.hf-halo,.hf-tip").forEach((x) => x.setAttribute("visibility", "hidden"));
    el.querySelectorAll(".hf-x.on, .hf-pt.on").forEach((x) => x.classList.remove("on"));
    if (spec.onRead) spec.onRead(null);
  }
  const at = (e) => {
    if (!geo) return 0;
    const px = e.clientX - el.getBoundingClientRect().left;
    return n <= 1 ? 0 : Math.max(0, Math.min(geo.last, Math.round(((px - geo.l) / (geo.r - geo.l)) * geo.last)));
  };
  const step = (d) => { const k = sel < 0 ? filled.length - 1 : filled.indexOf(sel) + d; if (k >= 0 && k < filled.length) show(filled[k]); };
  const onDown = (e) => show(at(e));
  // a mouse reads as it moves; a finger as it drags along
  const onMove = (e) => { if (e.pointerType === "mouse" || e.buttons) { const i = at(e); if (i !== sel) show(i); } };
  const onLeave = (e) => { if (e.pointerType === "mouse" && document.activeElement !== el) hide(); };
  const onKey = (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "Home") { e.preventDefault(); show(filled[0]); }
    else if (e.key === "End") { e.preventDefault(); show(filled[filled.length - 1]); }
    else if (e.key === "Escape") hide();
  };
  const onFocus = () => { if (sel < 0 && filled.length) show(filled[filled.length - 1]); };
  const onBlur = () => hide();
  const on = [["pointerdown", onDown], ["pointermove", onMove], ["pointerleave", onLeave], ["keydown", onKey], ["focus", onFocus], ["blur", onBlur]];
  for (const [k, f] of on) el.addEventListener(k, f);
  draw();
  if (sel >= 0) show(sel, true);
  const redraw = () => { if (Math.abs(el.clientWidth - width) > 1 || Math.abs(el.clientHeight - height) > 1) { draw(); if (sel >= 0) show(sel, true); } };
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => redraw()) : null;
  if (ro) ro.observe(el);
  return {
    redraw, show, hide,
    destroy() { if (ro) ro.disconnect(); for (const [k, f] of on) el.removeEventListener(k, f); },
  };
}

// a label's width at a font size (tabular digits; a little extra for the weight)
const CHAR_W = { ".": 0.3, ",": 0.3, $: 0.5, k: 0.55, K: 0.66, M: 0.86, "−": 0.62, "-": 0.36, " ": 0.28 };
export const labelWidth = (text, fs) => [...String(text)].reduce((w, c) => w + (CHAR_W[c] || 0.61), 0) * fs * 1.04;

// The running total of a period's buckets (the Money card's Collected and
// Scheduled lines climb to the big number, so a partial week or day never
// reads as a crash). Each point keeps its own amount as `own`; a bucket
// with no value (still ahead) stays a gap. What the period's total holds
// beyond its buckets (Rotor's days before the period's first Monday) is
// folded into the first point, so the line ends at the total.
export function cumulative(points, total = null) {
  const sum = (points || []).reduce((a, p) => a + (p.value === null || p.value === undefined ? 0 : p.value), 0);
  const lead = total !== null && total !== undefined && total - sum > 0 ? total - sum : 0;
  let run = lead;
  return (points || []).map((p) => {
    if (p.value === null || p.value === undefined) return { ...p, own: null, value: null };
    run += p.value;
    return { ...p, own: p.value, value: run };
  });
}

// A hidden table of every value (screen readers; the chart itself is aria-hidden).
export function srTable(caption, head, rows) {
  return html`<table class="sr"><caption>${caption}</caption><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c, i) => (i ? html`<td>${c}</td>` : html`<th scope="row">${c}</th>`))}</tr>`)}</tbody></table>`;
}
