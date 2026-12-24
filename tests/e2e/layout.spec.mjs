// Phone and desk checks of the Nov 2026 layout, then the owner's "make it
// like Rotor" and, Nov 15, "like Flyra's": Flyra's floating bar, labelled
// (Home · Schedule · Inbox · Map · Menu) and the round outlined +, the Menu
// sheet (Customers, Leads, Pipelines there, top-level), the top bar of a top-level screen (the hamburger, search, the
// time, help, the person), the + overlay with search, large titles, a
// person's own tab bar (Customize Tabs), the one-time "What moved" toast,
// Dark by default and Light from the person's initials; the contact page
// (Rotor's: the name and pills, Details | Activity, the stat card, contact
// rows, cards; both side by side and a name that stays put on a desk); the Visit's one big button
// (fixed at the bottom, On my way → Start → Finish, Start with no signal,
// "Saved, will send when online", the changes replaying when signal comes
// back) and its quick row. iPhone 13 and SE as owner and tech, 1440 x 900
// and 1024 x 768 on a desk. `npm run e2e`; E2E_SHOTS=<dir> saves screenshots.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { start } from "./server.mjs";
import { launch, phone, signIn, crmFrame, goTo, settled, title, screenProblems, badLinks, shot, noInstallCard, openDrawer, drawerGo } from "./kit.mjs";

let srv, browser, seeded;
before(async () => { srv = await start(); seeded = await srv.seed(); browser = await launch(); });
after(async () => { await browser?.close(); await srv?.close(); });

