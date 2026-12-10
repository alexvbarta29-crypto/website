// Mocked tests for the /api/lead → Rotor field mapping. Run with:
//   node --test tests/lead.test.mjs
// globalThis.fetch is replaced with a capture stub, so no request ever
// leaves the machine and no real API key is involved — ROTOR_API_KEY is a
// clearly fake placeholder.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.ROTOR_API_KEY = "test-dummy-key-not-real";
const handler = (await import("../netlify/functions/lead.mjs")).default;

let captured;
beforeEach(() => {
  captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url, options, payload: JSON.parse(options.body) };
    return new Response("{}", { status: 201 });
  };
});

const post = (body) => handler(new Request("http://localhost/api/lead", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}));

test("wizard submission maps to Rotor structured fields exactly", async () => {
  const res = await post({
    first_name: "Test", last_name: "Person",
    phone: "(763) 555-0100", email: "test@example.com",
    address_street: "123 Main St", address_city: "Delano",
    address_state: "MN", address_zip: "55328", address_country: "US",
    address_verified: "yes",
    services: ["Exterior Window Cleaning", "Gutter Cleaning"],
    plan: "quarterly", promo_code: "FALL10", referral_source: "Yard Sign",
    notes: "Please call after 5pm.\nDog in the yard.",
    reminders: "on", page: "/get-quote.html",
    subject: "New quote request", access_key: "",
  });
  assert.equal(res.status, 200);
  assert.equal(captured.url, "https://api.getrotor.com/open-api/leads");
  assert.equal(captured.options.headers["rotor-api-version"], "1.1.0");
  assert.equal(captured.options.headers["x-api-key"], "test-dummy-key-not-real");
  assert.deepEqual(captured.payload, {
    source: "Website quote form",
    tags: ["Website", "Yard Sign"],
    name: "Test Person",
    phone: "(763) 555-0100",
    email: "test@example.com",
    address_street1: "123 Main St",
    address_city: "Delano",
    address_state: "MN",
    address_zip: "55328",
    address_country: "US",
    service_type: "Exterior Window Cleaning, Gutter Cleaning",
    notes: "Customer notes:\nPlease call after 5pm.\nDog in the yard.\n\n"
         + "Services: Exterior Window Cleaning, Gutter Cleaning\n"
         + "Plan: Quarterly",
  });
  assert.ok(!("address" in captured.payload), "combined address field must not be sent");
});

test("blank notes: no Customer notes block, no empty properties", async () => {
  const res = await post({
    name: "Solo Field", phone: "7635550101",
    address: "456 Oak Ave", address_city: "Delano", address_zip: "55328",
    services: ["House Washing"], notes: "", email: "",
    page: "/services/house-washing.html",
  });
  assert.equal(res.status, 200);
  const p = captured.payload;
  assert.equal(p.address_street1, "456 Oak Ave");
  assert.equal(p.address_state, "MN", "server fallback state");
  assert.equal(p.address_country, "US", "server fallback country");
  assert.equal(p.service_type, "House Washing");
  assert.equal(p.notes, "Services: House Washing", "services listed in notes");
  for (const [k, v] of Object.entries(p))
    assert.notEqual(v, "", `empty optional property sent: ${k}`);
  assert.ok(!("email" in p), "blank email must be omitted");
  assert.ok(!("address" in p));
});

test("service_type respects the 100-character limit, notes keep everything", async () => {
  const services = ["Exterior Window Cleaning", "Interior Window Cleaning",
    "Hard Water Stain Removal", "Christmas Light Installation", "Screen Cleaning"];
  await post({ phone: "7635550102", services });
  const p = captured.payload;
  assert.ok(p.service_type.length <= 100, `service_type too long: ${p.service_type.length}`);
  const kept = p.service_type.split(", ");
  assert.deepEqual(kept, services.slice(0, kept.length), "must keep whole leading services");
  // No source submitted, but the service list includes Christmas lights.
  assert.deepEqual(p.tags, ["Website", "Christmas Lights"]);
  assert.ok(p.notes.includes("Services: " + services.join(", ")), "full service list in notes");
});

test("customer message survives truncation ahead of details", async () => {
  const longMsg = "x".repeat(480);
  await post({
    phone: "7635550103",
    notes: longMsg + "y".repeat(1500),
    services: ["Exterior Window Cleaning"], plan: "biannual",
  });
  const p = captured.payload;
  assert.ok(p.notes.length <= 2000, "notes over Rotor limit");
  assert.ok(p.notes.startsWith("Customer notes:\n" + longMsg), "customer message truncated before details");
});

test("christmas lead: three tags and lights location in notes", async () => {
  await post({
    first_name: "Holiday", last_name: "Home", phone: "7635550104",
    service_type: "Christmas Light Installation", referral_source: "BARTA Van",
    light_location: "Front and sides", notes: "Warm white please.",
  });
  const p = captured.payload;
  assert.deepEqual(p.tags, ["Website", "Christmas Lights", "BARTA Van"]);
  assert.equal(p.service_type, "Christmas Light Installation");
  assert.equal(p.notes, "Customer notes:\nWarm white please.\n\nLights location: Front and sides");
});

test("phone-or-email validation still rejects uncontactable submissions", async () => {
  const res = await post({ name: "No Contact", address_city: "Delano" });
  assert.equal(res.status, 400);
  assert.equal(captured, null, "no Rotor request for invalid submissions");
});

// The Barta CRM (M2a, docs/CRM-CONTACTS.md "Website leads"): the Rotor call
// above is unchanged, and without the CRM's setup or store nothing else
// happens: the answer is Rotor's, a thrown Rotor call still fails the
// request, and no work is handed to the platform after the answer.
test("CRM dual-write: off without the CRM's setup; a thrown Rotor call still fails as before", async () => {
  const waited = [];
  const ctx = { waitUntil: (p) => waited.push(p) };
  const res = await handler(new Request("http://localhost/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Ctx Person", phone: "7635550105" }) }), ctx);
  assert.equal(res.status, 200);
  assert.equal(waited.length, 0, "no CRM work after the answer");
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(handler(new Request("http://localhost/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Ctx Person", phone: "7635550106" }) }), ctx), TypeError);
});

test("an address without a house number is refused", async () => {
  for (const street of ["Main St", "County Road 30", "Oak Ln, Delano"]) {
    const res = await post({ name: "Pat Doe", phone: "7635550100", address_street: street,
      address_city: "Delano", address_state: "MN", address_zip: "55328" });
    assert.equal(res.status, 400, street);
  }
  for (const street of ["123 Main St", "12B Oak Ln", "N1234 County Rd 30"]) {
    const res = await post({ name: "Pat Doe", phone: "7635550100", address_street: street,
      address_city: "Delano", address_state: "MN", address_zip: "55328" });
    assert.notEqual(res.status, 400, street);
  }
});
