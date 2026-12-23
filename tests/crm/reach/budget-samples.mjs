// Budget samples for the reach routes (read by tests/crm/core/budget.test.mjs). Synthetic data only.
const store = await import("../../../netlify/lib/crm-store.mjs");
const scope = (fn) => store.withStoreScope({ requestId: "budget" }, fn);
const cid = (n) => `00000000-0000-4000-8000-${String(8000 + n).padStart(12, "0")}`;
const FIELDS = { fields: [{ key: "abcde", label: "Ladder", kind: "text", on: "contact" }] };
let made = null;
async function setup(fx) {
  if (made) return made;
  const w = { by: fx.owner.id, origin: "api", actor_kind: "user", requestId: "budget" };
  made = await scope(async () => {
    await store.putSetting("own_fields", FIELDS, { by: fx.owner.id, origin: "worker" });
    const mk = async (slug) => store.getRecord("lead_form", (await store.createRecord("lead_form", { name: slug, slug, heading: "Get a price", live: true, leads: 0 }, w)).data.id);
    const contact = (await store.createRecord("contact", { first_name: "Pat", last_name: "Budget", lifecycle: "customer" }, w)).data;
    return { form: await mk("budget-one"), gone: await mk("budget-two"), contact };
  });
  return made;
}
const at = (path, extra = {}) => async (fx) => { const m = await setup(fx); return { as: fx.owner, path: typeof path === "function" ? path(m) : path, ...(typeof extra === "function" ? extra(m) : extra) }; };
export default {
  "GET /fill-day": at("/fill-day?date=2026-12-15&miles=5"),
  "GET /forms": at("/forms"),
  "POST /forms": at("/forms", { body: { client_id: cid(1), name: "Fall", heading: "Get a price", live: true } }),
  "GET /forms/:id": at((m) => `/forms/${m.form.data.id}`),
  "PATCH /forms/:id": at((m) => `/forms/${m.form.data.id}`, (m) => ({ ifMatch: m.form.etag, body: { heading: "New words" } })),
  "DELETE /forms/:id": at((m) => `/forms/${m.gone.data.id}`),
  "GET /own-fields": at("/own-fields"),
  "PUT /own-fields": at("/own-fields", { body: FIELDS }),
  "GET /own-fields/of/:id": at((m) => `/own-fields/of/${m.contact.id}`),
  "PUT /own-fields/of/:id": at((m) => `/own-fields/of/${m.contact.id}`, { body: { values: { abcde: "24 ft" } } }),
  "GET /repeats": at("/repeats"),
  "GET /repeats/:job": async (fx) => ({ as: fx.owner, path: `/repeats/${(await booked(fx)).id}?every=3&unit=month&times=12` }),
  "POST /repeats/:job": async (fx) => ({ as: fx.owner, path: `/repeats/${(await booked(fx)).id}`, body: { every: 3, unit: "month", times: 12 } }),
  "POST /repeats/:job/book": async (fx) => ({ as: fx.owner, path: `/repeats/${(await repeating(fx)).id}/book`, body: { n: 1 } }),
  "POST /repeats/:job/change": async (fx) => ({ as: fx.owner, path: `/repeats/${(await repeating(fx, 3)).id}/change`, body: { start: "10:00", end: "12:00", days_later: 1 } }),
  "POST /repeats/:job/stop": async (fx) => ({ as: fx.owner, path: `/repeats/${(await repeating(fx, 6)).id}/stop`, body: {} }),
  "GET /people/of/:id": async (fx) => { const m = await setup(fx); await mk(fx, "contact_person", { contact_id: m.contact.id, name: "Sam" }); return { as: fx.owner, path: `/people/of/${m.contact.id}` }; },
  "POST /people/of/:id": at((m) => `/people/of/${m.contact.id}`, { body: { client_id: cid(20), name: "Sam Example" } }),
  "PATCH /people/:id": async (fx) => ({ as: fx.owner, path: `/people/${(await mk(fx, "contact_person", { contact_id: (await setup(fx)).contact.id, name: "Sam" })).id}`, body: { role: "Spouse" } }),
  "DELETE /people/:id": async (fx) => ({ as: fx.owner, path: `/people/${(await mk(fx, "contact_person", { contact_id: (await setup(fx)).contact.id, name: "Sam" })).id}` }),
  "GET /partners": at("/partners"),
  "POST /partners": at("/partners", { body: { client_id: cid(21), name: "Pat Partner", usual_cents: 5000 } }),
  "GET /partners/:id": async (fx) => ({ as: fx.owner, path: `/partners/${(await mk(fx, "partner", { name: "Lee" })).id}` }),
  "PATCH /partners/:id": async (fx) => ({ as: fx.owner, path: `/partners/${(await mk(fx, "partner", { name: "Lee" })).id}`, body: { company: "Example Realty" } }),
  "DELETE /partners/:id": async (fx) => ({ as: fx.owner, path: `/partners/${(await mk(fx, "partner", { name: "Lee" })).id}` }),
  "POST /partners/:id/referrals": async (fx) => ({ as: fx.owner, path: `/partners/${(await mk(fx, "partner", { name: "Lee" })).id}/referrals`, body: { client_id: cid(22), contact_id: (await setup(fx)).contact.id } }),
  "PATCH /partners/:id/referrals/:ref": async (fx) => { const p = await mk(fx, "partner", { name: "Lee" }), r = await mk(fx, "partner_referral", { partner_id: p.id, contact_id: (await setup(fx)).contact.id, owed_cents: 5000 }); return { as: fx.owner, path: `/partners/${p.id}/referrals/${r.id}`, body: { paid: true } }; },
  "GET /own-rules": at("/own-rules"),
  "PUT /own-rules": at("/own-rules", { body: { sources: ["Home show"] } }),
  "GET /yard-signs": at("/yard-signs"),
  "POST /yard-signs": at("/yard-signs", { body: { client_id: cid(23), place: "100 Example Ave", days: 30 } }),
  "POST /yard-signs/:id/collected": async (fx) => ({ as: fx.owner, path: `/yard-signs/${(await mk(fx, "yard_sign", { place: "1st St", placed_on: "2026-11-01" })).id}/collected`, body: {} }),
  "DELETE /yard-signs/:id": async (fx) => ({ as: fx.owner, path: `/yard-signs/${(await mk(fx, "yard_sign", { place: "1st St", placed_on: "2026-11-01" })).id}` }),
  "GET /feeds": at("/feeds"),
  "POST /feeds": at("/feeds", { body: { client_id: cid(24), name: "Sheet", url: "https://hooks.site.org/x", events: ["lead.created"] } }),
  "PATCH /feeds/:id": async (fx) => ({ as: fx.owner, path: `/feeds/${(await feed(fx)).id}`, body: { on: false } }),
  "POST /feeds/:id/secret": async (fx) => ({ as: fx.owner, path: `/feeds/${(await feed(fx)).id}/secret`, body: {} }),
  "POST /feeds/:id/test": async (fx) => ({ as: fx.owner, path: `/feeds/${(await feed(fx)).id}/test`, body: {} }),
  "DELETE /feeds/:id": async (fx) => ({ as: fx.owner, path: `/feeds/${(await feed(fx)).id}` }),
};
const W = (fx) => ({ by: fx.owner.id, origin: "api", actor_kind: "user", requestId: "budget" });
const mk = (fx, type, data) => scope(async () => (await store.createRecord(type, data, W(fx))).data);
const feed = (fx) => mk(fx, "data_feed", { name: "Sheet", url: "https://hooks.site.org/x", secret: "bws_0", events: ["lead.created"], on: true });
// a job with its first visit booked, and one that repeats with n days booked
const OFFICE = await import("../../../netlify/lib/crm/modules/work/office.mjs");
let jn = 0;
const booked = async (fx) => { const m = await setup(fx); return scope(async () => { const [id] = await OFFICE.createJobs([{ contact_id: m.contact.id, kind: "standard", lines: [{ title: "Windows", qty_milli: 1000, unit_cents: 29500 }] }], `budget-repeat-${++jn}`, "manual", W(fx)); await OFFICE.createVisit({ job_id: id, date: "2026-11-19", start: "08:00", end: "10:00", assignee_ids: [fx.tech.id], notify: false }, W(fx)); return { id }; }); };
const repeating = async (fx, n = 0) => {
  const j = await booked(fx), m = await setup(fx), { deriveId } = await import("../../../netlify/lib/crm/core/ids.mjs");
  const days = [];
  for (let i = 0; i < Math.max(n, 1); i++) days.push({ date: `2027-0${1 + i}-19`, ...(i < n ? { job_id: (await booked(fx)).id } : {}) });
  await mk(fx, "job_repeat", { id: deriveId("job_repeat", `job:${j.id}`, "reach.repeat", 1), job_id: j.id, contact_id: m.contact.id, every: 1, unit: "month", start: "08:00", end: "10:00", days });
  return j;
};
