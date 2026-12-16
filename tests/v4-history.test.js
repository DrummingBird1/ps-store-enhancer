/** The price history database, and moving 2.7.1 / 3.0.x data into it without losing a day. */
const { createIndexedDB } = require("./support/fake-idb.js");

let db;
let M;
let idb;
beforeEach(() => {
  jest.resetModules();
  idb = createIndexedDB();
  globalThis.indexedDB = idb;
  db = require("../extension/data/db.js");
  M = require("../extension/data/migrations.js");
});
afterAll(() => delete globalThis.indexedDB);

function area(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    failOn: null,
    async get(keys) {
      return structuredClone(keys === null ? data : Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]])));
    },
    async set(o) {
      if (this.failOn && this.failOn in o) throw new Error("stopped here");
      Object.assign(data, structuredClone(o));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
    }
  };
}
const row = (series, day, price, more = {}) => ({ series, day, gameId: "c:1", price, currency: "ILS", ...more });

describe("history", () => {
  test("one point per day; the same price later that day keeps the sale details", async () => {
    await db.record([row("IL|A", 20000, 100, { orig: 200, ends: 20005 })]);
    await db.record([row("IL|A", 20000, 100)]);
    await db.record([row("IL|A", 20001, 90)]);
    expect((await db.rowsOf("IL|A")).map(db.toPoint)).toEqual([
      [20000, 100, 200, null, 20005],
      [20001, 90]
    ]);
  });

  test("editions and countries are separate series", async () => {
    await db.record([row("IL|STANDARD", 20000, 100), row("IL|DELUXE", 20000, 150), row("DE|STANDARD", 20000, 30)]);
    expect(await db.rowsOf("IL|STANDARD")).toHaveLength(1);
    expect((await db.rowsOf("DE|STANDARD"))[0].price).toBe(30);
  });

  test("a game collects its names and editions", async () => {
    await db.saveGame({ id: "c:1", conceptId: "1", names: { "en-il": "Game" }, productIds: ["A"], seen: 5 });
    await db.saveGame({ id: "c:1", names: { "ja-jp": "ゲーム" }, englishName: "Game", productIds: ["B"], seen: 3 });
    expect(await db.getGame("c:1")).toMatchObject({ conceptId: "1", names: { "en-il": "Game", "ja-jp": "ゲーム" }, englishName: "Game", productIds: ["A", "B"], seen: 5 });
    expect(await db.allGames()).toHaveLength(1);
  });

  test("500 tracked games all stay; above the limit only untracked ones go, oldest first", async () => {
    const keep = new Set();
    for (let i = 0; i < 520; i++) {
      await db.saveGame({ id: `c:${i}`, seen: i });
      await db.record([row(`IL|${i}`, 20000, 10, { gameId: `c:${i}` })]);
      if (i < 500) keep.add(`c:${i}`); // the oldest ones are the tracked ones
    }
    expect(await db.prune(keep, 510)).toBe(10);
    const left = new Set((await db.allGames()).map((g) => g.id));
    expect([...keep].every((id) => left.has(id))).toBe(true);
    expect(left.has("c:500")).toBe(false);
    expect(await db.rowsOf("IL|500")).toEqual([]);
    expect(await db.rowsOf("IL|519")).toHaveLength(1);
    expect(await db.prune(keep, 100)).toBe(10); // still over the limit, and every tracked game is still here
    expect(await db.allGames()).toHaveLength(500);
  });

  test("old points join the edition's series once, without replacing a day it already has", async () => {
    await db.record([row("old|ps_ILS_game", 19000, 80), row("old|ps_ILS_game", 20000, 999), row("IL|A", 20000, 100)]);
    expect(await db.adoptSeries("old|ps_ILS_game", "IL|A", "c:1")).toBe(2);
    expect((await db.rowsOf("IL|A")).map((r) => [r.day, r.price])).toEqual([[19000, 80], [20000, 100]]);
    expect(await db.adoptSeries("old|ps_ILS_game", "IL|A", "c:1")).toBe(0);
  });

  test("a write that fails half-way leaves nothing behind", async () => {
    idb.control.failPutAfter = 1;
    await expect(db.record([row("IL|A", 20000, 1), row("IL|B", 20001, 2)])).rejects.toThrow("Quota");
    idb.control.failPutAfter = Infinity;
    expect(await db.rowsOf("IL|A")).toEqual([]);
  });

  test("a database that cannot be opened is tried again at the next call", async () => {
    idb.control.failOpen = true;
    await expect(db.counts()).rejects.toThrow();
    idb.control.failOpen = false;
    expect(await db.counts()).toEqual({ games: 0, points: 0 });
  });
});

