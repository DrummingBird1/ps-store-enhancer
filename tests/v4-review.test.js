/** Defects found by the review of 4.0.0, each driven through the real service worker files. */
const { createEnv, jsonResponse, hostOf } = require("./support/sw-env");
const { loadExtensionPage, closePages, until: seen } = require("./support/page-env");
const V = require("../extension/data/verdict.js");

const NAME = "Sony Exclusive";
const ID = "EP9000-PPSA08338_00-MARVELSPIDERMAN2";
const US_ID = "UP9000-PPSA08338_00-MARVELSPIDERMAN2";
const IL = { region: "IL", locale: "en-il", conceptId: "10002456", productId: ID, englishName: NAME, productIds: [ID] };
const US = { ...IL, region: "US", locale: "en-us", productId: US_ID, productIds: [US_ID] };
const PAGE = `https://store.playstation.com/en-il/product/${ID}`;
const target = (kind, value = null, more = {}) => ({ platform: "ps", kind, value, currency: "ILS", region: "IL", includePlus: false, ...more });
const ld = (name, price, priceCurrency) => `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name, offers: { "@type": "Offer", price, priceCurrency } })}</script>`;
const gate = () => { let open; const p = new Promise((r) => { open = r; }); p.open = open; return p; };
const until = async (ok) => { while (!ok()) await new Promise((r) => setTimeout(r, 5)); };
const fast = () => jest.spyOn(global, "setTimeout").mockImplementation((fn) => { Promise.resolve().then(fn); return 0; });
const isStore = (u) => u.startsWith("https://") && hostOf(u) === "store.playstation.com";
afterEach(() => { jest.restoreAllMocks(); closePages(); });

describe("erase all my data", () => {
  test("a game being added while everything is erased does not bring the old list back", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "Old secret" }] } }).loadServiceWorker();
    const g = gate();
    let asked = 0;
    env.route(async (u) => { if (u.includes("cheapshark") && !asked++) await g; return undefined; });
    const adding = env.sendFromStore({ type: "ADD_WISHLIST", gameName: "Hades" });
    await until(() => asked);
    const wiping = env.send({ type: "WIPE_ALL_DATA" });
    await new Promise((r) => setTimeout(r, 20));
    g.open();
    await Promise.all([adding, wiping]);
    await env.settle();
    expect(env.stores.local.wishlist).toEqual([]);
    expect(await env.history()).toEqual({});
  });

  test("a daily check that is running stops, and writes nothing into the emptied database", async () => {
    const env = createEnv({ local: { wishlist: [1, 2, 3].map((i) => ({ name: `Secret ${i}`, storeUrl: `https://store.playstation.com/en-il/concept/${i}`, targets: [] })) }, sync: { dailyCheck: true } }).loadServiceWorker();
    const g = gate();
    let pages = 0;
    env.route(async (u) => {
      if (!isStore(u)) return undefined;
      if (++pages === 1) await g;
      return { ...jsonResponse({}), text: async () => ld(`Secret ${u.split("/").pop()}`, 99, "ILS") };
    });
    const check = env.fireAlarm("pse-wishlist-check");
    await until(() => pages);
    await env.send({ type: "WIPE_ALL_DATA" });
    g.open();
    await check;
    expect(pages).toBe(1);
    expect(await env.history()).toEqual({});
  });

  test("says so when the price history could not be erased", async () => {
    const env = createEnv().loadServiceWorker();
    self.PSEDb.clear = async () => { throw new Error("blocked"); };
    jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await env.send({ type: "WIPE_ALL_DATA" })).toMatchObject({ ok: false });
  });
});

