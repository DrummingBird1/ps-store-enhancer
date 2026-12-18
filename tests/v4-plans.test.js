/**
 * Purchases and savings, priorities and groups, the monthly budget, release dates and pre-orders:
 * the pure rules (extension/data/plans.js), the page reader, and the service worker's handlers and alerts.
 */
const fs = require("fs");
const path = require("path");
const Plans = require("../extension/data/plans.js");
const PageData = require("../extension/store/page-data.js");
const { createEnv } = require("./support/sw-env");

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 18, 12);
const TODAY = Math.floor(NOW / DAY);
const ENV_NOW = Date.UTC(2026, 9, 15, 12); // the clock of tests/support/sw-env.js
const P = "EP0700-CUSA12345_00-ABCDEFGHIJKLMNOP";
const url = (locale, p = `product/${P}`) => `https://store.playstation.com/${locale}/${p}`;
const wish = (o) => ({ name: "Foo Game", storeUrl: url("en-us"), conceptId: "123", productId: P, region: "US", addedAt: 1, targets: [], note: "", psPrice: null, armed: {}, ...o });
const boot = async (local = {}, sync = {}) => {
  const env = createEnv({ local: { pse_schema: 4, ...local }, sync }).loadServiceWorker();
  await env.settle();
  return env;
};
const page = (env, x) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Foo Game", game: { conceptId: "123", productId: P, region: "US", locale: "en-us" }, storeUrl: url("en-us"), currency: "USD", source: "page-json", ...x });
afterEach(() => jest.restoreAllMocks());

describe("purchases", () => {
  test("a purchase is checked: name, currency, a price of 0 or more, a full price not below it, a day not in the future", () => {
    const ok = Plans.cleanPurchase({ name: " Hades ", price: 12.5, full: 25, currency: "usd", day: TODAY - 3, region: "US", productId: P }, NOW);
    expect(ok).toMatchObject({ name: "Hades", price: 12.5, full: 25, currency: "USD", day: TODAY - 3, region: "US", productId: P });
    expect(ok.id).toMatch(/^[a-z0-9]{6,24}$/);
    expect(Plans.cleanPurchase({ name: "Free one", price: 0, currency: "USD" }, NOW)).toMatchObject({ price: 0, full: null, day: TODAY });
    for (const bad of [
      { name: "", price: 1, currency: "USD" },
      { name: "A", price: -1, currency: "USD" },
      { name: "A", price: 1, currency: "US" },
      { name: "A", price: 30, full: 20, currency: "USD" },
      { name: "A", price: 1, currency: "USD", day: TODAY + 5 },
      { name: "A", price: "x", currency: "USD" }
    ]) expect(Plans.cleanPurchase(bad, NOW)).toBeNull();
  });

  test("savings, spending by month and the average discount, per currency, never added across currencies", () => {
    const list = [
      { name: "A", price: 20, full: 40, currency: "USD", day: TODAY },
      { name: "B", price: 30, full: 30, currency: "USD", day: TODAY - 40 },
      { name: "C", price: 10, full: null, currency: "USD", day: TODAY - 400 },
      { name: "D", price: 100, full: 200, currency: "ILS", day: TODAY }
    ];
    const [usd, ils] = Plans.summarisePurchases(list, NOW);
    expect(usd).toMatchObject({ currency: "USD", count: 3, spent: 60, full: 80, saved: 20, onSale: 1, avgOff: 50 });
    expect(usd.months).toHaveLength(12);
    expect(usd.months[11]).toEqual({ month: "2026-12", spent: 20 });
    expect(usd.months[10]).toEqual({ month: "2026-11", spent: 30 }); // 40 days back from 18 December
    expect(usd.months.reduce((n, m) => n + m.spent, 0)).toBe(50); // the purchase of over a year ago is not in the months
    expect(ils).toMatchObject({ currency: "ILS", spent: 100, saved: 100, avgOff: 50 });
    expect(Plans.spentThisMonth(list, "USD", NOW)).toBe(20);
  });
});

