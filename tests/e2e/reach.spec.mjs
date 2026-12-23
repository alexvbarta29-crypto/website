// Fill a Day, web forms, your own fields, job checks, first days and staff
// files on a phone and a desk; the public form filled in by a visitor.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, phone, signIn, crmFrame, goTo, settled, screenProblems, noInstallCard, shot } from "./kit.mjs";
import { start } from "./server.mjs";

let srv, browser, seeded;
before(async () => { srv = await start(); seeded = await srv.seed(); browser = await launch(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });
const H = { "x-crm": "1", "content-type": "application/json" };
const cid = (n) => `00000000-0000-4000-8000-${String(880000 + n).padStart(12, "0")}`;

for (const device of ["iphone13", "desk1440"]) {
  test(`reach and crew screens, ${device}`, async () => {
    const k = device === "iphone13" ? 0 : 50;
    const o = await phone(browser, srv, { device, office: true });
    try {
      await signIn(o, "olive");
      const send = async (method, path, data) => { const r = await o.ctx.request.fetch("/api/crm" + path, { method, headers: H, data }); assert.ok(r.ok(), `${path} ${r.status()} ${await r.text()}`); return (await r.json()).data; };
      await send("PUT", "/first-days/steps", { steps: [{ title: "How we greet customers", kind: "read", for: "all", text: "Smile, say who you are, ask about pets and gates." }, { title: "Driver's license", kind: "file", for: "tech" }] });
      const { fields } = await send("PUT", "/own-fields", { fields: [{ label: "Ladder needed", kind: "choice", on: "contact", choices: ["24 ft", "32 ft"] }, { label: "Good spigot", kind: "yesno", on: "contact" }] });
      assert.equal(fields.length, 2);
      const form = (await send("POST", "/forms", { client_id: cid(k + 1), name: `Spring ${device}`, heading: "Get a window cleaning price", intro: "Tell us about your house.", services: ["Exterior windows", "Gutters"], ask_address: true, ask_day: true, live: true })).form;
      await o.page.goto("/office");
      const f = await crmFrame(o.page);
      await settled(f);
      await noInstallCard(o.page);
      const c = seeded.contacts.lead;
      for (const path of ["/schedule/fill", "/forms", "/forms/new", `/forms/${form.id}`, "/settings/own-fields", `/own-fields/${c}`, "/job-checks", "/first-days", "/staff-files", "/today", "/contacts", `/contacts/${c}`, "/schedule", "/invoices", "/quotes", "/inbox", "/reports", "/menu"]) {
        await goTo(f, path);
        await f.waitForFunction(() => !document.querySelector("#view .sk"), null, { timeout: 10000 }).catch(() => {});
        assert.deepEqual(await screenProblems(f), [], path);
        await shot(o.page, `glass-${device}-${path.slice(1).replace(/\W/g, "_").replace(/_[a-z]{2}_[0-9a-z]{20}/g, "_id")}`);
      }
      // the dark pane
      await f.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      for (const path of ["/today", "/schedule", `/contacts/${c}`]) { await goTo(f, path); assert.deepEqual(await screenProblems(f), [], `dark ${path}`); await shot(o.page, `glass-${device}-dark-${path.slice(1).replace(/\W/g, "_").replace(/_[a-z]{2}_[0-9a-z]{20}/g, "_id")}`); }
      // answer one of our own fields; it shows on the customer
      await goTo(f, `/own-fields/${c}`);
      await f.selectOption(`[name="${fields[0].key}"]`, "32 ft");
      await f.click("[data-of] [type=submit]");
      await f.waitForFunction(() => !document.querySelector("[data-of]"));
      // a visitor fills in the form
      const v = await phone(browser, srv, { device });
      try {
        await v.page.goto(`/p/form/${form.slug}`);
        await shot(v.page, `glass-${device}-public_form`);
        await v.page.fill("[name=first_name]", "Pat");
        await v.page.fill("[name=phone]", "763 555 0142");
        await v.page.check('[name=services][value="Gutters"]');
        await v.page.click("[type=submit]");
        await v.page.waitForSelector("[role=status]");
        await v.clean();
      } finally { await v.close(); }
      assert.equal((await send("GET", `/forms/${form.id}`)).form.leads, 1);
      await o.clean();
    } finally { await o.close(); }
  });
}
