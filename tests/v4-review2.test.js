/** Defects found by the second review of 4.0.0, each driven through the real service worker files. */
const { createEnv, jsonResponse } = require("./support/sw-env");
const V = require("../extension/data/verdict.js");
const { summarise } = require("../extension/data/library.js");

const P = "EP0700-CUSA12345_00-ABCDEFGHIJKLMNOP";
const url = (locale, p = `product/${P}`) => `https://store.playstation.com/${locale}/${p}`;
const wish = (o) => ({ name: "Foo Game", storeUrl: url("en-us"), conceptId: "123", productId: P, region: "US", addedAt: 1, targets: [], note: "", psPrice: null, armed: {}, ...o });
const target = (value, includePlus = true) => ({ platform: "ps", kind: "price", value, currency: "USD", region: "US", includePlus });
const boot = async (local = {}, sync = {}) => {
  const env = createEnv({ local: { pse_schema: 4, ...local }, sync }).loadServiceWorker();
  await env.settle();
  return env;
};
const page = (env, x) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Foo Game", game: { conceptId: "123", productId: P, region: "US", locale: "en-us" }, storeUrl: url("en-us"), currency: "USD", source: "page-json", ...x });
const tile = (env, x) => env.sendFromStore({ type: "RECORD_PS_PRICES", region: "US", locale: "en-us", items: [{ gameName: "Foo Game", id: P, currency: "USD", ...x }] });
const today = () => Math.floor(Date.now() / 86400000);
const entry = async (env) => (await env.send({ type: "GET_LIBRARY" })).wishlist[0];
afterEach(() => jest.restoreAllMocks());

describe("a backup keeps one entry per country", () => {
  const restore = async (wishlist, into = []) => {
    const { backup } = await (await boot({ wishlist })).send({ type: "EXPORT_BACKUP" });
    const env = await boot({ wishlist: into });
    await env.send({ type: "IMPORT_BACKUP", backup, apply: true });
    return env.stores.local.wishlist.map((w) => `${w.region} ${w.note}`);
  };
  const two = [wish({ note: "a" }), wish({ region: "GB", storeUrl: url("en-gb"), note: "b" })];

  test("the same product in two countries comes back as two, and only once", async () => {
    expect(await restore(two)).toEqual(["US a", "GB b"]);
    expect(await restore(two, two)).toEqual(["US a", "GB b"]);
  });
  test("also when only the address tells the country", async () => {
    const bare = (locale, note) => ({ name: "Foo Game", storeUrl: url(locale, "search/foo"), targets: [], note });
    expect(await restore([bare("en-us", "a"), bare("en-gb", "b")])).toEqual(["US a", "GB b"]);
  });
});

describe("a Plus offer that ended", () => {
  const reached = async (days) => {
    const env = await boot({ wishlist: [wish({ targets: [target(35)] })] });
    await page(env, { amount: 60, plus: 30, ends: days ? today() + days : undefined }); // on the clock of env
    expect(env.calls.notifications).toHaveLength(1);
    return env;
  };
  test("is not shown as reached, and the next deal is announced", async () => {
    const env = await reached(2);
    env.advanceDays(10);
    await tile(env, { amount: 60 });
    expect((await entry(env)).ready).toBe(false);
    env.advanceDays(30);
    await tile(env, { amount: 32, orig: 60, pct: 47 });
    expect(env.calls.notifications).toHaveLength(2);
  });
  test("also when nothing was read in between", async () => {
    const env = await reached(2);
    env.advanceDays(40);
    await tile(env, { amount: 32, orig: 60, pct: 47 });
    expect(env.calls.notifications).toHaveLength(2);
    expect((await entry(env)).ready).toBe(true);
  });
  test("without a known end it lasts a week, however often a list shows the normal price", async () => {
    const env = await reached();
    for (let i = 0; i < 3; i++) { env.advanceDays(4); await tile(env, { amount: 60 }); }
    expect(env.stores.local.wishlist[0].psPrice.plus).toBeNull();
    expect((await entry(env)).ready).toBe(false);
  });
  test("the same offer, extended, is not news", async () => {
    const env = await reached(2);
    env.advanceDays(5);
    await page(env, { amount: 60, plus: 30, ends: today() + 5 });
    expect(env.calls.notifications).toHaveLength(1);
    expect((await entry(env)).ready).toBe(true);
  });
});