describe("alerts", () => {
  test("a listing that does not show the Plus price does not make the same Plus sale news again", async () => {
    const env = createEnv().loadServiceWorker();
    await env.sendFromStore({ type: "ADD_WISHLIST", gameName: NAME, game: IL, storeUrl: PAGE });
    await env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: NAME, game: IL, targets: [target("price", 150, { includePlus: true })] });
    const page = (plus) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, game: IL, amount: 289, currency: "ILS", plus, source: "page-json" });
    const listing = () => env.sendFromStore({ type: "RECORD_PS_PRICES", region: "IL", locale: "en-il", items: [{ gameName: NAME, id: ID, amount: 289, currency: "ILS" }] });
    for (let i = 0; i < 3; i++) { await page(140); await listing(); }
    expect(env.calls.notifications).toHaveLength(1);
    expect(env.stores.local.wishlist[0].psPrice.plus).toBe(140);
    await page(null); // the game's own page has no Plus offer any more: the sale is over
    await page(140);
    expect(env.calls.notifications).toHaveLength(2);
  });

  test("a deal that 3.0 already told about is not announced again after the update", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "ELDEN RING", targetPrice: 500, targetPercent: null, notified: true, lastCheckedPrice: 49.99 }] } }).loadServiceWorker();
    await env.fireAlarm("pse-wishlist-check");
    expect(env.calls.notifications).toHaveLength(0);
    expect(env.stores.local.wishlist[0].notified).toBeUndefined();
  });
});

describe("a 3.0 entry belongs to the country of its saved address", () => {
  test("another country's page does not take it over, and its own country's price alerts", async () => {
    const env = createEnv({ local: { wishlist: [{ name: NAME, storeUrl: PAGE }] }, sync: { dailyCheck: true } }).loadServiceWorker();
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, game: US, amount: 70, currency: "USD" });
    expect(env.stores.local.wishlist[0].productId).toBeUndefined();
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, game: IL, amount: 289, currency: "ILS" });
    expect(env.stores.local.wishlist[0]).toMatchObject({ region: "IL", productId: ID });
    await env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: NAME, game: IL, targets: [target("price", 150)] });
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, game: IL, amount: 100, currency: "ILS" });
    expect(env.calls.notifications).toHaveLength(1);
  });

  test("a page without store ids does not overwrite the price with another currency", async () => {
    const env = createEnv().loadServiceWorker();
    await env.sendFromStore({ type: "ADD_WISHLIST", gameName: NAME, game: IL, storeUrl: PAGE });
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, game: IL, amount: 289, currency: "ILS" });
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: NAME, amount: 30, currency: "USD", storeUrl: "https://store.playstation.com/en-us/product/x" });
    expect(env.stores.local.wishlist[0].psPrice).toMatchObject({ amount: 289, currency: "ILS" });
  });
});

describe("backup and owned games", () => {
  test("a game marked as owned during an import is kept", async () => {
    const env = createEnv({ local: { manual_owned: [] } }).loadServiceWorker();
    await env.settle();
    const load = self.PSEDb.load;
    const g = gate();
    let loading = 0;
    self.PSEDb.load = async (x) => { loading++; await g; return load(x); };
    const importing = env.send({ type: "IMPORT_BACKUP", apply: true, backup: { app: "PS Store Enhancer", manual_owned: ["From file"] } });
    await until(() => loading);
    const adding = env.sendFromStore({ type: "ADD_MANUAL_OWNED", gameName: "Clicked" });
    g.open();
    await Promise.all([importing, adding]);
    expect(env.stores.local.manual_owned.slice().sort()).toEqual(["Clicked", "From file"]);
  });

  test("a game the user said is not theirs is not in the backup file", async () => {
    const env = createEnv({ local: { page_owned: ["Wrong", "Right"] } }).loadServiceWorker();
    await env.send({ type: "REMOVE_MANUAL_OWNED", gameName: "Wrong" });
    expect((await env.send({ type: "EXPORT_BACKUP" })).backup.manual_owned).toEqual(["Right"]);
  });

  test("disconnecting PSN leaves no copy of its game list anywhere", async () => {
    const env = createEnv({ local: { psn_owned: ["Private PSN game"], psn_refresh_token: "r" } }).loadServiceWorker();
    await env.settle();
    await env.send({ type: "PSN_DISCONNECT" });
    expect(JSON.stringify(env.stores.local)).not.toContain("Private PSN game");
  });
});

describe("checking a long list", () => {
  test("three refusals in a row stop the PC price check", async () => {
    const env = createEnv({ local: { wishlist: Array.from({ length: 50 }, (_, i) => ({ name: `Game ${i}`, targets: [] })) }, sync: { enablePriceHistory: false } }).loadServiceWorker();
    env.route((u) => (u.includes("cheapshark") ? jsonResponse({}, 429) : undefined));
    await env.settle();
    const before = env.fetchLog.length;
    fast();
    await env.send({ type: "CHECK_WISHLIST_NOW" });
    expect(env.fetchLog.length - before).toBeLessThanOrEqual(6);
  });
});

