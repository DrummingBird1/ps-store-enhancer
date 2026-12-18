/** Price targets: the pure engine, then the worker from a price that was seen to a notification. */
const fs = require("fs");
const path = require("path");
const { createEnv, jsonResponse } = require("./support/sw-env");
const Alerts = require("../extension/alerts/engine.js");

const t = (kind, value = null, more = {}) => ({ platform: "ps", kind, value, currency: "ILS", region: "IL", includePlus: false, ...more });
const at = (price, more = {}) => ({ platform: "ps", price, orig: null, pct: null, plus: null, currency: "ILS", region: "IL", ...more });

describe("engine", () => {
  test.each([
    ["price reached", t("price", 100), at(99.9), {}, 99.9],
    ["price exactly", t("price", 100), at(100), {}, 100],
    ["price above", t("price", 100), at(100.5), {}, null],
    ["another currency is never compared", t("price", 100), at(59, { currency: "USD" }), {}, null],
    ["another country", t("price", 100), at(59, { region: "US" }), {}, null],
    ["percent from the old price", t("percent", 50), at(50, { orig: 100 }), {}, 50],
    ["percent from the badge", t("percent", 50), at(50, { pct: 50 }), {}, 50],
    ["percent too small", t("percent", 50), at(60, { orig: 100 }), {}, null],
    ["any sale", t("sale"), at(60, { orig: 100 }), {}, 60],
    ["no sale", t("sale"), at(100), {}, null],
    ["lowest recorded", t("low"), at(60, { orig: 100 }), { low: 60, high: 100 }, 60],
    ["not the lowest", t("low"), at(70, { orig: 100 }), { low: 60, high: 100 }, null],
    ["the usual price is not a low", t("low"), at(100), { low: 100, high: 100 }, null],
    ["no history, no low", t("low"), at(60, { orig: 100 }), {}, null],
    ["Plus price, no Plus", t("price", 50), at(100, { plus: 40 }), {}, null],
    ["Plus price, with Plus", t("price", 50, { includePlus: true }), at(100, { plus: 40 }), {}, 40],
    ["Plus only sale, with Plus", t("sale", null, { includePlus: true }), at(100, { plus: 80 }), {}, 80],
    ["Plus only sale, no Plus", t("sale"), at(100, { plus: 80 }), {}, null],
    ["a PC target ignores the PlayStation price", { ...t("price", 100), platform: "pc", currency: "USD" }, at(10), {}, null]
  ])("%s", (_, target, reading, seen, expected) => {
    expect(Alerts.meets(target, reading, seen)).toBe(expected);
  });

  /** Feed a run of readings; returns the prices that were announced. */
  const run = (targets, readings) => {
    let armed = null;
    return readings.flatMap((reading) => {
      const r = Alerts.evaluate({ targets, reading, seen: {}, armed });
      armed = r.armed;
      return r.event ? [r.hit.price] : [];
    });
  };

  test("one alert per sale, again on a further drop, again when a sale ends and comes back", () => {
    const sale = at(50, { orig: 100 });
    expect(run([t("sale")], Array(10).fill(sale))).toEqual([50]);
    expect(run([t("sale")], [sale, at(40, { orig: 100 }), sale, at(40, { orig: 100 })])).toEqual([50, 40]);
    expect(run([t("sale")], [sale, at(100), sale])).toEqual([50, 50]);
  });

  test("a reading that only lacks the old price does not end the sale", () => {
    expect(run([t("percent", 30)], [at(50, { orig: 100 }), at(50), at(50, { orig: 100 })])).toEqual([50]);
  });

  test("targets from before 4.0 are PC targets in dollars; nonsense is dropped", () => {
    expect(Alerts.targetsOf({ targetPrice: 20, targetPercent: null })).toEqual([{ platform: "pc", kind: "price", value: 20, currency: "USD", region: null, includePlus: false }]);
    expect(Alerts.cleanTargets([null, { kind: "price" }, t("price", -1), t("percent", 101), { ...t("sale"), platform: "xbox" }, { ...t("low"), platform: "pc" }, t("sale")])).toHaveLength(1);
  });

  test("how fresh a price is", () => {
    const now = Date.UTC(2026, 11, 16, 12);
    const day = 86400000;
    expect(Alerts.checkStatus({}, now).code).toBe("never");
    expect(Alerts.checkStatus({ psPrice: { seenAt: now - 1000 } }, now).code).toBe("today");
    expect(Alerts.checkStatus({ psPrice: { seenAt: now - 6 * day }, psCheck: { ok: true, at: now - 6 * day } }, now)).toEqual({ code: "days", days: 6 });
    expect(Alerts.checkStatus({ psPrice: { seenAt: now - 6 * day }, psCheck: { ok: false, at: now } }, now)).toEqual({ code: "failed", days: 6 });
  });
});

