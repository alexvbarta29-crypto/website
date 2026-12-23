// Crew module: what its three parts (chat, gear, contests) share.

import { readIndex, getRecord } from "../../../crm-store.mjs";
import { isId } from "../../core/ids.mjs";
import { InputError, NotFoundError } from "../../core/errors.mjs";

const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;
export const W = (ctx = {}) => (ctx && typeof ctx.write === "function" ? ctx.write() : { ...(ctx || {}) });
export const view = (r) => { if (!r) return r; const { _w, _etag, ...rest } = r; return rest; };
export const R = (method, path, perm, subject, handler, extra = {}) => ({ method, path, auth: "session", perm, subject, mode: "inline", handler, ...extra });

export function clientId(b) {
  if (!b || typeof b.client_id !== "string" || !CLIENT_ID.test(b.client_id)) throw new InputError("Refresh and try again.", "client_id");
  return b.client_id.toLowerCase();
}
export async function live(type, id, gone) {
  const g = isId(id, type) ? await getRecord(type, id) : null;
  if (!g || g.data.deleted_at) throw new NotFoundError(gone);
  return g;
}
// The team, by id. `uid`, never `id`: these are names on a card, not user records.
export async function team() {
  const { rows } = await readIndex("users", "");
  return rows.filter((u) => u.status === "active").map((u) => ({ uid: u.id, name: u.name || u.first_name || "Teammate", first: u.first_name || String(u.name || "").split(/\s+/)[0], color: u.color || null, role: u.role }));
}
export const isManager = (ctx) => !!(ctx.can && ctx.can("crew:manage"));