describe("priorities, groups and the budget", () => {
  test("groups: unique without case, trimmed, at most 12 of 40 characters; a priority is must or maybe", () => {
    expect(Plans.cleanGroups([" RPG ", "rpg", "Co-op", "", 5, "x".repeat(60)])).toEqual(["RPG", "Co-op", "x".repeat(40)]);
    expect(Plans.cleanGroups(Array.from({ length: 20 }, (_, i) => `g${i}`))).toHaveLength(12);
    expect(Plans.cleanPriority("must")).toBe("must");
    expect(Plans.cleanPriority("high")).toBeNull();
    expect(Plans.groupsOf([{ groups: ["b", "A"] }, { groups: ["a", "C"] }], "en")).toEqual(["A", "b", "C"]);
  });

  test("the price at the target follows the kind of target", () => {
    const ps = (kind, value) => ({ platform: "ps", kind, value, currency: "USD" });
    const w = (targets, psPrice = { amount: 60, orig: null, currency: "USD" }, low = null) => ({ targets, psPrice, low });
    expect(Plans.priceAtTarget(w([]))).toBe(60);
    expect(Plans.priceAtTarget(w([ps("price", 40)]))).toBe(40);
    expect(Plans.priceAtTarget(w([ps("price", 80)]))).toBe(60); // never above today's price
    expect(Plans.priceAtTarget(w([ps("percent", 25)]))).toBe(45);
    expect(Plans.priceAtTarget(w([ps("percent", 50)], { amount: 40, orig: 80, currency: "USD" }))).toBe(40);
    expect(Plans.priceAtTarget(w([ps("low", null)], undefined, 35))).toBe(35);
    expect(Plans.priceAtTarget(w([ps("sale", null)]))).toBe(60);
    expect(Plans.priceAtTarget({ targets: [], psPrice: null })).toBeNull();
  });

  test("the budget plan counts one currency, takes this month's spending off, and fits must-haves first", () => {
    const g = (name, amount, o = {}) => ({ name, targets: [], psPrice: { amount, currency: "USD" }, ...o });
    const list = [g("Big", 70), g("Must", 50, { priority: "must" }), g("Sale", 20, { sale: true }), g("Cheap", 10), g("Maybe", 5, { priority: "maybe" }), { name: "Other", psPrice: { amount: 9, currency: "EUR" }, targets: [] }, { name: "None", psPrice: null, targets: [] }];
    const plan = Plans.budgetPlan(list, { amount: 100, currency: "USD" }, 15);
    expect(plan).toMatchObject({ currency: "USD", amount: 100, spent: 15, left: 85, now: 155, priced: 5, unpriced: 2 });
    expect(plan.fits.map((x) => x.name)).toEqual(["Must", "Sale", "Cheap", "Maybe"]); // 85: 50 + 20 + 10 + 5
    expect(Plans.budgetPlan(list, null, 0)).toBeNull();
    expect(Plans.cleanBudget({ amount: "50", currency: "usd" })).toEqual({ amount: 50, currency: "USD" });
    expect(Plans.cleanBudget({ amount: 0, currency: "USD" })).toBeNull();
  });
});

