// Reach module: your own fields. The office names extra things to keep on a
// customer, a job or a quote (gate code style, ladder height, how they
// heard); the answers sit in one record beside the customer, job or quote,
// never inside it, so nothing an import or a price reads can change.
//
//   GET /own-fields                 contacts:read_all   the fields
//   PUT /own-fields                 settings:general    { fields: [{ key?, label, kind, on, choices?, hint?, off? }] }
//   GET /own-fields/of/:id          contacts:read_all   one customer's, job's or quote's answers
//   PUT /own-fields/of/:id          contacts:write      { values: { key: value } }

import { randomBytes } from "node:crypto";
import { defineType } from "../../core/registry.mjs";
import { getRecord, createRecord, updateRecord, getSetting, putSetting } from "../../../crm-store.mjs";
import { deriveId, isId, typeOf } from "../../core/ids.mjs";
import { isLocalDate } from "../../core/clock.mjs";
import { InputError, NotFoundError, ExistsError } from "../../core/errors.mjs";
import { shape, str, bool, enumValue, arr } from "../../core/validate.mjs";
import { W, R } from "../crew/common.mjs";

export const KINDS = Object.freeze(["text", "long", "number", "money", "choice", "yesno", "date"]);
export const ON = Object.freeze(["contact", "job", "quote"]);
const KEY = /^[a-z0-9]{4,20}$/;

export function validateFields(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the fields.");
  const fields = arr(v.fields, (x, f) => {
    const o = shape(x, {
      key: (y, ff) => { const k = str(y, { field: ff, max: 20 }); return k && KEY.test(k) ? k : randomBytes(5).toString("hex"); },
      label: (y, ff) => str(y, { field: ff, max: 60, required: true }),
      kind: (y, ff) => enumValue(y, KINDS, { field: ff, required: true }),
      on: (y, ff) => enumValue(y, ON, { field: ff, required: true }),
      hint: (y, ff) => str(y, { field: ff, max: 160 }) || undefined,
      choices: (y, ff) => arr(y, (z, g) => str(z, { field: g, max: 60, required: true }), { field: ff, max: 40 }),
      off: (y, ff) => bool(y, { field: ff }) || undefined,
    }, { field: f });
    if (o.kind === "choice" && !o.choices.length) throw new InputError(`Add the choices for "${o.label}".`, `${f}.choices`);
    if (o.kind !== "choice") delete o.choices;
    return o;
  }, { field: "fields", max: 60 });
  if (new Set(fields.map((x) => x.key)).size !== fields.length) throw new InputError("Two fields share a key. Refresh and try again.", "fields");
  return { fields };
}
// One answer, cleaned for its kind; null clears it.
export function answer(field, v) {
  if (v === null || v === undefined || v === "") return null;
  const bad = (m) => { throw new InputError(`${field.label}: ${m}`, field.key); };
  if (field.kind === "yesno") return v === true || v === "true" ? true : null;
  if (field.kind === "number") { const n = Number(v); return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : bad("enter a number."); }
  if (field.kind === "money") return Number.isSafeInteger(v) && Math.abs(v) <= 1e11 ? v : bad("enter an amount like 45.99.");
  if (field.kind === "date") return isLocalDate(v) ? v : bad("pick a day.");
  if (field.kind === "choice") return (field.choices || []).includes(v) ? v : bad("pick one of the choices.");
  const s = String(v).trim();
  const max = field.kind === "long" ? 2000 : 200;
  return s.length > max ? bad(`keep it under ${max} letters.`) : s || null;
}
export const ownFieldsType = defineType({
  type: "own_fields", prefix: "fv", v: 1, rotorFields: [], techFields: ["id"], readPerm: "contacts:read_all",
  validate: (d) => shape(d, {
    of: (v, f) => { if (!isId(v) || !ON.includes(typeOf(v))) throw new InputError("Pick a customer, a job or a quote.", f); return v; },
    values: (v, f) => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new InputError("Expected the answers.", f); return Object.fromEntries(Object.entries(v).filter(([k, x]) => KEY.test(k) && ["string", "number", "boolean"].includes(typeof x)).slice(0, 100)); },
  }),
  example: () => ({ of: "ct_0000000000000000000a", values: {} }),
});
const load = async () => (await getSetting("own_fields")).fields || [];
const idFor = (of) => deriveId("own_fields", `of:${of}`, "reach.fields", 1);
const owner = async (id) => {
  const t = isId(id) ? typeOf(id) : null;
  const g = t && ON.includes(t) ? await getRecord(t, id) : null;
  if (!g || g.data.deleted_at) throw new NotFoundError("That isn't there.");
  return t;
};
const getAll = async () => ({ data: { fields: await load() } });
const putAll = async (ctx) => ({ data: { fields: (await putSetting("own_fields", validateFields(ctx.body || {}), { ...W(ctx), origin: "worker" })).data.fields } });
const of = async (ctx) => {
  const t = await owner(ctx.params.id);
  const [fields, g] = await Promise.all([load(), getRecord("own_fields", idFor(ctx.params.id))]);
  const values = g ? g.data.values : {};
  return { data: { on: t, fields: fields.filter((f) => f.on === t && (!f.off || values[f.key] !== undefined)), values } };
};
const save = async (ctx) => {
  const t = await owner(ctx.params.id);
  const given = (ctx.body || {}).values;
  if (!given || typeof given !== "object" || Array.isArray(given)) throw new InputError("Expected the answers.", "values");
  const known = new Map((await load()).filter((f) => f.on === t).map((f) => [f.key, f]));
  const changes = Object.entries(given).filter(([k]) => known.has(k)).map(([k, v]) => [k, answer(known.get(k), v)]);
  const id = idFor(ctx.params.id);
  const put = (x) => { const values = { ...x.values }; for (const [k, v] of changes) { if (v === null) delete values[k]; else values[k] = v; } return { ...x, values }; };
  let r;
  if (await getRecord("own_fields", id)) r = await updateRecord("own_fields", id, put, W(ctx));
  else { try { r = await createRecord("own_fields", put({ id, of: ctx.params.id, values: {} }), W(ctx)); } catch (e) { if (!(e instanceof ExistsError)) throw e; r = await updateRecord("own_fields", id, put, W(ctx)); } }
  return { data: { values: r.data.values } };
};
export const fields = {
  types: [ownFieldsType],
  settings: { own_fields: { defaults: { fields: [] }, validate: validateFields, perm: "settings:general" } },
  routes: [
    R("GET", "/own-fields", "contacts:read_all", "none", getAll),
    R("PUT", "/own-fields", "settings:general", "none", putAll),
    R("GET", "/own-fields/of/:id", "contacts:read_all", "required", of),
    R("PUT", "/own-fields/of/:id", "contacts:write", "required", save),
  ],
  exportTypes: ["own_fields"],
};