async function open(login, device = "iphone13", { office = false, keepMoved = false } = {}) {
  const p = await phone(browser, srv, { device, office });
  await signIn(p, login);
  await p.page.goto("/office");
  const f = await crmFrame(p.page);
  await settled(f);
  await noInstallCard(p.page);
  if (!keepMoved) { const x = await f.$("[data-moved-x]"); if (x) await x.click(); }
  return { p, page: p.page, f };
}
const toastSays = (f, re) => f.waitForFunction((src) => new RegExp(src).test((document.querySelector(".toasts") || {}).textContent || ""), re.source, { timeout: 8000 });
const box = (f, sel) => f.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right }; });
async function server(p, apiPath) {
  const cookie = (await p.ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await fetch(srv.url + "/api/crm" + apiPath, { headers: { cookie, "x-crm": "1" } });
  return (await res.json()).data;
}

for (const device of ["iphone13", "iphonese"]) {
  test(`the phone shell (${device}): Flyra's bar, What moved once, the Menu, the top bar, the + with search, large titles, my own tabs, Light and Dark`, async () => {
    const { p, page, f } = await open("olive", device, { office: true, keepMoved: true });
    try {
      // Flyra's bar, icons only (Dec 24: "no words under the tabs"; the words for screen readers), the current place in a lighter pill
      assert.deepEqual(await f.$$eval("#tabs [data-tab]", (els) => els.map((e) => e.querySelector(".tl").textContent)), ["Home", "Schedule", "Inbox", "Map", "Menu"]);
      assert.ok(await f.evaluate(() => document.getElementById("app").classList.contains("rs-shell")), "the floating bar is on");
      for (const k of ["home", "schedule", "inbox", "map", "menu"]) {
        const [ic, l] = await Promise.all([box(f, `#tabs [data-tab="${k}"] svg`), box(f, `#tabs [data-tab="${k}"] .tl`)]);
        assert.ok(l.w <= 1 && l.h <= 1 && ic.w >= 24, `${k}: its icon alone, no word`);
      }
      const pill = (k) => f.$eval(`#tabs [data-tab="${k}"]`, (e) => getComputedStyle(e).backgroundColor);
      assert.notEqual(await pill("home"), "rgba(0, 0, 0, 0)", "the current place sits in a lighter pill");
      assert.equal(await pill("inbox"), "rgba(0, 0, 0, 0)", "the others don't");
      assert.equal(await f.evaluate(() => document.documentElement.dataset.theme), "light", "white first (the owner: \"make it white, not black\")");
      assert.equal(await f.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(238, 238, 242)", "a faint grey canvas (Polish 3)");
      const bar = await box(f, "#tabs");
      const fab = await box(f, "#fab");
      const vh = await f.evaluate(() => innerHeight);
      assert.ok(bar.bottom < vh && bar.x > 0, "a floating pill, inset from the edges");
      assert.ok(fab.x >= bar.right, "the round + beside it, on the right");
      assert.ok(Math.abs((fab.y + fab.h / 2) - (bar.y + bar.h / 2)) < 4, "level with the bar");
      assert.equal(fab.w, 56, "Flyra's round +");
      assert.deepEqual(await f.$eval("#fab", (e) => { const c = getComputedStyle(e); return [/^linear-gradient\(rgba\(255, 255, 255, 0\.\d+\)/.test(c.backgroundImage), c.borderTopWidth, c.borderTopStyle, c.borderRadius]; }), [true, "1px", "solid", "50%"], "its own round button with a thin outline, clear glass, not filled red");
      assert.equal(await f.getAttribute('#tabs [data-tab="home"]', "aria-current"), "page");
      // the top of a top-level screen (Dec 24, the owner: "nothing up there except just a thing that says Home, and then
      // on the right side ... a search"): the title, and one round search in the right corner; the rest is the Menu's
      assert.equal(await title(f), "Home");
      assert.ok(await f.isVisible("#top-title"), "the title shows");
      assert.ok(await f.isVisible("#top-bar [data-tb-search]"), "the search");
      for (const sel of ["#top-bar [data-tb-menu]", "#top-bar [data-tb-help]", "#top-bar [data-tb-me]", "#tb-time"]) assert.equal(await f.$(sel), null, sel);
      const [st, ss] = await Promise.all([box(f, "#top-title"), box(f, "#top-bar [data-tb-search]")]);
      assert.ok(ss.right >= (await f.evaluate(() => innerWidth)) - 24 && ss.x > st.x, "the search in the right corner");
      assert.equal(await f.$eval("#top-bar [data-tb-search]", (e) => getComputedStyle(e).backdropFilter !== "none"), true, "frosted glass");
      // What moved: once, as a toast (never a banner over Home)
      await toastSays(f, /Menu holds everything/);
      assert.equal(await f.$("#moved"), null, "no banner");
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-shell-home-${device}`);
      await page.reload();
      const g = await crmFrame(page);
      await settled(g);
      await g.waitForTimeout(1600);
      assert.doesNotMatch(await g.evaluate(() => (document.querySelector(".toasts") || {}).textContent || ""), /Menu holds everything/, "not again on this phone");
      // the Menu: a sheet up from the bottom, nearly the whole height, its cards
      await openDrawer(g);
      const dr = await box(g, ".fm-sheet");
      const vw = await g.evaluate(() => innerWidth);
      assert.ok(dr.x === 0 && dr.w === vw && Math.abs(dr.bottom - vh) < 1 && dr.h >= vh - 60, `a sheet from the bottom (${JSON.stringify(dr)})`);
      assert.equal(await g.$$eval(".fm-sheet .fm-grp", (els) => els.length), 7, "seven cards");
      assert.ok(await g.$('.fm-sheet a[href="#/settings"]'), "Settings");
      await shot(page, `layout-menu-${device}`);
      // the Leaderboard: its own row
      await drawerGo(g, "/leaderboard", { open: false });
      await settled(g, { hash: "#/leaderboard" });
      assert.equal(await g.getAttribute('#tabs [data-tab="menu"]', "aria-current"), "page", "the Menu is lit on what it opens");
      assert.ok(await g.$(".rp-row"), "the Leaderboard's reps");
      assert.deepEqual(await screenProblems(g), []);
      await shot(page, `layout-leaderboard-${device}`);
      // (a section's "..." screen sits deeper: a back button, no top bar)
      assert.equal(await g.isVisible("#top-back"), true);
      // the Menu tab opens it on any screen; Escape closes it
      // (back: where the Menu was opened, Home)
      await g.click("#top-back");
      await settled(g, { hash: "#/today" });
      await goTo(g, "/reports");
      await openDrawer(g);
      await page.keyboard.press("Escape");
      await g.waitForFunction(() => !document.querySelector(".fm-sheet"));
      // the +: the screen blurs, search on top, the things to make above the +
      await g.click("#fab");
      await g.waitForSelector(".qk.on");
      assert.deepEqual(await g.$$eval(".qk-pill span:last-child", (els) => els.map((e) => e.textContent)), ["Lead", "Customer", "Quote", "Job", "Request", "Task", "Invoice", "Plan"], "one list, the most used first (Lead and Customer two buttons)");
      await g.fill("#qk-q", "Newlead");
      await g.waitForSelector(".qk-res:not([hidden]) a", { timeout: 5000 });
      assert.deepEqual(await screenProblems(g), [], "the + overlay passes the phone checks");
      await shot(page, `layout-plus-${device}`);
      await g.click(".qk-x");
      await g.waitForFunction(() => !document.querySelector(".qk"));
      // large titles and round buttons on a screen the Menu opens (top-level: no back button); a back arrow deeper in
      await drawerGo(g, "/contacts");
      await settled(g, { hash: "#/contacts" });
      assert.equal(await title(g), "Customers");
      assert.ok(await g.evaluate(() => document.getElementById("app").classList.contains("big-top")));
      assert.equal(await g.isVisible("#top-back"), false, "top-level: no back button");
      assert.ok(await g.isVisible("#top-rnd .rnd.coral"), "a coral + for a new customer");
      assert.equal(await g.isVisible("#top-bar [data-tb-search]"), false, "the list's own search stands in for the top's");
      assert.deepEqual(await g.$$eval("#top-rnd .rnd-own .rnd", (els) => els.map((e) => e.dataset.own)), ["find", "filter", "more"], "the round buttons: search, filter, and the \"...\" (Select, Export, Merge review); the Archived are a tile (Track 2)");
      assert.equal(await g.isVisible("#ct-q"), false, "no search bar under the title until the round search button asks");
      await g.click('#top-rnd [data-own="find"]');
      assert.equal(await g.isVisible("#ct-q"), true);
      assert.ok(await g.$("#ct-list .rs-lrow a.rs-lr-main"), "customers as two-line rows (Row2)");
      assert.deepEqual(await screenProblems(g), []);
      await shot(page, `layout-customers-${device}`);
      // my own tabs (#/tab-bar: Customize Tabs as a page)
      await goTo(g, "/tab-bar");
      await g.click('[data-ctb-out="map"]');
      await g.click('[data-ctb-in="quotes"]');
      await g.click("[data-save]");
      await toastSays(g, /saved/);
      assert.deepEqual(await g.$$eval("#tabs [data-tab]", (els) => els.map((e) => e.dataset.tab)), ["home", "schedule", "inbox", "quotes", "menu"]);
      assert.deepEqual((await server(p, "/me")).nav, ["home", "schedule", "inbox", "quotes", "menu"], "kept on the server");
      assert.equal(await g.$('[data-ctb-in="visits"], [data-ctb-out="visits"]'), null, "Visits is the Schedule's List now: not a place of its own");
      await g.click("[data-standard]");
      await g.waitForFunction(() => [...document.querySelectorAll("#tabs [data-tab]")].map((e) => e.dataset.tab).join() === "home,schedule,inbox,map,menu", null, { timeout: 8000 });
      assert.deepEqual((await server(p, "/me")).nav, ["home", "schedule", "inbox", "map", "menu"], "the standard bar again");
      // Dark (Flyra's) from the person's initials, on this phone; Light again
      await goTo(g, "/today");
      await openDrawer(g);
      await g.click(".fm-sheet [data-fm-me]");
      await g.waitForSelector(".sheet.on [data-theme-btn]");
      await g.click(".sheet.on [data-theme-btn]");
      await g.click('[data-theme-pick="dark"]');
      assert.equal(await g.evaluate(() => document.documentElement.dataset.theme), "dark");
      assert.equal(await g.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(17, 18, 20)", "the near-black canvas");
      assert.deepEqual(await screenProblems(g), []);
      await page.reload();
      const h = await crmFrame(page);
      await settled(h);
      assert.equal(await h.evaluate(() => document.documentElement.dataset.theme), "dark", "kept on this phone");
      await h.evaluate(() => localStorage.setItem("crm-theme", "light"));
      await p.clean();
    } finally { await p.close(); }
  });
}

test("a tech's bar is the tech app's: Today · Inbox · Time · Pay · Me, no Menu, no What moved", async () => {
  const { p, page, f } = await open("theo", "iphonese", { keepMoved: true });
  try {
    assert.deepEqual(await f.$$eval("#tabs [data-tab]", (els) => els.map((e) => e.dataset.tab)), ["today", "inbox", "time", "pay", "me"]);
    assert.equal(await f.$("#moved"), null);
    assert.deepEqual(await screenProblems(f), []);
    await shot(page, "layout-tech-today-iphonese");
    await p.clean();
  } finally { await p.close(); }
});

for (const device of ["iphone13", "iphonese"]) {
  test(`the customer page (${device}): Rotor's phone page (Details | Service | Activity), the pencil's sheet and the red +`, async () => {
    const { p, page, f } = await open("olive", device);
    try {
      await goTo(f, `/contacts/${seeded.contacts.plan}`);
      await f.waitForFunction(() => !document.querySelector("#view .ct-loading"), null, { timeout: 10000 });
      assert.deepEqual(await f.$$eval('#view [data-seg="ctab"]', (els) => els.map((e) => e.dataset.key)), ["details", "service", "activity"], "Rotor's phone tabs");
      assert.deepEqual(await f.$$eval("#ct-stat .ct-sv-l", (els) => els.map((e) => e.textContent)), ["Type", "Sale value", "Frequency", "Source"]);
      assert.equal(await f.textContent(".rs-name .pill"), "Active");
      assert.equal(await f.$(".ct-since"), null, "Rotor's: the name and Active only (Customer since is under More details)");
      assert.deepEqual(await f.$$eval("#ct-reach .ct-cr-l", (els) => els.map((e) => e.textContent)), ["Phone", "Email", "Primary property"]);
      assert.ok(await f.$("#ct-reach [data-ct-phone]") && await f.$("#ct-reach .ct-cr-cp[data-copy]"), "the phone (a tap calls or texts) and a round copy");
      assert.equal(await f.$(".ct-quick, [data-to-lead], .ct-foot-btns"), null, "no quick row, no foot buttons");
      assert.equal(await f.isVisible("#top-back"), true, "the round back button");
      assert.deepEqual(await f.$$eval("#top-act [data-top-tool]", (els) => els.map((e) => e.getAttribute("aria-label"))), ["Edit"], "the round pencil only");
      assert.equal(await f.$("#top-more"), null, "no round ...");
      assert.equal(await f.isVisible("#fab"), false, "the bar's + steps aside");
      assert.ok(await f.isVisible(".ct-fab"), "Rotor's red +");
      assert.equal(await f.$eval(".ct-fab", (e) => getComputedStyle(e).backgroundColor), "rgb(251, 77, 61)", "the logo red");
      assert.ok((await box(f, "#top-title")).w <= 1, "no title in sight: the name is the page's own (the h1 stays for screen readers)");
      const cardsOf = (pane) => f.$$eval(`[data-pane="${pane}"] [data-card]`, (els) => els.map((e) => e.dataset.card));
      const det = await cardsOf("details");
      for (const must of ["payment", "notes", "about", "properties", "files"]) assert.ok(det.includes(must), `${must} on Details (${det.join(", ")})`);
      assert.deepEqual(await screenProblems(f), []);
      assert.deepEqual(await badLinks(f), []);
      await shot(page, `layout-contact-${device}`);
      // Service: Rotor's order, a caps label over each card
      await f.click('[data-seg="ctab"][data-key="service"]');
      const svc = await cardsOf("service");
      const want = ["plan", "visits", "pending", "cycles", "invoices", "quotes", "requests"];
      assert.deepEqual(svc.filter((x) => want.includes(x)), want, `in Rotor's order (${svc.join(", ")})`);
      assert.match(await f.textContent('[data-card="pending"] .rs-label'), /Pending Jobs \(4\)/);
      assert.ok(await f.isVisible('[data-card="pending"] .ct-pj:first-child .rs-pb.red'), "Schedule on the next one");
      assert.ok(await f.$('[data-card="plan"] .ct-plc .rnd[aria-label^="Agreement"]'), "the agreement's round icon");
      assert.equal(await f.isVisible('[data-pane="details"]'), false, "one tab at a time");
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-contact-service-${device}`);
      // a pending job's "...": Schedule and Delay
      await f.click('[data-card="pending"] [data-pend-more]');
      await f.waitForSelector(".sheet.on [data-job-delay]");
      await f.click(".sheet.on [data-sheet-x]");
      await f.waitForFunction(() => !document.querySelector(".sheet.on"));
      // Activity: the timeline, the consent card
      await f.click('[data-seg="ctab"][data-key="activity"]');
      assert.equal(await f.isVisible('[data-pane="activity"]'), true);
      assert.equal(await f.isVisible('[data-pane="service"]'), false);
      assert.ok(await f.isVisible("#ct-card-activity"));
      assert.ok(await f.isVisible("#ct-card-consent"));
      for (const must of ["followups", "deals"]) assert.ok((await cardsOf("activity")).includes(must), must);
      assert.deepEqual(await screenProblems(f), []);
      // the red +: what can be made for them
      await f.click(".ct-fab");
      await f.waitForSelector(".sheet.on .rs-act");
      let rows = await f.$$eval(".sheet.on .rs-act-l", (els) => els.map((e) => e.textContent));
      for (const want2 of ["Book a job", "New quote", "New plan", "New invoice", "Add credit", "Text a card link", "Log a call", "Start a follow-up", "New task", "Add a note", "Add a property"]) assert.ok(rows.includes(want2), `${want2} on the +: ${rows.join(", ")}`);
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-contact-new-${device}`);
      await f.click(".sheet.on [data-sheet-x]");
      await f.waitForFunction(() => !document.querySelector(".sheet.on"));
      // the pencil: every other change
      await f.click("#top-act [data-top-tool]");
      await f.waitForSelector(".sheet.on .rs-act");
      rows = await f.$$eval(".sheet.on .rs-act-l", (els) => els.map((e) => e.textContent));
      for (const want2 of ["Edit details", "Owner", "Texts and email", "Automations", "Merge with...", "Open their portal", "Mark as test contact", "Convert to Lead", "Archive"]) assert.ok(rows.includes(want2), `${want2} in the pencil's sheet: ${rows.join(", ")}`);
      assert.equal(rows[rows.length - 1], "Archive", "Archive red, last");
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-contact-more-${device}`);
      await f.click(".sheet.on [data-sheet-x]");
      // an old link to a tab opens its card
      await goTo(f, `/contacts/${seeded.contacts.plan}?tab=money`);
      await f.waitForFunction(() => { const m = document.getElementById("ct-mod-money"); return m && !m.closest(".ct-pane.off") && m.closest('[data-pane="service"]'); }, null, { timeout: 10000 });
      await p.clean();
    } finally { await p.close(); }
  });
}

for (const device of ["desk1440", "desk1024"]) {
  test(`on a desk (${device}): Rotor's two columns when there's room (the profile stays put); the Visit's actions in its header`, async () => {
    const { p, page, f } = await open("olive", device);
    try {
      await goTo(f, `/contacts/${seeded.contacts.lead}`);
      await f.waitForFunction(() => !document.querySelector(".ct-loading"), null, { timeout: 10000 });
      const holder = (await f.$("#pane:not([hidden]) .ct-page")) ? "#pane" : "#view";
      const prof = await box(f, `${holder} .ct-prof`);
      const main = await box(f, `${holder} .ct-main`);
      if (device === "desk1440") {
        assert.ok(main.x > prof.x + prof.w - 1 && Math.abs(main.y - prof.y) < 8, "two columns: the tabs beside the profile");
        assert.equal(await f.isVisible(`${holder} .ct-seg`), true, "Rotor's tabs, underlined");
      }
      const before = await box(f, `${holder} .ct-head`);
      await f.evaluate((h) => { document.querySelector(h).scrollTop = 900; }, holder);
      await f.waitForTimeout(200);
      const afterScroll = await box(f, `${holder} .ct-head`);
      // (Rotor's left column holds at the top of the page while the tab scrolls)
      if (device === "desk1440") assert.ok(afterScroll.y >= 50 && afterScroll.y <= before.y, `the name stays in sight (${before.y} → ${afterScroll.y})`);
      assert.deepEqual(await screenProblems(f), []);
      await f.evaluate((h) => { document.querySelector(h).scrollTop = 0; }, holder);
      await shot(page, `layout-contact-${device}`);
      // the sidebar is the sections in the Menu's order: Service opens on its first tab, Jobs a tab of it
      assert.ok(await f.isVisible('#side [data-path="/today"]'));
      await f.click('#side [data-sec="service"]');
      await settled(f, { hash: "#/requests" });
      assert.ok(await f.isVisible('#subnav a[href="#/jobs"]'), "Jobs, a tab of Service");
      await goTo(f, `/visits/${seeded.visits[2]}`);
      const q = await box(f, ".vb-quick");
      const go = await box(f, ".vb-head");
      assert.ok(q.y >= go.y && q.bottom <= go.bottom, "the quick buttons in the page's header");
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-visit-office-${device}`);
      await shot(page, `layout-sidebar-${device}`);
      await p.clean();
    } finally { await p.close(); }
  });
}

for (const [device, login, n] of [["iphone13", "theo", 2], ["iphonese", "tess", 1]]) {
  test(`the Visit on a phone (${device}, ${login}): Rotor's visit card first, the red Start visit and the grey On My Way; with no signal Start, saved and replayed`, async () => {
    const id = seeded.visits[n];
    const { p, page, f } = await open(login, device);
    try {
      await goTo(f, `/visits/${id}`);
      await f.waitForSelector(".jp-visit .jp-go .jp-pill.red");
      assert.deepEqual(await f.$$eval(".jp-visit .jp-go .jp-pill", (els) => els.map((e) => e.textContent.trim())), ["Start visit", "On My Way"]);
      assert.ok(await f.$(".jp-visit + .rs-person + .rs-addr"), "the visit, the customer, the address (Rotor's order)");
      const go = await box(f, ".jp-go .jp-pill.red");
      assert.ok(go.h >= 48, `a big pill (${JSON.stringify(go)})`);
      assert.equal(await f.$eval(".jp-go .jp-pill.red", (el) => getComputedStyle(el).backgroundColor), "rgb(251, 77, 61)", "the pill the logo's red");
      assert.equal(await f.$(".vb-quick, .vb-go"), null, "no quick row, no fixed button: Rotor's card");
      assert.deepEqual(await screenProblems(f), []);
      await shot(page, `layout-visit-${device}`);
      // no signal: On My Way waits (it texts the customer); Start works and is kept on the phone
      await p.ctx.setOffline(true);
      await f.waitForFunction(() => navigator.onLine === false);
      await f.waitForFunction(() => /No signal: On My Way texts the customer/.test((document.querySelector(".jp-visit") || {}).textContent || ""));
      await f.click(".jp-go .jp-pill.red");
      await toastSays(f, /Saved, will send when online/);
      await f.waitForFunction(() => (document.querySelector(".jp-go .jp-pill.red") || {}).textContent.trim() === "Complete visit");
      assert.ok(await f.$(".jp-visit .tf-wait"), "what waits, said in the visit card");
      // (a blocked Complete visit says what's left; it is aria-disabled, so the click is forced)
      await f.click(".jp-go .jp-pill.red", { force: true });
      await toastSays(f, /Finish the checklist first/);
      await shot(page, `layout-visit-offline-${device}`);
      assert.equal((await server(p, `/visits/${id}`)).visit.status, "scheduled", "the server hasn't heard yet");
      // signal again: it goes out
      await p.ctx.setOffline(false);
      for (let i = 0; i < 60; i++) { const v = (await server(p, `/visits/${id}`)).visit; if (v.status === "in_progress") break; await page.waitForTimeout(300); }
      assert.equal((await server(p, `/visits/${id}`)).visit.status, "in_progress");
      await p.clean({ allow: [/ERR_INTERNET_DISCONNECTED|Failed to fetch/] });
    } finally { await p.close(); }
  });
}