describe("release dates and pre-orders", () => {
  test("states: upcoming with the days left, today, out for 30 days, then nothing", () => {
    expect(Plans.releaseState({ release: { day: TODAY + 3 } }, NOW)).toEqual({ state: "upcoming", days: 3 });
    expect(Plans.releaseState({ release: { day: TODAY } }, NOW)).toEqual({ state: "today", days: 0 });
    expect(Plans.releaseState({ release: { day: TODAY - 10 } }, NOW)).toEqual({ state: "out", days: 10 });
    expect(Plans.releaseState({ release: { day: TODAY - 40 } }, NOW)).toBeNull();
    expect(Plans.cleanRelease({ day: TODAY + 6 * 366 }, NOW)).toBeNull();
  });

  test("a pre-order drop is told when the price goes below what was recorded, once per new low", () => {
    const item = { release: { day: TODAY + 30, preOrder: true }, psPrice: { amount: 70, currency: "USD" }, armed: {} };
    expect(Plans.preOrderDrop(item, { amount: 60, currency: "USD" }, NOW)).toEqual({ from: 70, to: 60, currency: "USD" });
    expect(Plans.preOrderDrop(item, { amount: 70, currency: "USD" }, NOW)).toBeNull();
    expect(Plans.preOrderDrop(item, { amount: 60, currency: "EUR" }, NOW)).toBeNull();
    expect(Plans.preOrderDrop({ ...item, armed: { preorder: { amount: 60, currency: "USD" } }, psPrice: { amount: 65, currency: "USD" } }, { amount: 62, currency: "USD" }, NOW)).toBeNull();
    expect(Plans.preOrderDrop({ ...item, release: { day: TODAY + 30, preOrder: false } }, { amount: 60, currency: "USD" }, NOW)).toBeNull();
    // Once the game is out, a lower price is an ordinary sale, even when the last page said pre-order
    expect(Plans.preOrderDrop({ ...item, release: { day: TODAY - 10, preOrder: true } }, { amount: 40, currency: "USD" }, NOW)).toBeNull();
    expect(Plans.preOrderDrop({ ...item, release: { day: TODAY, preOrder: true } }, { amount: 40, currency: "USD" }, NOW)).toBeNull();
  });

  test("days and months follow the user's own calendar, not UTC", () => {
    const at = Date.UTC(2026, 10, 30, 23, 30); // 30 Nov 23:30 UTC
    const spy = jest.spyOn(Date.prototype, "getTimezoneOffset");
    spy.mockReturnValue(-600); // Sydney: already 1 December
    expect(Plans.monthOf(Plans.localDay(at))).toBe("2026-12");
    const dec1 = Plans.localDay(at);
    expect(Plans.spentThisMonth([{ price: 10, currency: "USD", day: dec1 }, { price: 7, currency: "USD", day: dec1 - 1 }], "USD", at)).toBe(10);
    expect(Plans.summarisePurchases([{ price: 10, full: null, currency: "USD", day: dec1 }], at)[0].months.at(-1)).toEqual({ month: "2026-12", spent: 10 });
    spy.mockReturnValue(300); // New York: still 30 November
    expect(Plans.monthOf(Plans.localDay(at))).toBe("2026-11");
  });

  test("a release given as midnight in Japan or in the US is that day in that country", () => {
    const block = (cache) => JSON.stringify({ args: { conceptId: "123" }, cache });
    const product = (o) => ({ __typename: "Product", name: "Foo Game", invariantName: "Foo Game", concept: { __ref: "Concept:123" }, ...o });
    const at = (iso) => PageData.fromHtml(`<script id="env:1">${block({ [`Product:${P}`]: product({ releaseDate: iso }) })}</script>`, { path: `/ja-jp/product/${P}`, now: NOW }).data.release;
    expect(at("2026-11-18T15:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY)); // 19 Nov, 00:00 in Japan
    expect(at("2026-11-19T05:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY)); // 19 Nov, 00:00 in New York
    const atIn = (locale, iso) => PageData.fromHtml(`<script id="env:1">${block({ [`Product:${P}`]: product({ releaseDate: iso }) })}</script>`, { path: `/${locale}/product/${P}`, now: NOW }).data.release;
    expect(atIn("en-nz", "2026-11-18T11:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY)); // 19 Nov, 00:00 in New Zealand's summer (UTC+13)
    expect(atIn("en-us", "2026-11-19T15:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY)); // a set hour of the day in the US
    expect(atIn("en-gb", "2026-11-19T00:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY));
    expect(atIn("en-sg", "2026-11-18T16:00:00Z")).toBe(Math.floor(Date.UTC(2026, 10, 19) / DAY)); // a country not listed: midnight within ±12 hours
  });

  test("a monthly budget may be larger than any single price", () => {
    expect(Plans.cleanBudget({ amount: 30000, currency: "INR" })).toEqual({ amount: 30000, currency: "INR" });
    expect(Plans.cleanBudget({ amount: 8000, currency: "USD" })).toEqual({ amount: 8000, currency: "USD" });
    expect(Plans.cleanBudget({ amount: 1e9, currency: "USD" })).toBeNull();
  });

  test("the store page's own data gives the release day and the pre-order flag (shape seen on real pages)", () => {
    const block = (cache, args = { conceptId: "123" }) => JSON.stringify({ args, cache });
    const product = (o) => ({ __typename: "Product", name: "Foo Game", invariantName: "Foo Game", concept: { __ref: "Concept:123" }, ...o });
    const concept = { __typename: "Concept", name: "Foo Game", defaultProduct: { __ref: `Product:${P}` }, releaseDate: { __typename: "ReleaseDate", type: "DAY_MONTH_YEAR", value: "2027-03-05T05:00:00Z" } };
    const pre = PageData.fromHtml(`<script id="env:1">${block({ [`Product:${P}`]: product({ releaseDate: "2027-03-04T05:00:00Z", webctas: [{ type: "ADD_TO_CART", meta: { preOrder: true } }] }), "Concept:123": concept })}</script>`, { path: `/en-us/concept/123`, now: NOW }).data;
    expect(pre.release).toBe(Math.floor(Date.parse("2027-03-04T05:00:00Z") / DAY));
    expect(pre.preOrder).toBe(true);
    // No date on the edition: the concept's whole date; a month alone is not a day
    const conceptOnly = PageData.fromHtml(`<script id="env:1">${block({ [`Product:${P}`]: product({}), "Concept:123": concept })}</script>`, { path: `/en-us/concept/123`, now: NOW }).data;
    expect(conceptOnly.release).toBe(Math.floor(Date.parse("2027-03-05T05:00:00Z") / DAY));
    expect(conceptOnly.preOrder).toBe(false);
    const month = PageData.fromHtml(`<script id="env:1">${block({ [`Product:${P}`]: product({}), "Concept:123": { ...concept, releaseDate: { type: "MONTH_YEAR", value: "2027-03-01T00:00:00Z" } } })}</script>`, { path: `/en-us/concept/123`, now: NOW }).data;
    expect(month.release).toBeNull();
  });

  test("every saved real page still reads, and gives either a day or nothing", () => {
    const dir = path.join(__dirname, "fixtures", "ps-store");
    let read = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.startsWith("data-"))) {
      const loc = f.match(/data-(?:concept|product)-([a-z]{2}-[a-z]{2})/)[1];
      const html = fs.readFileSync(path.join(dir, f), "utf8");
      const id = (html.match(/"conceptId":"(\d+)"/) || [])[1];
      const r = PageData.fromHtml(html, { path: `/${loc}/concept/${id}`, now: NOW });
      if (!r.data) continue;
      read++;
      expect([f, r.data.release === null || Number.isInteger(r.data.release)]).toEqual([f, true]);
    }
    expect(read).toBeGreaterThanOrEqual(6); // the pages that carry the store's data (the others are older saved pages)
  });
});

describe("the service worker", () => {
  test("a purchase from the wishlist is kept, takes the game off the wishlist, marks it owned, and Undo brings it back", async () => {
    const env = await boot({ wishlist: [wish({ psPrice: { amount: 30, orig: 60, currency: "USD", seenAt: Date.now() } })] });
    const r = await env.send({ type: "ADD_PURCHASE", purchase: { name: "Foo Game", price: 30, full: 60, currency: "USD", region: "US", productId: P }, fromWishlist: { name: "Foo Game", productId: P, region: "US" }, markOwned: true });
    expect(r).toMatchObject({ ok: true, removed: true });
    expect(env.stores.local.purchases).toHaveLength(1);
    expect(env.stores.local.wishlist).toEqual([]);
    expect(env.stores.local.manual_owned).toEqual(["Foo Game"]);
    const lib = await env.send({ type: "GET_LIBRARY" });
    expect(lib.purchases[0]).toMatchObject({ name: "Foo Game", price: 30, full: 60 });
    await env.send({ type: "UNDO_REMOVE" });
    expect(env.stores.local.wishlist.map((w) => w.name)).toEqual(["Foo Game"]);
    expect(env.stores.local.purchases).toEqual([]);
    expect(env.stores.local.manual_owned).toEqual([]); // the owned game the purchase added goes too
  });

  test("Undo of a purchase keeps an owned game that was there before it", async () => {
    const env = await boot({ wishlist: [wish()], manual_owned: ["Foo Game"] });
    await env.send({ type: "ADD_PURCHASE", purchase: { name: "Foo Game", price: 30, currency: "USD" }, fromWishlist: { name: "Foo Game", productId: P, region: "US" }, markOwned: true });
    await env.send({ type: "UNDO_REMOVE" });
    expect(env.stores.local.manual_owned).toEqual(["Foo Game"]);
  });

  test("Bought in a dashboard opened before the game left the wishlist still keeps the purchase, and its Undo takes back only it", async () => {
    const env = await boot({ wishlist: [wish(), wish({ name: "Other", productId: null, conceptId: "9" })] });
    await env.send({ type: "REMOVE_MANY", from: "wishlist", games: [{ name: "Other", conceptId: "9", region: "US" }] }); // an older action
    expect(env.stores.local.wishlist).toHaveLength(1);
    await env.send({ type: "REMOVE_MANY", from: "wishlist", games: [{ name: "Foo Game", productId: P, region: "US" }] }); // in another tab
    const r = await env.send({ type: "ADD_PURCHASE", purchase: { name: "Foo Game", price: 30, currency: "USD" }, fromWishlist: { name: "Foo Game", productId: P, region: "US" }, markOwned: true });
    expect(r).toMatchObject({ ok: true, removed: false });
    expect(r.purchase).toMatchObject({ name: "Foo Game", price: 30 });
    expect(env.stores.local.purchases).toHaveLength(1);
    await env.send({ type: "UNDO_REMOVE" });
    expect(env.stores.local.purchases).toEqual([]);
    expect(env.stores.local.wishlist).toEqual([]); // neither game comes back: Undo was for the purchase
  });

  test("purchases or owned games damaged in storage do not stop a new purchase", async () => {
    const env = await boot({ purchases: { broken: true }, manual_owned: "nope" });
    const r = await env.send({ type: "ADD_PURCHASE", purchase: { name: "Bar", price: 5, currency: "USD" }, markOwned: true });
    expect(r.ok).toBe(true);
    expect(env.stores.local.purchases).toHaveLength(1);
    expect(env.stores.local.manual_owned).toEqual(["Bar"]);
  });

  test("Undo after a purchase typed in by hand takes back that purchase and the owned game, not an older action", async () => {
    const env = await boot({ manual_owned: ["Old One", "Other"] });
    await env.send({ type: "REMOVE_MANY", from: "owned", games: [{ name: "Old One" }] });
    expect(env.stores.local.manual_owned).toEqual(["Other"]);
    await env.send({ type: "ADD_PURCHASE", purchase: { name: "Bar", price: 5, currency: "USD" }, markOwned: true });
    expect(env.stores.local.manual_owned).toContain("Bar");
    await env.send({ type: "UNDO_REMOVE" });
    expect(env.stores.local.purchases).toEqual([]);
    expect(env.stores.local.manual_owned).toEqual(["Other"]); // the older removal of "Old One" is not undone
  });

  test("with the weekly digest chosen, a pre-order drop is not sent on its own but goes into the digest, once", async () => {
    const day = Math.floor(Date.now() / DAY) + 40;
    const env = await boot({ wishlist: [wish()] }, { digestMode: "weekly" });
    await page(env, { amount: 70, release: { day, preOrder: true } });
    await page(env, { amount: 50, release: { day, preOrder: true } });
    expect(env.calls.notifications).toHaveLength(0);
    await env.fireAlarm("pse-wishlist-digest");
    await env.settle();
    expect(env.calls.notifications.map((n) => n.title)).toEqual(["wishlistDigestTitle:"]);
    expect(env.calls.notifications[0].message).toContain("Foo Game");
    await page(env, { amount: 50, release: { day, preOrder: true } }); // the same low again
    await env.fireAlarm("pse-wishlist-digest");
    await env.settle();
    expect(env.calls.notifications).toHaveLength(1);
  });

  test("a pre-order drop that also meets a target is told once, and a new target does not forget it", async () => {
    const day = Math.floor(Date.now() / DAY) + 40;
    const env = await boot({ wishlist: [wish({ targets: [{ platform: "ps", kind: "sale" }] })] });
    await page(env, { amount: 70, orig: null, release: { day, preOrder: true } });
    await page(env, { amount: 60, orig: 70, pct: 14, release: { day, preOrder: true } });
    expect(env.calls.notifications).toHaveLength(1);
    expect(env.stores.local.wishlist[0].armed.preorder).toEqual({ amount: 60, currency: "USD" });
    await env.send({ type: "SET_WISHLIST_TARGET", gameName: "Foo Game", game: { productId: P, region: "US" }, targets: [{ platform: "ps", kind: "price", value: 20 }] });
    expect(env.stores.local.wishlist[0].armed.preorder).toEqual({ amount: 60, currency: "USD" });
    await page(env, { amount: 70, release: { day, preOrder: true } });
    await page(env, { amount: 60, release: { day, preOrder: true } }); // the low already told
    expect(env.calls.notifications).toHaveLength(1);
  });

  test("a game already out when its date is first seen is not announced days late", async () => {
    const out = Math.floor(ENV_NOW / DAY) - 4;
    const env = await boot({ wishlist: [wish()] });
    await page(env, { amount: 70, release: { day: out, preOrder: false } });
    expect(env.stores.local.wishlist[0].releaseTold).toBe(out);
    await env.fireAlarm("pse-wishlist-check");
    await env.settle();
    expect(env.calls.notifications.filter((n) => n.title === "releaseOutTitle:")).toHaveLength(0);
  });

  test("a wrong purchase is refused and nothing changes; one can be removed by its id", async () => {
    const env = await boot({ wishlist: [wish()] });
    expect(await env.send({ type: "ADD_PURCHASE", purchase: { name: "Foo Game", price: 90, full: 60, currency: "USD" } })).toMatchObject({ ok: false });
    expect(env.stores.local.purchases).toBeUndefined();
    const { purchase } = await env.send({ type: "ADD_PURCHASE", purchase: { name: "Bar", price: 5, currency: "USD" } });
    expect(env.stores.local.wishlist).toHaveLength(1); // not from the wishlist: it stays
    await env.send({ type: "REMOVE_PURCHASE", id: purchase.id });
    expect(env.stores.local.purchases).toEqual([]);
  });

  test("priority and groups are set per entry, and the budget is kept", async () => {
    const env = await boot({ wishlist: [wish(), wish({ name: "Bar", productId: null, conceptId: null, storeUrl: null })] });
    await env.send({ type: "SET_WISH_META", gameName: "Foo Game", game: { productId: P, region: "US" }, priority: "must", groups: ["RPG", "rpg", "Co-op"] });
    await env.send({ type: "SET_WISH_META", gameName: "Bar", game: { region: "US" }, groups: ["RPG"] });
    expect(env.stores.local.wishlist[0]).toMatchObject({ priority: "must", groups: ["RPG", "Co-op"] });
    expect(env.stores.local.wishlist[1].groups).toEqual(["RPG"]);
    await env.send({ type: "SET_WISH_META", gameName: "Bar", game: { region: "US" }, groups: [] });
    expect(env.stores.local.wishlist[1].groups).toBeUndefined();
    await env.send({ type: "SET_WISH_META", gameName: "Foo Game", game: { productId: P, region: "US" }, priority: null });
    expect(env.stores.local.wishlist[0].priority).toBeUndefined();
    expect(await env.send({ type: "SET_BUDGET", budget: { amount: 80, currency: "USD" } })).toMatchObject({ ok: true });
    expect((await env.send({ type: "GET_LIBRARY" })).budget).toEqual({ amount: 80, currency: "USD" });
    expect(await env.send({ type: "SET_BUDGET", budget: { amount: -1, currency: "USD" } })).toMatchObject({ ok: false });
    await env.send({ type: "SET_BUDGET", budget: null });
    expect(env.stores.local.budget).toBeUndefined();
  });

  test("these messages are for the extension's own pages only, not for a store page", async () => {
    const env = await boot({ wishlist: [wish()] });
    for (const type of ["ADD_PURCHASE", "REMOVE_PURCHASE", "SET_WISH_META", "SET_BUDGET"]) {
      expect(await env.sendFromStore({ type })).toMatchObject({ ok: false, error: "forbidden" });
    }
  });

  test("the game page records the release day; a pre-order whose price drops is told once per new low", async () => {
    const day = Math.floor(Date.now() / DAY) + 40;
    const env = await boot({ wishlist: [wish()] });
    await page(env, { amount: 70, release: { day, preOrder: true } });
    expect(env.stores.local.wishlist[0].release).toEqual({ day, preOrder: true });
    expect(env.calls.notifications).toHaveLength(0);
    await page(env, { amount: 60, release: { day, preOrder: true } });
    expect(env.calls.notifications.map((n) => n.title)).toEqual(["preOrderDropTitle:"]);
    await page(env, { amount: 60, release: { day, preOrder: true } });
    await page(env, { amount: 65, release: { day, preOrder: true } });
    await page(env, { amount: 62, release: { day, preOrder: true } }); // lower than 65 but not than 60, which was told
    expect(env.calls.notifications).toHaveLength(1);
    await page(env, { amount: 50, release: { day, preOrder: true } });
    expect(env.calls.notifications).toHaveLength(2);
  });

  test("clicking a release-day or pre-order notification opens the game's store page", async () => {
    const today = Math.floor(ENV_NOW / DAY);
    const env = await boot({ wishlist: [wish({ release: { day: today, preOrder: false } })] });
    await env.fireAlarm("pse-wishlist-check");
    await env.settle();
    const rel = env.calls.notifications.find((n) => n.title === "releaseOutTitle:");
    expect(rel.id).toMatch(/^pse-rel-/);
    await env.fireNotifClick(rel.id);
    await env.settle();
    expect(env.calls.tabs).toContain(url("en-us"));
    const day = Math.floor(Date.now() / DAY) + 40;
    const env2 = await boot({ wishlist: [wish()] });
    await page(env2, { amount: 70, release: { day, preOrder: true } });
    await page(env2, { amount: 50, release: { day, preOrder: true } });
    const pre = env2.calls.notifications.find((n) => n.title === "preOrderDropTitle:");
    expect(pre.id).toMatch(/^pse-pre-/);
    await env2.fireNotifClick(pre.id);
    await env2.settle();
    expect(env2.calls.tabs).toContain(url("en-us"));
  });

  test("a store page cannot set a release that makes no sense", async () => {
    const env = await boot({ wishlist: [wish()] });
    await page(env, { amount: 70, release: { day: "soon", preOrder: true } });
    expect(env.stores.local.wishlist[0].release).toBeUndefined();
  });

  test("on release day the daily alarm tells it once, for games released at most 7 days ago", async () => {
    const today = Math.floor(ENV_NOW / DAY);
    const env = await boot({ wishlist: [wish({ release: { day: today, preOrder: false } }), wish({ name: "Old", productId: null, release: { day: today - 20, preOrder: false } }), wish({ name: "Later", productId: null, release: { day: today + 2, preOrder: true } })] });
    await env.fireAlarm("pse-wishlist-check");
    await env.settle();
    expect(env.calls.notifications.map((n) => n.title)).toEqual(["releaseOutTitle:"]);
    expect(env.stores.local.wishlist[0].releaseTold).toBe(today);
    await env.fireAlarm("pse-wishlist-check");
    expect(env.calls.notifications).toHaveLength(1);
  });

  test("a backup keeps purchases, the budget, priorities, groups and release days; reading it twice adds nothing", async () => {
    const today = Math.floor(ENV_NOW / DAY);
    const src = await boot({ wishlist: [wish({ priority: "must", groups: ["RPG"], release: { day: today + 9, preOrder: true } })], budget: { amount: 50, currency: "USD" } });
    await src.send({ type: "ADD_PURCHASE", purchase: { name: "Bar", price: 5, full: 10, currency: "USD" } });
    const { backup } = await src.send({ type: "EXPORT_BACKUP" });
    expect(backup.purchases).toHaveLength(1);
    expect(backup.budget).toEqual({ amount: 50, currency: "USD" });
    const env = await boot();
    const first = await env.send({ type: "IMPORT_BACKUP", backup, apply: true });
    expect(first.counts.purchases).toBe(1);
    expect(env.stores.local.wishlist[0]).toMatchObject({ priority: "must", groups: ["RPG"], release: { day: today + 9, preOrder: true } });
    expect(env.stores.local.budget).toEqual({ amount: 50, currency: "USD" });
    const again = await env.send({ type: "IMPORT_BACKUP", backup, apply: true });
    expect(again.counts.purchases).toBe(0);
    expect(env.stores.local.purchases).toHaveLength(1);
  });

  test("a backup import keeps two real purchases that look alike, skips the ones already here, and keeps what was told", async () => {
    const today = Math.floor(ENV_NOW / DAY);
    const twin = { name: "Bar", price: 20, full: null, currency: "EUR", day: today - 3 };
    const env = await boot({ purchases: [{ ...twin, id: "here0001", region: "DE" }] });
    const backup = (await env.send({ type: "EXPORT_BACKUP" })).backup;
    backup.purchases = [{ ...twin, id: "here0001", region: "DE" }, { ...twin, id: "file0002", region: "FR" }, { ...twin, id: "file0003", region: "FR" }];
    backup.wishlist = [wish({ release: { day: today - 2, preOrder: false }, releaseTold: today - 2, armed: { preorder: { amount: 50, currency: "USD" } } })];
    const r = await env.send({ type: "IMPORT_BACKUP", backup, apply: true });
    expect(r.counts.purchases).toBe(2); // the one already here is skipped; the two French ones are both new
    expect(env.stores.local.purchases.map((p) => p.id)).toEqual(["here0001", "file0002", "file0003"]);
    expect(env.stores.local.wishlist[0]).toMatchObject({ releaseTold: today - 2, armed: { preorder: { amount: 50, currency: "USD" } } });
    await env.fireAlarm("pse-wishlist-check");
    await env.settle();
    expect(env.calls.notifications.filter((n) => n.title === "releaseOutTitle:")).toHaveLength(0);
  });

  test("Erase all my data erases purchases and the budget too", async () => {
    const env = await boot({ purchases: [{ id: "abcdef12", name: "Bar", price: 5, full: null, currency: "USD", day: 20000 }], budget: { amount: 50, currency: "USD" } });
    await env.send({ type: "WIPE_ALL_DATA" });
    expect(env.stores.local.purchases).toBeUndefined();
    expect(env.stores.local.budget).toBeUndefined();
  });
});