describe("migration", () => {
  const v271 = { wishlist: [{ name: "Hades", targetPrice: 10 }], manual_owned: ["Celeste"], pse_snapshots: { pc_hades: { p: [[19900, 12.49], [19901, 9.99]], u: 19901 } } };
  const v301 = {
    wishlist: [{ name: "Elden Ring", storeUrl: "https://store.playstation.com/en-il/concept/10000333", psPrice: { amount: 239, currency: "ILS" } }],
    manual_owned: [],
    psn_owned: ["Astro Bot"],
    psn_refresh_token: "must-not-be-copied",
    pse_snapshots: {
      "ps_ILS_elden ring": { p: [[20400, 239], [20401, 119.5, 239, 50, 20410, 99]], u: 20401 },
      "ps_SEK_elden ring": { p: [[20402, 799]], u: 20402 },
      "pc_elden ring": { p: [[20400, 35.99]], u: 20400 }
    }
  };
  const run = (local, sync = area({ theme: "dark" }), now = 1e12) => M.run({ storage: local, sync, db, now });

  test("2.7.1 data", async () => {
    const local = area(v271);
    expect(await run(local)).toEqual({ ran: true, games: 1, points: 2, skipped: 0 });
    expect((await db.rowsOf("pc|hades")).map((r) => r.price)).toEqual([12.49, 9.99]);
    expect(local.data.wishlist).toEqual(v271.wishlist);
    expect(local.data.manual_owned).toEqual(["Celeste"]);
    expect(local.data.pse_snapshots).toBeUndefined();
  });

  test("3.0.1 data: every day, sale details, and kronor marked as uncertain", async () => {
    const local = area(v301);
    expect(await run(local)).toMatchObject({ games: 1, points: 4 });
    expect((await db.rowsOf("old|ps_ILS_elden ring")).map(db.toPoint)[1]).toEqual([20401, 119.5, 239, 50, 20410, 99]);
    expect((await db.rowsOf("old|ps_SEK_elden ring"))[0].uncertain).toBe(true);
    expect((await db.rowsOf("old|ps_ILS_elden ring"))[0].uncertain).toBeUndefined();
  });

  test("the copy that is kept has the user's data and settings, and nothing from the PlayStation account", async () => {
    const local = area(v301);
    await run(local);
    const copy = local.data.pse_backup_v3;
    expect(copy).toMatchObject({ wishlist: v301.wishlist, settings: { theme: "dark" }, snapshots: v301.pse_snapshots });
    expect(JSON.stringify(copy)).not.toContain("must-not-be-copied");
    expect(copy.psn_owned).toBeUndefined();
    await run(local, undefined, 1e12 + 59 * 86400000);
    expect(local.data.pse_backup_v3).toBeDefined();
    await run(local, undefined, 1e12 + 61 * 86400000);
    expect(local.data.pse_backup_v3).toBeUndefined();
  });

  test("300 games arrive complete", async () => {
    const snaps = {};
    for (let i = 0; i < 300; i++) snaps[`ps_ILS_game ${i}`] = { p: Array.from({ length: 20 }, (_, d) => [20000 + d, 50 + d]), u: 20019 };
    expect(await run(area({ pse_snapshots: snaps }))).toMatchObject({ games: 300, points: 6000 });
    expect(await db.counts()).toEqual({ games: 300, points: 6000 });
  });

  test("a new or empty install, and a second run", async () => {
    const local = area({});
    expect(await run(local)).toMatchObject({ ran: true, points: 0 });
    expect(await run(local)).toEqual({ ran: false });
  });

  test("damaged entries are left out, the rest arrives", async () => {
    const local = area({ pse_snapshots: { "ps_ILS_good": { p: [[20000, 10], "x", [null, 5], [20001, -3], [20002, 12]] }, junk: 5, "ps_ILS_bad": { p: "no" }, "ps_ILS_": { p: [[20000, 1]] } } });
    expect(await run(local)).toMatchObject({ points: 2, skipped: 4 });
    expect((await db.rowsOf("old|ps_ILS_good")).map((r) => r.day)).toEqual([20000, 20002]);
    expect((await run(area({ pse_snapshots: "broken", pse_schema: "?" }))).ran).toBe(true);
  });

  test.each(["pse_backup_v3", "points", "pse_schema"])("stopped at %s: nothing is lost and the next start finishes", async (step) => {
    const local = area(v301);
    if (step === "points") idb.control.failPutAfter = 2;
    else local.failOn = step;
    await expect(run(local)).rejects.toThrow();
    expect(local.data.pse_snapshots).toEqual(v301.pse_snapshots);
    local.failOn = null;
    idb.control.failPutAfter = Infinity;
    expect(await run(local)).toMatchObject({ ran: true, points: 4 });
    expect(await db.counts()).toEqual({ games: 1, points: 4 });
    expect(local.data.pse_snapshots).toBeUndefined();
  });
});