const ID = "EP9000-PPSA08338_00-MARVELSPIDERMAN2";
const DLX = "EP9000-PPSA08338_00-SPIDERMAN2DELUXE";
const ref = { region: "IL", locale: "en-il", conceptId: "10002456", productId: ID, englishName: "Sony Exclusive", productIds: [ID, DLX] };
const URL_ = `https://store.playstation.com/en-il/product/${ID}`;

async function wished(target, opts = {}) {
  const env = createEnv(opts).loadServiceWorker();
  env.notes = [];
  env.chrome.notifications.create = async (id, o) => { env.notes.push({ id, ...o }); };
  env.chrome.i18n.getMessage = (k, args) => [k, ...[].concat(args || [])].join("|");
  await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "Sony Exclusive", game: ref, storeUrl: URL_ });
  if (target) env.set = await env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: "Sony Exclusive", game: ref, targets: [target] });
  env.see = (amount, more = {}) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Sony Exclusive", game: ref, amount, currency: "ILS", ...more });
  return env;
}

describe("from a price to an alert", () => {
  test("a PlayStation exclusive without any PC data alerts in shekels, and the click opens its page", async () => {
    const env = await wished(t("price", 150));
    await env.see(289);
    expect(env.notes).toEqual([]);
    for (let i = 0; i < 10; i++) await env.see(144.5, { orig: 289, pct: 50 });
    expect(env.notes).toHaveLength(1);
    expect(env.notes[0].title).toBe("alertTitle");
    expect(env.notes[0].message).toMatch(/^alertPrice\|Sony Exclusive\|.*144\.5.*\|.*150/);
    expect(env.notes[0].message).toMatch(/₪|ILS/);
    expect(env.chrome.action.setBadgeText).toBeDefined();
    await env.fireNotifClick(env.notes[0].id);
    await env.settle();
    expect(JSON.stringify(env.calls.tabs || env.calls)).toContain(URL_);
  });

  test("the Plus price alerts only a user who has Plus", async () => {
    const without = await wished(t("price", 150));
    await without.see(289, { plus: 140 });
    expect(without.notes).toEqual([]);
    const having = await wished(t("price", 150, { includePlus: true }));
    await having.see(289, { plus: 140 });
    expect(having.notes).toHaveLength(1);
  });

  test("a tile in a list counts as a reading; another edition or another country does not", async () => {
    const env = await wished(t("price", 150));
    const list = (items, region = "IL") => env.sendFromStore({ type: "RECORD_PS_PRICES", region, locale: "en-il", items });
    await list([{ gameName: "Sony Exclusive", id: DLX, amount: 100, currency: "ILS" }]);
    await list([{ gameName: "Sony Exclusive", id: ID, amount: 30, currency: "USD" }], "US");
    expect(env.notes).toEqual([]);
    await list([{ gameName: "שם אחר", id: ID, amount: 140, currency: "ILS" }]);
    expect(env.notes).toHaveLength(1);
  });

  test("the lowest recorded price is the lowest before this reading", async () => {
    const env = await wished(t("low"));
    for (const p of [289, 200, 289]) { await env.see(p, { orig: p < 289 ? 289 : undefined }); env.advanceDays(1); }
    expect(env.notes).toHaveLength(1); // 200 was the first price below the usual one
    const before = 1;
    await env.see(199, { orig: 289 });
    expect(env.notes).toHaveLength(before + 1);
    expect(env.notes.at(-1).message).toMatch(/^alertLow/);
  });

  test("a target that is already met is said on the page, not sent", async () => {
    const env = await wished(null);
    await env.see(144.5, { orig: 289 });
    const r = await env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: "Sony Exclusive", game: ref, targets: [t("price", 150)] });
    expect(r.met).toBe(144.5);
    await env.see(144.5, { orig: 289 });
    expect(env.notes).toEqual([]);
    await env.see(120, { orig: 289 });
    expect(env.notes).toHaveLength(1);
  });

  test("weekly mode collects into the digest", async () => {
    const env = await wished(t("sale"), { sync: { digestMode: "weekly" } });
    await env.see(144.5, { orig: 289 });
    expect(env.notes).toEqual([]);
    await env.fireAlarm("pse-wishlist-digest");
    expect(env.notes).toHaveLength(1);
    await env.fireAlarm("pse-wishlist-digest");
    expect(env.notes).toHaveLength(1);
  });

  test("two editions can both be followed", async () => {
    const env = await wished(null);
    const other = { ...ref, productId: DLX, englishName: "Sony Exclusive Deluxe Edition" };
    expect((await env.sendFromStore({ type: "IS_IN_WISHLIST", gameName: "Sony Exclusive Deluxe Edition", game: other })).inWishlist).toBe(false);
    expect((await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "Sony Exclusive Deluxe Edition", game: other })).ok).toBe(true);
    await env.see(99);
    const { list } = await env.send({ type: "GET_WISHLIST" });
    expect(list.map((i) => i.psPrice && i.psPrice.amount)).toEqual([99, undefined]);
  });
});

