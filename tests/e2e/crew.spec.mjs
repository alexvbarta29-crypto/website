// The crew's screens on a phone and a desk: write in a room, take and return
// a ladder, a contest's standings; what a tech sees and doesn't.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, phone, signIn, crmFrame, goTo, settled, screenProblems, noInstallCard, shot } from "./kit.mjs";
import { start } from "./server.mjs";

let srv, browser;
before(async () => { srv = await start(); await srv.seed(); browser = await launch(); });
after(async () => { if (browser) await browser.close(); if (srv) await srv.close(); });
const H = { "x-crm": "1", "content-type": "application/json" };
const cid = (n) => `00000000-0000-4000-8000-${String(990000 + n).padStart(12, "0")}`;

for (const device of ["iphone13", "desk1440"]) {
  test(`crew screens, ${device}`, async () => {
    const k = device === "iphone13" ? 0 : 50;
    const o = await phone(browser, srv, { device, office: true });
    const t = await phone(browser, srv, { device });
    try {
      await signIn(o, "olive"); await signIn(t, "theo");
      const post = async (p, path, data) => { const r = await p.ctx.request.post("/api/crm" + path, { headers: H, data }); assert.ok(r.ok(), `${path} ${r.status()} ${await r.text()}`); return (await r.json()).data; };
      const room = (await post(o, "/chat/rooms", { client_id: cid(k + 1), name: "Whole crew", about: "Anything everyone should know" })).room.id;
      await post(o, `/chat/rooms/${room}/notes`, { client_id: cid(k + 2), body: "Maple Grove job moved to 10. Bring the 24 ft ladder." });
      await post(t, `/chat/rooms/${room}/notes`, { client_id: cid(k + 3), body: "Got it, it's on the van" });
      const gear = (await post(o, "/gear", { client_id: cid(k + 4), name: "24 ft ladder", kind: "tool", have: 2, low_at: 0, cost_cents: 32000, service_on: "2026-11-10" })).item.id;
      await post(o, "/gear", { client_id: cid(k + 5), name: "Glass soap", kind: "supply", have: 1, low_at: 2 });
      await post(t, `/gear/${gear}/take`, { n: 1, note: "On the van" });
      const race = (await post(o, "/contests", { client_id: cid(k + 6), name: "Fall push", metric: "revenue", start_on: "2026-01-01", end_on: "2026-11-30", prizes: ["$100", "$50"] })).contest.id;
      for (const [p, who] of [[o, "olive"], [t, "theo"]]) {
        await p.page.goto("/office");
        const f = await crmFrame(p.page);
        await settled(f);
        await noInstallCard(p.page);
        for (const path of ["/chat", `/chat/${room}`, "/gear", `/gear/${gear}`, "/contests", `/contests/${race}`, ...(who === "olive" ? ["/chat/new", "/gear/new", "/contests/new"] : [])]) {
          await goTo(f, path);
          await f.waitForFunction(() => !document.querySelector("#view .sk"), null, { timeout: 10000 });
          assert.deepEqual(await screenProblems(f), [], `${who} ${path}`);
          await shot(p.page, `crew-${who}-${device}-${path.slice(1).replace(/\W/g, "_").replace(/_[a-z]{2}_[0-9a-z]{20}/g, "_id")}`);
        }
        if (who === "theo") assert.ok(!(await f.textContent("#view")).includes("$320"), "no costs for a tech");
      }
      // write a note; it shows without a reload, and as text
      const f = await crmFrame(t.page);
      await goTo(f, `/chat/${room}`);
      await f.fill("#cw-body", "Rack is <i>loose</i>");
      await f.click("[data-write] [type=submit]");
      await f.waitForFunction(() => [...document.querySelectorAll(".cw-body")].some((e) => e.textContent === "Rack is <i>loose</i>"));
      assert.equal(await f.inputValue("#cw-body"), "");
      // return the ladder
      await goTo(f, `/gear/${gear}`);
      await f.click("[data-return] [type=submit]");
      await f.waitForFunction(() => !document.querySelector("[data-return]"));
      await o.clean(); await t.clean();
    } finally { await o.close(); await t.close(); }
  });
}
