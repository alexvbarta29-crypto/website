// Repeating jobs, partners, people on a customer, yard signs, job rules,
// data feeds, teams, supplies used, my week, voice memos and bringing in
// expenses, on a phone and a desk.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, phone, signIn, crmFrame, goTo, settled, screenProblems, noInstallCard, shot } from "./kit.mjs";
import { start } from "./server.mjs";

let srv, browser, seeded;
before(async () => { srv = await start(); seeded = await srv.seed(); browser = await launch(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });
const H = { "x-crm": "1", "content-type": "application/json" };
const cid = (n) => `00000000-0000-4000-8000-${String(990000 + n).padStart(12, "0")}`;

for (const device of ["iphone13", "desk1440"]) {
  test(`the newer screens, ${device}`, async () => {
    const k = device === "iphone13" ? 0 : 50;
    const o = await phone(browser, srv, { device, office: true });
    try {
      await signIn(o, "olive");
      const api = async (method, path, data) => { const r = await o.ctx.request.fetch("/api/crm" + path, { method, headers: H, ...(data ? { data } : {}) }); assert.ok(r.ok(), `${path} ${r.status()} ${await r.text()}`); return (await r.json()).data; };
      const c = seeded.contacts.lead;
      await o.page.goto("/office");
      const f = await crmFrame(o.page);
      await settled(f);
      await noInstallCard(o.page);
      const look = async (path, name) => {
        await goTo(f, path);
        await f.waitForFunction(() => !document.querySelector("#view .sk"), null, { timeout: 10000 }).catch(() => {});
        assert.deepEqual(await screenProblems(f), [], path);
        await shot(o.page, `more-${device}-${name}`);
      };

      // a job, then repeat it: pick how often, see the days, book them all
      const made = await api("POST", "/jobs", { client_id: cid(k + 1), contact_id: c, title: "Exterior windows", lines: [{ title: "Exterior windows", qty_milli: 1000, unit_cents: 29500 }], visit: { date: "2026-11-24", start: "09:00", end: "11:00", assignee_ids: [seeded.users.tech.id] } });
      await look(`/repeat/${made.job.id}`, "repeat");
      await f.selectOption("[data-pick]", "4w");
      await f.waitForFunction(() => /December 22/.test(document.querySelector("#view").textContent));
      await f.selectOption("[data-times]", "3");
      await f.waitForFunction(() => /book 3 visits/i.test((document.querySelector("[data-start]") || {}).textContent || ""));
      await f.click("[data-start]");
      await f.waitForFunction(() => /All 3 booked/.test(document.querySelector("#view").textContent), null, { timeout: 30000 });
      assert.deepEqual(await screenProblems(f), [], "booked");
      await shot(o.page, `more-${device}-repeat_booked`);
      const rep = (await api("GET", `/repeats/${made.job.id}`)).repeat;
      assert.equal(rep.days.filter((d) => d.job_id).length, 3);
      await f.click("[data-change-open]");
      await f.fill("[data-change] [name=later]", "7");
      assert.equal(await f.evaluate(() => [...document.querySelectorAll("[data-who]:checked")].length), 1, "the crew they have is ticked");
      assert.deepEqual(await screenProblems(f), [], "change the rest");
      await shot(o.page, `more-${device}-repeat_change`);
      await f.click("[data-change] [type=submit]");
      await f.waitForFunction(() => /December 29/.test(document.querySelector("#view").textContent) && /All 3 booked/.test(document.querySelector("#view").textContent), null, { timeout: 30000 });
      const kept = (await api("GET", `/repeats/${made.job.id}`)).repeat;
      assert.deepEqual(kept.assignee_ids, [seeded.users.tech.id], "the crew stays");
      await look("/repeats", "repeats");

      // one to one in Crew Chat, and a reaction
      const { key } = await api("POST", "/chat/direct", { uid: seeded.users.tech.id });
      await api("POST", `/chat/rooms/${key}/notes`, { client_id: cid(k + 9), body: "Ladder is on the van" });
      await look("/chat", "chat");
      await look(`/chat/${key}`, "chat_direct");
      await f.click("[data-react-to]");
      await f.click("[data-face=yes]");
      await f.waitForSelector(".cw-re.mine");
      assert.deepEqual(await screenProblems(f), [], "a reaction");
      await shot(o.page, `more-${device}-chat_react`);

      await look("/map/measure", "measure");
      await f.waitForSelector("[data-ms-map] canvas", { timeout: 15000 });
      const box = await (await f.$("[data-ms-map]")).boundingBox();
      for (const [x, y] of [[0.3, 0.3], [0.7, 0.3], [0.7, 0.7]]) { await o.page.mouse.click(box.x + box.width * x, box.y + box.height * y); await o.page.waitForTimeout(400); }
      await f.waitForFunction(() => /[1-9][\d,]* sq ft/.test(document.querySelector("[data-ms-out]").textContent));
      await shot(o.page, `more-${device}-measure_done`);

      // a partner and who they sent
      await look("/partners", "partners_empty");
      const { partner } = await api("POST", "/partners", { client_id: cid(k + 2), name: "Pat Partner", company: "Example Realty", phone: "763-555-0155", usual_cents: 5000 });
      if (!k) await api("POST", `/partners/${partner.id}/referrals`, { client_id: cid(k + 3), contact_id: c });
      await goTo(f, "/today");
      await look("/partners", "partners");
      await look(`/partners/${partner.id}`, "partner");

      // people and memos on the customer
      await api("POST", `/people/of/${c}`, { client_id: cid(k + 4), name: "Sam Example", role: "Property manager", phone: "763-555-0142" });
      await look(`/contacts/${c}`, "customer");

      await api("POST", "/yard-signs", { client_id: cid(k + 5), place: "100 Example Ave, Delano", note: "By the mailbox", days: 1 });
      await look("/yard-signs", "signs");
      await look("/settings/job-rules", "rules");
      await f.fill("[data-source] [name=source]", `Home show ${device}`);
      await f.click("[data-source] [type=submit]");
      await f.waitForFunction((x) => document.querySelector("#view").textContent.includes(x), `Home show ${device}`);
      await goTo(f, "/contacts/new");
      await f.waitForFunction((x) => [...document.querySelectorAll("[name=source] option")].some((q) => q.value === x), `Home show ${device}`);

      await look("/settings/feeds", "feeds_empty");
      await api("POST", "/feeds", { client_id: cid(k + 6), name: "Lead sheet", url: "https://hooks.site.org/x", events: ["lead.created", "job.completed"] });
      await goTo(f, "/today");
      await look("/settings/feeds", "feeds");
      await f.click("[data-feed-i]");
      await f.waitForSelector("[data-feed]");
      assert.deepEqual(await screenProblems(f), [], "a feed");
      await shot(o.page, `more-${device}-feed_edit`);
      await o.page.keyboard.press("Escape");

      await api("PUT", "/teams", { teams: [{ name: "The Squeegees", member_ids: [seeded.users.tech.id] }] });
      await look("/teams", "teams");
      await look("/week", "week");
      await f.click("[data-seg=week][data-key=all]");
      await f.waitForFunction(() => document.querySelectorAll("#view .rs-lrow").length >= 4);
      assert.deepEqual(await screenProblems(f), [], "everyone's week");
      await shot(o.page, `more-${device}-week_all`);

      // supplies used, from the visit
      const { item } = await api("POST", "/gear", { client_id: cid(k + 7), name: `Glass soap ${device}`, kind: "supply", have: 5, cost_cents: 400 });
      await api("POST", `/gear/${item.id}/take`, { n: 1, visit_id: made.visit.id, client_id: cid(k + 8) });
      await goTo(f, `/visits/${made.visit.id}`);
      await f.waitForSelector("#top-more, [data-vact='crew.supplies']", { timeout: 10000 });
      if (!(await f.isVisible("[data-vact='crew.supplies']"))) await f.click("#top-more");
      await f.click("[data-vact='crew.supplies']");
      await f.click("[data-supplies] [data-use-i]");
      await f.waitForFunction(() => /1 used/.test(document.querySelector("[data-supplies]").textContent));
      assert.deepEqual(await screenProblems(f), [], "supplies used");
      await shot(o.page, `more-${device}-supplies`);
      await o.page.keyboard.press("Escape");
      await look("/gear-used", "gear_used");

      // expenses from a spreadsheet
      await look("/expenses/import", "import_pick");
      await f.setInputFiles("[data-ex-file]", { name: "card.csv", mimeType: "text/csv", buffer: Buffer.from(`Transaction Date,Description,Amount\n11/03/2026,"Menards ${device}",-45.99\n11/04/2026,Kwik Trip ${device},-38.10\n11/05/2026,Payment,500.00\n`) });
      await f.waitForSelector("[data-ex-spent]");
      await f.selectOption("[data-ex-spent]", "minus");
      await f.waitForFunction(() => /Save 2 expenses/.test(document.querySelector("#view").textContent));
      assert.deepEqual(await screenProblems(f), [], "the import");
      await shot(o.page, `more-${device}-import`);
      await f.click("[data-ex-save]");
      await f.waitForFunction(() => /2 expenses saved/.test(document.querySelector("#view").textContent));
      assert.equal((await api("GET", "/expenses")).filter((x) => x.v.includes(device)).length, 2);

      // the dark pane
      await f.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      for (const path of [`/repeat/${made.job.id}`, "/partners", "/week", "/settings/job-rules", "/yard-signs"]) { await goTo(f, path); assert.deepEqual(await screenProblems(f), [], `dark ${path}`); }
      await o.clean();
    } finally { await o.close(); }
  });
}
