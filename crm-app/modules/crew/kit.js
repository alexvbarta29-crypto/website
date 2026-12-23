// Pieces the crew screens share: the stylesheet, words, a client id. No data
// here (design §2.3).

let styled = false;
export function ensureStyles() {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "/crm-app/modules/crew/crew.css";
  document.head.appendChild(l);
}
export const cid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : `cw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
export const enc = encodeURIComponent;
export const tint = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? `--who:${c}` : null);
export const METRICS = [["agreements", "Plan agreements signed"], ["sales", "Sales made"], ["revenue", "Dollars sold"], ["autopay", "Plans on autopay"], ["techs", "Dollars of jobs finished"]];
export const metricLabel = (k) => (METRICS.find(([x]) => x === k) || [k, "Sales"])[1];
export const STATE = { on: { label: "Running", tone: "green" }, soon: { label: "Coming up", tone: "blue" }, done: { label: "Finished", tone: "grey" } };
export const stale = (err) => (err.status === 412 ? { message: "Someone else just changed it. Go back and look again." } : err);
