// A voice memo from start to finish with Chromium's made-up microphone:
// record, stop, save, and it plays back on the customer's page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { phone, signIn, crmFrame, goTo, settled, screenProblems, noInstallCard, shot } from "./kit.mjs";
import { start } from "./server.mjs";

test("the customer page: a voice memo recorded, saved and played; a person added and removed", async () => {
  const pw = createRequire(import.meta.url)("playwright");
  const srv = await start(), seeded = await srv.seed();
  const browser = await pw.chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  try {
    const o = await phone(browser, srv, { device: "iphone13", office: true });
    try {
      await o.ctx.grantPermissions(["microphone"], { origin: srv.url }).catch(() => {});
      await signIn(o, "olive");
      await o.page.goto("/office");
      const f = await crmFrame(o.page);
      await settled(f);
      await noInstallCard(o.page);
      await goTo(f, `/contacts/${seeded.contacts.lead}?tab=quotes`);
      await f.waitForSelector("[data-memo-new]", { timeout: 15000, state: "attached" });
      await f.evaluate(() => document.querySelector("[data-memo-new]").scrollIntoView({ block: "center" }));
      await shot(o.page, "more-iphone13-customer_cards");
      await f.click("[data-memo-new]");
      await f.click("[data-rec]");
      await f.waitForSelector("[data-rec-stop]");
      await o.page.waitForTimeout(2200);
      await f.click("[data-rec-stop]");
      await f.waitForSelector("[data-rec-save]");
      assert.deepEqual(await screenProblems(f), []);
      await shot(o.page, "more-iphone13-memo");
      await f.fill("[data-rec-box] [name=note]", "Gate code");
      await f.click("[data-rec-save]");
      await f.waitForSelector(".cw-memos audio", { state: "attached", timeout: 15000 });
      const heard = await f.evaluate(() => new Promise((ok) => { const a = document.querySelector(".cw-memos audio"); a.muted = true; a.addEventListener("playing", () => ok("playing")); a.addEventListener("error", () => ok("error " + (a.error && a.error.message))); a.play().catch((e) => ok(String(e))); setTimeout(() => ok("nothing"), 8000); }));
      assert.equal(heard, "playing");
      await f.evaluate(() => document.querySelector(".cw-memos").scrollIntoView({ block: "center" }));
      await shot(o.page, "more-iphone13-memo_saved");
      // another person on the customer, from the same page
      await f.click("[data-person-new]");
      await f.fill("[data-person] [name=name]", "Sam Example");
      await f.fill("[data-person] [name=role]", "Property manager");
      await f.fill("[data-person] [name=phone]", "763 555 0142");
      await f.click("[data-person] [type=submit]");
      await f.waitForSelector("[data-person-i]");
      await f.evaluate(() => document.querySelector("[data-person-i]").scrollIntoView({ block: "center" }));
      assert.deepEqual(await screenProblems(f), [], "the cards");
      await shot(o.page, "more-iphone13-person_saved");
      await f.click("[data-person-i]");
      await f.click("[data-person] [data-drop]");
      await f.click(".sheet .btn.danger:not([data-drop])");
      await f.waitForFunction(() => !document.querySelector("[data-person-i]"));
      await o.clean();
    } finally { await o.close(); }
  } finally { await browser.close(); await srv.close(); }
});
