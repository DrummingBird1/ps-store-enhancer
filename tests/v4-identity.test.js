/** The worker keeps one game together across languages, and its editions and countries apart. */
const { createEnv } = require("./support/sw-env");

const STD = "EP0700-PPSA04609_00-ELDENRING0000000";
const DLX = "EP0700-PPSA04609_00-ELDENRINGDX00001";
const JP = "JP0700-PPSA04610_00-ELDENRING0000000";
const ref = (over = {}) => ({ region: "IL", locale: "en-il", conceptId: "10000333", productId: STD, englishName: "ELDEN RING", productIds: [STD, DLX], ...over });
const record = (env, gameName, game, amount, currency = "ILS", more = {}) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName, game, amount, currency, ...more });
const points = async (env, gameName, game, currency = "ILS") => (await env.sendFromStore({ type: "PS_PRICE_HISTORY", gameName, game, currency })).points.map((p) => p[1]);

const snapshots = (o) => ({ pse_snapshots: Object.fromEntries(Object.entries(o).map(([k, p]) => [k, { p, u: p.at(-1)[0] }])) });

describe("identity", () => {
  test("three languages, one game, one series per country", async () => {
    const env = createEnv().loadServiceWorker();
    await record(env, "ELDEN RING", ref(), 239);
    await record(env, "ELDEN RING", ref({ region: "DE", locale: "de-de" }), 59.99, "EUR");
    await record(env, "エルデンリング", ref({ region: "JP", locale: "ja-jp", productId: JP, productIds: [JP] }), 9240, "JPY");
    const games = await self.PSEDb.allGames();
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ id: "c:10000333", englishName: "ELDEN RING", names: { "en-il": "ELDEN RING", "ja-jp": "エルデンリング" } });
    expect(Object.keys(await env.history()).sort()).toEqual([`DE|${STD}`, `IL|${STD}`, `JP|${JP}`]);
  });

  test("Standard and Deluxe are separate, and the store's language does not matter", async () => {
    const env = createEnv().loadServiceWorker();
    await record(env, "ELDEN RING", ref(), 239);
    await record(env, "ELDEN RING Deluxe", ref({ productId: DLX }), 399);
    expect(await points(env, "ELDEN RING", ref())).toEqual([239]);
    expect(await points(env, "אלדן רינג", ref({ locale: "he-il" }))).toEqual([239]);
    expect(await points(env, "ELDEN RING Deluxe", ref({ productId: DLX }))).toEqual([399]);
  });

  test("a tile in search results is recorded under its own product id, when the game is followed", async () => {
    const env = createEnv().loadServiceWorker();
    await record(env, "ELDEN RING", ref(), 239);
    const r = await env.sendFromStore({
      type: "RECORD_PS_PRICES", region: "IL", locale: "en-il",
      items: [{ gameName: "Translated name", id: DLX, amount: 199.5, currency: "ILS" }, { gameName: "Unknown", id: JP, amount: 10, currency: "ILS" }]
    });
    expect(r.recorded).toBe(1);
    expect((await env.history())[`IL|${DLX}`]).toHaveLength(1);
    expect(await self.PSEDb.allGames()).toHaveLength(1);
  });

  test("made-up ids are not stored", async () => {
    const env = createEnv().loadServiceWorker();
    await record(env, "Game", { region: "IL|x", conceptId: "<b>", productId: "../x" }, 10);
    expect(Object.keys(await env.history())).toEqual(["old|ps_ILS_game"]);
  });
});

