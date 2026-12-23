// A web form (/p/form/:slug): sends the answers once per press (a client id,
// so a double tap is one lead), then shows the thank-you line in its place.

import { portalPost } from "./core.js";

function start() {
  const form = document.querySelector("[data-lead-form]");
  if (!form) return;
  const err = form.querySelector("[data-err]");
  const id = crypto.randomUUID ? crypto.randomUUID() : `lf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[type=submit]"), data = new FormData(form);
    const body = { client_id: id, services: data.getAll("services"), sms_ok: data.get("sms_ok") === "on" };
    for (const [k, v] of data) if (!(k in body)) body[k] = v;
    err.hidden = true;
    btn.disabled = true;
    try {
      const r = await portalPost(`/api/portal/form/${encodeURIComponent(form.dataset.slug)}`, body);
      const p = document.createElement("p");
      p.setAttribute("role", "status");
      p.textContent = (r.data && r.data.message) || "Thanks! We'll be in touch soon.";
      form.replaceWith(p);
    } catch (x) {
      btn.disabled = false;
      err.textContent = x.message || "That didn't send. Try again, or call us.";
      err.hidden = false;
      const f = x.field && form.elements[x.field];
      if (f && f.focus) f.focus();
    }
  });
}
if (typeof document !== "undefined") { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start(); }