test("the end of a sale read on the game's page is kept when a list shows the same price", async () => {
  const env = await boot({ wishlist: [wish({ targets: [target(35, false)] })] });
  await page(env, { amount: 30, orig: 60, pct: 50, ends: today() + 1 });
  await tile(env, { amount: 30, orig: 60, pct: 50 });
  expect(await entry(env)).toMatchObject({ ready: true, sale: true });
  env.advanceDays(4);
  expect(await entry(env)).toMatchObject({ ready: false, sale: false });
  const row = (day, ends) => ({ series: "US|x", gameId: "c:1", day, price: 30, orig: 60, currency: "USD", ends });
  expect(summarise([row(100, 102), row(101, null)]).get("US|x").ends).toBe(102);
  expect(summarise([row(100, 102), row(105, null)]).get("US|x").ends).toBeNull();
});

test("a long list of plain names is added without comparing every name with every other", async () => {
  const env = await boot();
  const key = jest.spyOn(self.PSEMatch, "titleKey");
  const games = Array.from({ length: 300 }, (_, i) => ({ name: `Title Number ${i} Deluxe` }));
  expect(await env.send({ type: "ADD_WISHES", games: [...games, games[0]] })).toMatchObject({ added: 300, known: 1 });
  expect(key.mock.calls.length).toBeLessThan(300 * 20);
});

test("without a product id, the country still tells two entries apart", async () => {
  const bare = (region, locale, note) => wish({ region, productId: null, storeUrl: url(locale, "concept/123"), note });
  const env = await boot({ wishlist: [bare("US", "en-us", "a"), bare("GB", "en-gb", "b")] });
  await env.send({ type: "SET_WISHLIST_TARGET", gameName: "Foo Game", game: { conceptId: "123", productId: null, region: "GB" }, note: "c" });
  expect(env.stores.local.wishlist.map((w) => w.note)).toEqual(["a", "c"]);
  await env.send({ type: "REMOVE_WISHLIST", gameName: "Foo Game", game: { region: "GB" } });
  expect(env.stores.local.wishlist.map((w) => w.region)).toEqual(["US"]);
});

test("games that always fail do not stand in front of the others every day", async () => {
  const pc = [{ platform: "pc", kind: "price", value: 5, currency: "USD" }];
  const names = ["Bad One", "Bad Two", "Bad Three", "ELDEN RING"];
  const env = await boot({ wishlist: names.map((name) => ({ name, targets: pc })) });
  const asked = [];
  env.route((u) => {
    if (!u.includes("cheapshark")) return undefined;
    asked.push(decodeURIComponent(u));
    return /Bad/i.test(decodeURIComponent(u)) ? jsonResponse({}, 500) : undefined;
  });
  jest.spyOn(global, "setTimeout").mockImplementation((fn) => { Promise.resolve().then(fn); return 0; });
  for (let i = 0; i < 2; i++) { await env.fireAlarm("pse-wishlist-check"); env.advanceDays(1); }
  expect(asked.some((u) => /elden/i.test(u))).toBe(true);
});

test("one sale is counted once, marked or not", () => {
  const T = 20800;
  expect(V.facts([[T - 120, 60], [T - 110, 40, 60], [T - 109, 40], [T - 108, 40], [T - 100, 60], [T, 60]], T).sales).toBe(1);
  expect(V.facts([[T - 60, 60], [T - 59, 40], [T - 58, 60], [T - 57, 40], [T - 56, 60], [T, 60]], T).sales).toBe(1);
  expect(V.facts([[T - 90, 60], [T - 80, 40], [T - 70, 60], [T - 40, 40], [T - 30, 60], [T, 60]], T).sales).toBe(2);
});

test("a search suggestion that arrives after everything was erased is not kept", async () => {
  const env = await boot();
  let open;
  let asked = 0;
  const gate = new Promise((r) => { open = r; });
  env.route(async (u) => { if (u.includes("cheapshark")) { asked++; await gate; } return undefined; });
  const typing = env.sendFromStore({ type: "FETCH_SEARCH_SUGGESTIONS", query: "secret game" });
  while (!asked) await new Promise((r) => setTimeout(r, 5));
  expect(await env.send({ type: "WIPE_ALL_DATA" })).toMatchObject({ ok: true });
  open();
  await typing;
  await env.settle();
  expect(Object.keys(env.stores.local).filter((k) => k.includes("search_suggest"))).toEqual([]);
});

test("disconnecting also forgets a removed game that a later sync no longer listed", async () => {
  const env = await boot({ psn_owned: ["A Game", "B Game"], page_owned: ["C Game"] });
  for (const gameName of ["A Game", "C Game"]) await env.send({ type: "REMOVE_MANUAL_OWNED", gameName });
  await chrome.storage.local.set({ psn_owned: ["B Game"] });
  await env.send({ type: "PSN_DISCONNECT" });
  expect(env.stores.local.not_owned).toEqual(["C Game"]);
  expect(JSON.stringify(env.stores.local)).not.toMatch(/A Game|B Game/);
});