describe("history from before 4.0", () => {
  test("continues in the edition's series at the first visit", async () => {
    const env = createEnv({ local: snapshots({ "ps_ILS_elden-ring": [[20400, 119.5], [20401, 239]] }) }).loadServiceWorker();
    expect(await points(env, "ELDEN RING", ref())).toEqual([119.5, 239]); // already shown, before anything is recorded
    await record(env, "ELDEN RING", ref(), 200);
    expect(await points(env, "ELDEN RING", ref())).toEqual([119.5, 239, 200]);
    expect(Object.keys(await env.history())).toEqual([`IL|${STD}`]);
  });

  test("another currency or another edition does not take it", async () => {
    const env = createEnv({ local: snapshots({ "ps_ILS_elden-ring": [[20400, 119.5]] }) }).loadServiceWorker();
    await record(env, "ELDEN RING", ref({ region: "US" }), 59.99, "USD");
    await record(env, "ELDEN RING Shadow of the Erdtree", ref({ productId: DLX }), 399);
    expect((await env.history())["old|ps_ILS_elden-ring"]).toEqual([[20400, 119.5]]);
  });

  test("prices read as Swedish kronor are kept but never shown", async () => {
    const env = createEnv({ local: snapshots({ "ps_SEK_elden-ring": [[20400, 100]] }) }).loadServiceWorker();
    await record(env, "ELDEN RING", ref({ region: "SE" }), 799, "SEK");
    expect(await points(env, "ELDEN RING", ref({ region: "SE" }), "SEK")).toEqual([799]);
    expect((await env.history())[`SE|${STD}`]).toHaveLength(2);
  });

  test("a database that does not open leaves the old data alone, and the rest keeps working", async () => {
    const local = snapshots({ "ps_ILS_elden-ring": [[20400, 119.5]] });
    const env = createEnv({ local });
    env.idb.control.failOpen = true;
    env.loadServiceWorker();
    expect((await env.send({ type: "GET_WISHLIST" })).list).toEqual([]);
    expect((await env.send({ type: "FETCH_PRICE_INSIGHT", gameName: "Elden Ring" })).data.found).toBe(true);
    expect(env.stores.local.pse_snapshots).toEqual(local.pse_snapshots);
    expect(env.stores.local.pse_schema).toBeUndefined();
  });
});

describe("wishlist", () => {
  const list = async (env) => (await env.send({ type: "GET_WISHLIST" })).list;

  test("the same edition in another language is the same entry; another edition is not", async () => {
    const env = createEnv().loadServiceWorker();
    await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "ELDEN RING", game: ref() });
    expect((await list(env))[0]).toMatchObject({ conceptId: "10000333", productId: STD, region: "IL" });
    expect((await env.sendFromStore({ type: "IS_IN_WISHLIST", gameName: "אלדן רינג", game: ref({ locale: "he-il" }) })).inWishlist).toBe(true);
    expect((await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "אלדן רינג", game: ref() })).ok).toBe(false);
    await env.sendFromStore({ type: "REMOVE_WISHLIST", gameName: "אלדן רינג", game: ref() });
    expect(await list(env)).toEqual([]);
  });

  test("an entry from before 4.0 gets its ids at the next visit", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "Elden Ring", targetPrice: 20 }] } }).loadServiceWorker();
    await record(env, "ELDEN RING", ref(), 239);
    expect((await list(env))[0]).toMatchObject({ name: "Elden Ring", targets: [{ platform: "pc", value: 20 }], productId: STD, psPrice: { amount: 239, currency: "ILS" } });
  });

  test("the cleaning alarm never forgets a wishlisted or owned game", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "Wished" }], manual_owned: ["Owned"] } }).loadServiceWorker();
    await env.settle();
    const games = [["wished", 1], ["owned", 2], ...Array.from({ length: 2005 }, (_, i) => [`g${i}`, 10 + i])];
    await self.PSEDb.load({ games: games.map(([k, seen]) => ({ id: `n:${k}`, titleKey: k, conceptId: null, names: {}, productIds: [], seen })) });
    await env.fireAlarm("pse-cache-purge");
    const left = new Set((await self.PSEDb.allGames()).map((g) => g.id));
    expect(left.size).toBe(2000);
    expect([left.has("n:wished"), left.has("n:owned"), left.has("n:g0")]).toEqual([true, true, false]);
  });
});
