// The customer's page: voice memos. Hold nothing, just tap Record, talk,
// tap Stop. Five minutes at most; it plays back right here.

import { html, attrs, delegate, sheet, toast, confirmSheet, render } from "../../core/ui.js";
import { ago } from "../../core/format.js";
import { APP_VERSION } from "../../version.js";
import { ensureStyles, cid, enc } from "./kit.js";

const MOST = 300;
export const clockOf = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const body = (s) => html`<ul class="cw-memos">${s.rows.map((m, i) => html`<li><div><b>${m.who || "Someone"}</b><span>${[ago(m.at), m.seconds ? clockOf(m.seconds) : null].filter(Boolean).join(" · ")}</span></div>${m.note ? html`<p>${m.note}</p>` : ""}<audio controls preload="none" ${attrs({ src: `/api/crm/voice-memos/${enc(m.key)}/audio`, "aria-label": `Memo from ${m.who || "someone"}` })}></audio><button type="button" class="btn sm" ${attrs({ "data-memo-drop": i })}>Delete</button></li>`)}</ul>`;

function recorder(ctx, id, done) {
  let rec = null, stream = null, chunks = [], started = 0, timer = null, blob = null, seconds = 0;
  const client_id = cid();
  const view = (mode, err = "") => html`<div class="cw-rec">${err ? html`<div class="err">${err}</div>` : ""}
    <div class="cw-rec-t" aria-live="off" data-rec-t>${clockOf(seconds)}</div>
    ${mode === "ready" ? html`<button type="button" class="btn primary block" data-rec>Record</button>` : ""}
    ${mode === "on" ? html`<button type="button" class="btn danger block" data-rec-stop>Stop</button>` : ""}
    ${mode === "done" || mode === "busy" ? html`<label class="field"><span>What it's about (optional)</span><input name="note" maxlength="300" autocomplete="off"></label><button type="button" class="btn primary block" data-rec-save ${attrs({ disabled: mode === "busy" })}>${mode === "busy" ? "Saving..." : "Save"}</button><button type="button" class="btn block" data-rec-again>Record again</button>` : ""}</div>`;
  const quiet = () => { clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  const s = sheet({
    title: "Voice memo", body: html`<div data-rec-box>${view("ready")}</div>`,
    onClose: () => { if (rec && rec.state !== "inactive") { rec.onstop = null; rec.stop(); } quiet(); },
    events: {
      "click [data-rec]": start, "click [data-rec-again]": start,
      "click [data-rec-stop]": () => { if (rec && rec.state !== "inactive") rec.stop(); },
      "click [data-rec-save]": async () => {
        const note = (box().querySelector("[name=note]") || {}).value || "";
        paint("busy");
        try {
          const q = new URLSearchParams({ client_id, seconds: String(seconds), ...(note.trim() ? { note: note.trim() } : {}) });
          const res = await fetch(`/api/crm/voice-memos/of/${enc(id)}?${q}`, { method: "POST", credentials: "same-origin", headers: { "X-CRM": "1", "X-CRM-Client": APP_VERSION, "Content-Type": blob.type || "application/octet-stream", "Idempotency-Key": cid() }, body: blob });
          const out = await res.json().catch(() => null);
          if (!res.ok || !out || !out.ok) throw new Error((out && out.error && out.error.message) || "That didn't save. Try again.");
          s.close(); toast("Saved"); done();
        } catch (err) { paint("done", err.message || "That didn't save. Try again."); }
      },
    },
  });
  const box = () => s.el.querySelector("[data-rec-box]");
  const paint = (mode, err) => render(box(), view(mode, err));
  async function start() {
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) { paint("ready", "This browser can't record. Try it on your phone."); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { paint("ready", "The microphone is off for this site. Turn it on in your browser's settings, then try again."); return; }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48000 });
    chunks = [];
    seconds = 0;
    started = Date.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => { quiet(); blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" }); paint("done"); };
    rec.start(1000);
    paint("on");
    timer = setInterval(() => { seconds = Math.round((Date.now() - started) / 1000); const t = box() && box().querySelector("[data-rec-t]"); if (t) t.textContent = clockOf(seconds); if (seconds >= MOST && rec.state !== "inactive") rec.stop(); }, 250);
  }
}
// (the customer's page has its own events; a card's taps are wired once, for the customer on screen)
let cur = null, wired = false;
const again = () => { if (cur) { cur.ctx.state.tabMod = null; cur.ctx.rerender(); } };
function wire() {
  if (wired || typeof document === "undefined") return;
  wired = true;
  delegate(document, {
    "click [data-memo-new]": () => { if (cur) recorder(cur.ctx, cur.id, again); },
    "click [data-memo-drop]": async (e, el) => {
      const m = cur && cur.rows[Number(el.dataset.memoDrop)];
      if (!m || !(await confirmSheet("Delete this memo?", { title: "Delete", yes: "Delete", danger: true }))) return;
      try { await cur.ctx.api(`/voice-memos/${enc(m.key)}`, { method: "DELETE" }); toast("Deleted"); again(); } catch (err) { toast(err.message || "That didn't delete.", { bad: true }); }
    },
  });
}
export default {
  async load(params, ctx) {
    ensureStyles();
    wire();
    if (!ctx.can("contacts:read_all")) return { denied: true };
    const rows = (await ctx.api(`/voice-memos/of/${enc(params.id)}`, { cache: false })).data;
    cur = { ctx, id: params.id, rows };
    return { id: params.id, rows };
  },
  cards: (s) => (!s || s.denied || !s.id ? [] : [{ key: "memos", tab: "details", title: "Voice memos", add: { label: "Record a memo", short: "Record", data: { "memo-new": true } }, body: s.rows.length ? body(s) : null, empty: "Say it instead of typing it. Only your team hears these." }]),
  render: (s) => (s.denied || !s.id ? html`` : html`<div class="card">${body(s)}<button type="button" class="btn block" data-memo-new>Record a memo</button></div>`),
};