describe("alarms", () => {
  test("a browser that forgets alarms when it closes still runs the daily check a day after the last one", async () => {
    const day = 24 * 3600000;
    const env = createEnv();
    const last = Date.now() - 20 * 3600000;
    env.stores.local.pse_alarm_runs = { "pse-wishlist-check": last, "pse-wishlist-digest": Date.now() - 9 * day };
    env.loadServiceWorker();
    await env.settle();
    expect((await chrome.alarms.get("pse-wishlist-check")).when).toBe(last + day);
    expect((await chrome.alarms.get("pse-wishlist-digest")).when).toBeLessThan(Date.now() + 2 * 60000); // overdue: soon, not in a week
  });
});

describe("one entry per country", () => {
  const product = "EP9000-CUSA07408_00-00000000GODOFWAR";
  const at = (region, locale, productId = product) => ({ region, locale, productId, conceptId: "1", productIds: [productId] });
  const add = (env, game, amount, currency) => env.sendFromStore({ type: "ADD_WISHLIST", gameName: "God of War", game, psPrice: { amount, currency } });
  const aim = (env, game, value, currency) => env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: "God of War", game, targets: [{ platform: "ps", kind: "price", value, currency, region: game.region }] });
  const price = (env, game, amount, currency) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "God of War", game, amount, currency });

  test("the same product id in another country changes nothing and alerts nobody", async () => {
    const env = createEnv({ sync: { pcPrices: false } }).loadServiceWorker();
    const [de, fr, gb] = [at("DE", "de-de"), at("FR", "fr-fr"), at("GB", "en-gb")];
    await add(env, de, 50, "EUR");
    await aim(env, de, 30, "EUR");
    await price(env, fr, 25, "EUR");
    expect(env.calls.notifications).toHaveLength(0);
    for (const [game, amount, cur] of [[de, 29, "EUR"], [gb, 45, "GBP"], [de, 29, "EUR"]]) await price(env, game, amount, cur);
    expect(env.calls.notifications).toHaveLength(1);
    expect(env.stores.local.wishlist[0].psPrice).toMatchObject({ amount: 29, currency: "EUR" });
  });

  test("a target set in another country gets its own entry and leaves the first one alone", async () => {
    const env = createEnv({ sync: { pcPrices: false } }).loadServiceWorker();
    const [us, il] = [at("US", "en-us", "UP9000-CUSA07408_00-00000000GODOFWAR"), at("IL", "en-il")];
    await add(env, us, 20, "USD");
    await aim(env, us, 10, "USD");
    expect((await env.sendFromStore({ type: "IS_IN_WISHLIST", gameName: "God of War", game: il })).inWishlist).toBe(false);
    expect(await aim(env, il, 100, "ILS")).toEqual({ ok: false });
    expect((await add(env, il, 200, "ILS")).ok).toBe(true);
    expect((await aim(env, il, 100, "ILS")).ok).toBe(true);
    await price(env, il, 50, "ILS");
    await price(env, us, 5, "USD");
    expect(env.calls.notifications).toHaveLength(2);
  });
});

describe("old prices", () => {
  const item = (psPrice, more = {}) => ({ name: "X", targets: [target("price", 100)], armed: { ps: { price: 90 } }, psPrice: { amount: 90, currency: "ILS", orig: 200, ...psPrice }, ...more });
  const A = require("../extension/alerts/engine.js");
  const day = 86400000;
  const now = 20800 * day + 1000;

  test.each([
    ["the sale ends today", { ends: 20800, seenAt: now - 30 * day }, true],
    ["the sale ended yesterday", { ends: 20799, seenAt: now - 2 * day }, false],
    ["no end known, read last week", { seenAt: now - 7 * day }, true],
    ["no end known, read 8 days ago", { seenAt: now - 8 * day }, false]
  ])("%s", (_, psPrice, current) => {
    expect(A.isReady(item(psPrice), now)).toBe(current);
    expect(A.onSale(item(psPrice), now)).toBe(current);
  });

  test("the popup shows an old price with its date and does not call it a sale", async () => {
    const old = item({ seenAt: Date.now() - 90 * day });
    const page = loadExtensionPage("popup.html", { sync: { userLanguage: "en" }, respond: { GET_WISHLIST: () => ({ list: [old, { ...old, name: "Y" }] }) } });
    await seen(() => !page.$("quickNone").hidden, "nothing on sale");
    expect(page.$("quickList").children).toHaveLength(0);
  });
});