describe("the daily check", () => {
  const html = fs.readFileSync(path.join(__dirname, "fixtures/ps-store/data-product-en-il-elden-ring.html"), "utf8");
  const PAGE = /\/product\/([^"?#/]+)/;
  const pages = (env) => env.fetchLog.filter((u) => u.startsWith("https://store.playstation.com/"));
  const many = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ name: `Game ${i}`, storeUrl: `https://store.playstation.com/en-il/concept/${1000 + i}`, targets: [], ...more }));
  const fast = () => jest.spyOn(global, "setTimeout").mockImplementation((fn) => { Promise.resolve().then(fn); return 0; });
  afterEach(() => jest.restoreAllMocks());

  test("nothing is fetched in the background until the user says yes; asked once, with the first target", async () => {
    const env = await wished(null);
    fast();
    env.fetchLog.length = 0;
    await env.fireAlarm("pse-wishlist-check");
    expect(env.fetchLog).toEqual([]); // no PlayStation page, and no PC lookup for a game without a PC target
    const set = (kind) => env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: "Sony Exclusive", game: ref, targets: [t(kind)] });
    expect((await set("sale")).askDaily).toBe(true);
    await env.sendFromStore({ type: "SET_DAILY_CHECK", on: false });
    expect((await set("low")).askDaily).toBe(false);
    await env.fireAlarm("pse-wishlist-check");
    expect(pages(env)).toEqual([]);
    await env.sendFromStore({ type: "SET_DAILY_CHECK", on: true });
    await env.fireAlarm("pse-wishlist-check");
    expect(pages(env)).toEqual([URL_]);
  });

  test("an update from 3.0 turns the background check off until the user agrees", async () => {
    const env = createEnv({ local: { wishlist: many(1) }, sync: { theme: "dark" } }).loadServiceWorker();
    await env.fireInstalled({ reason: "update", previousVersion: "3.0.1" });
    expect(env.stores.sync.dailyCheck).toBe(false);
  });

  test("reads the price from the page's data and checks the targets", async () => {
    const url = `https://store.playstation.com/en-il/product/${JSON.parse('"' + (html.match(/EP\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}/) || [])[0] + '"')}`;
    const env = createEnv({ sync: { dailyCheck: true } }).loadServiceWorker();
    env.route((u) => (u === url ? { ...jsonResponse({}), text: async () => html } : undefined));
    fast();
    await env.send({ type: "ADD_WISHLIST", gameName: "ELDEN RING", storeUrl: url });
    await env.fireAlarm("pse-wishlist-check");
    const [item] = (await env.send({ type: "GET_WISHLIST" })).list;
    expect(item.psCheck.ok).toBe(true);
    expect(item.psPrice.currency).toBe("ILS");
    expect(item.productId).toBe(url.match(PAGE)[1]);
  });

  test("at most 20 pages a day however often it is asked, games with a target first, then whoever waited longest", async () => {
    const env = createEnv({ local: { wishlist: [...many(30), { name: "Target", storeUrl: "https://store.playstation.com/en-il/concept/9", targets: [t("sale")] }] }, sync: { dailyCheck: true } }).loadServiceWorker();
    fast();
    env.route((u) => (u.startsWith("https://store.playstation.com/") ? { ...jsonResponse({}), text: async () => "<html></html>" } : undefined));
    await env.fireAlarm("pse-wishlist-check");
    await env.send({ type: "CHECK_WISHLIST_NOW" });
    const first = pages(env);
    expect(first).toHaveLength(20);
    expect(first[0]).toMatch(/concept\/9$/);
    env.advanceDays(1);
    await env.fireAlarm("pse-wishlist-check");
    expect(new Set(pages(env)).size).toBe(31);
  });

  test("three refusals in a row stop it, and a page that was not read says so", async () => {
    const env = createEnv({ local: { wishlist: many(10) }, sync: { dailyCheck: true } }).loadServiceWorker();
    fast();
    env.route((u) => (u.startsWith("https://store.playstation.com/") ? jsonResponse({}, 403) : undefined));
    await env.fireAlarm("pse-wishlist-check");
    expect(pages(env)).toHaveLength(3);
    const { list } = await env.send({ type: "GET_WISHLIST" });
    expect(Alerts.checkStatus(list[0], Date.now()).code).toBe("failed");
    expect(Alerts.checkStatus(list[9], Date.now()).code).toBe("never");
  });
});