describe("sales that are counted", () => {
  const T = 20800;
  const cut = [[T - 300, 100], [T - 240, 70], [T - 180, 70], [T - 120, 70], [T - 60, 70], [T, 70]];
  test("a price that went down for good is not a sale, however often it was seen", () => {
    expect(V.facts(cut, T).sales).toBe(0);
    expect(V.decide({ points: [...cut.slice(0, 3), [T - 130, 40, 70], ...cut.slice(3)], price: 70, today: T }).code).toBe("wait");
  });
  test("an unmarked drop counts once the price is back up", () => {
    expect(V.facts([[T - 100, 100], [T - 90, 60], [T - 85, 60], [T - 70, 100], [T, 100]], T).sales).toBe(1);
  });
});

describe("pages", () => {
  const w = (productId, amount) => ({ name: "God of War", productId, conceptId: "1", region: "IL", addedAt: 1, targets: [], note: "", armed: {}, storeUrl: null, psPrice: { amount, currency: "ILS", orig: null, seenAt: Date.now() } });
  const [P1, P2] = ["EP9000-CUSA07408_00-00000000GODOFWAR", "EP9000-PPSA07408_00-00000000GODOFWAR"];

  test("Settings: two editions with one name are two rows, each edited and removed on its own", async () => {
    const list = [w(P1, 100), w(P2, 150)];
    const page = loadExtensionPage("options.html", { sync: { userLanguage: "en" }, respond: { GET_WISHLIST: () => ({ list }), SET_WISHLIST_TARGET: () => ({ ok: true }), REMOVE_WISHLIST: () => ({ ok: true }) } });
    await seen(() => page.doc.querySelectorAll(".wl-item").length === 2, "list");
    const row = page.doc.querySelectorAll(".wl-item")[1];
    const field = row.querySelector(".wl-target");
    field.value = "42";
    field.dispatchEvent(new page.win.Event("change", { bubbles: true }));
    row.querySelector(".wl-rm").click();
    await seen(() => page.calls.sent.some((m) => m.type === "REMOVE_WISHLIST"), "removed");
    expect(page.calls.sent.find((m) => m.type === "SET_WISHLIST_TARGET")).toMatchObject({ targetPrice: 42, game: { productId: P2 } });
    expect(page.calls.sent.find((m) => m.type === "REMOVE_WISHLIST").game.productId).toBe(P2);
  });

  test("full list: after a target is saved the keyboard is still on that game", async () => {
    const g = { ...w(P1, 100), series: null, low: null, ready: false, check: { code: "today", days: 0 } };
    const page = loadExtensionPage("dashboard.html", { sync: { userLanguage: "en" }, respond: { GET_LIBRARY: () => ({ ok: true, wishlist: [g, { ...g, name: "Other", productId: P2 }], owned: [], history: [], hasPlus: false }), SET_WISHLIST_TARGET: () => ({ ok: true }) } });
    await seen(() => page.$("games").children.length === 2, "list");
    page.doc.querySelector('[data-act="target"]').click();
    await seen(() => page.doc.querySelector(".pse-target-save"), "form");
    page.doc.querySelector(".pse-target-save").click();
    await seen(() => !page.$("undo").hidden, "saved");
    expect(page.doc.activeElement.dataset.act).toBe("target");
    expect(page.doc.activeElement.closest(".game").textContent).toContain("God of War");
  });

  test("with PC prices off, the right-click search opens nothing", async () => {
    const env = createEnv({ sync: { pcPrices: false } }).loadServiceWorker();
    const click = env.menuClick;
    await env.settle();
    await click({ menuItemId: "pse-find-on-cheapshark", selectionText: "Hades" });
    expect(env.calls.tabs).toHaveLength(0);
    await chrome.storage.sync.set({ pcPrices: true });
    await click({ menuItemId: "pse-find-on-cheapshark", selectionText: "Hades" });
    expect(env.calls.tabs).toHaveLength(1);
  });
});
