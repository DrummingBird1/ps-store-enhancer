/** Backup file (format 2), type labels in every store language, and the PC side's name. */
const { createEnv } = require("./support/sw-env");
const Store = require("../extension/store-adapter.js");
const Types = require("../extension/data/product-types.js");

const ID = "EP0700-PPSA04609_00-ELDENRING0000000";
const ref = { region: "IL", locale: "en-il", conceptId: "10000333", productId: ID, englishName: "ELDEN RING", productIds: [ID] };
const fileOf = async (env) => JSON.parse(JSON.stringify((await env.send({ type: "EXPORT_BACKUP" })).backup));

describe("backup", () => {
  test("everything comes back in a new browser, and nothing about the sign-in is in the file", async () => {
    const a = createEnv({ local: { psn_refresh_token: "REFRESH", psn_owned: ["Synced"], manual_owned: ["Journey"] }, sync: { theme: "light", hideDlc: true } }).loadServiceWorker();
    await a.sendFromStore({ type: "ADD_WISHLIST", gameName: "ELDEN RING", game: ref, storeUrl: `https://store.playstation.com/en-il/product/${ID}?x=1`, psPrice: { amount: 239, currency: "ILS" }, targetPrice: 20 });
    await a.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "ELDEN RING", game: ref, amount: 239, currency: "ILS" });
    const history = await a.history();
    const file = await fileOf(a);
    expect(JSON.stringify(file)).not.toMatch(/REFRESH|psn_|token/i);

    const b = createEnv().loadServiceWorker();
    const preview = await b.send({ type: "IMPORT_BACKUP", backup: file });
    expect(preview.counts).toMatchObject({ wishlist: 1, owned: 1, skipped: 0 });
    expect((await b.send({ type: "GET_WISHLIST" })).list).toEqual([]); // a preview changes nothing
    await b.send({ type: "IMPORT_BACKUP", backup: file, apply: true, settings: true });
    expect(await b.history()).toEqual(history);
    expect((await b.send({ type: "GET_WISHLIST" })).list[0]).toMatchObject({ name: "ELDEN RING", productId: ID, targets: [{ platform: "pc", kind: "price", value: 20 }], psPrice: { amount: 239, currency: "ILS" }, storeUrl: `https://store.playstation.com/en-il/product/${ID}` });
    expect(b.stores.sync).toMatchObject({ theme: "light", hideDlc: true });
    expect((await b.send({ type: "IMPORT_BACKUP", backup: file, apply: true })).counts).toMatchObject({ wishlist: 0, owned: 0, prices: 0 });
  });

  test("files from older versions still open, under every name the extension has had", async () => {
    for (const app of ["PS Store Enhancer", "PS Store Insight", "GameDeals+ for PS Store"]) {
      const env = createEnv().loadServiceWorker();
      const r = await env.send({ type: "IMPORT_BACKUP", apply: true, backup: { app, version: "2.9", manual_owned: ["Journey"], wishlist: [{ name: "Valheim", targetPrice: "15", note: "x" }], pse_snapshots: { ps_ILS_valheim: { p: [[20400, 95.2]], u: 20400 } } } });
      expect(r.counts).toMatchObject({ wishlist: 1, owned: 1, prices: 1 });
      expect((await env.send({ type: "GET_WISHLIST" })).list[0]).toMatchObject({ name: "Valheim", targets: [{ platform: "pc", value: 15 }] });
    }
  });

  test("a hostile file adds nothing it should not", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "Mine", note: "keep", psPrice: { amount: 10, currency: "USD" } }] } }).loadServiceWorker();
    const backup = {
      app: "PS Store Enhancer", format: 2,
      settings: { theme: "<img>", hideDlc: "yes", displayCurrency: "EUR", psn_access_token: "x", cardOrder: ["trophies", "evil"] },
      wishlist: [{ name: "Mine", note: "overwrite" }, { name: "Bad link", storeUrl: "javascript:alert(1)", psPrice: { amount: 1e9, currency: "USD" }, targetPercent: 900 }, { name: {} }, null],
      manual_owned: ["", 5],
      history: { games: [{ id: "x" }], points: [{ series: "evil", day: 20400, gameId: "n:x", price: 1, currency: "USD" }, { series: `IL|${ID}`, day: 99999, gameId: "n:x", price: 1, currency: "USD" }] }
    };
    const r = await env.send({ type: "IMPORT_BACKUP", apply: true, settings: true, backup });
    expect(r.counts).toMatchObject({ wishlist: 1, owned: 0, prices: 0, skipped: 7 });
    const { list } = await env.send({ type: "GET_WISHLIST" });
    expect(list[0]).toMatchObject({ name: "Mine", note: "keep", psPrice: { amount: 10 } });
    expect(list[1]).toMatchObject({ name: "Bad link", storeUrl: null, targets: [] });
    expect(list[1].psPrice).toBeUndefined();
    expect(env.stores.sync.displayCurrency).toBe("EUR");
    expect(env.stores.sync.cardOrder).toEqual(["trophies"]);
    expect(env.stores.sync.theme).not.toBe("<img>");
    expect(env.stores.sync.psn_access_token).toBeUndefined();
    for (const bad of [null, "x", [], { app: "Other" }, { app: "PS Store Enhancer", format: 3 }]) {
      expect(await env.send({ type: "IMPORT_BACKUP", apply: true, backup: bad })).toEqual({ ok: false });
    }
  });

  test("an import and a change to the wishlist at the same moment both survive", async () => {
    const env = createEnv().loadServiceWorker();
    await Promise.all([
      env.send({ type: "IMPORT_BACKUP", apply: true, backup: { app: "PS Store Enhancer", wishlist: [{ name: "From file" }] } }),
      env.send({ type: "ADD_WISHLIST", gameName: "From page" })
    ]);
    expect((await env.send({ type: "GET_WISHLIST" })).list.map((w) => w.name).sort()).toEqual(["From file", "From page"]);
  });

  test("when the database does not open, the old history is read and the page is told", async () => {
    const env = createEnv({ local: { pse_snapshots: { ps_ILS_valheim: { p: [[20400, 95.2]], u: 20400 } } } });
    env.idb.control.failOpen = true;
    env.loadServiceWorker();
    expect(await env.sendFromStore({ type: "PS_PRICE_HISTORY", gameName: "Valheim", currency: "ILS" })).toMatchObject({ ok: true, offline: true, points: [[20400, 95.2]] });
    expect(await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Valheim", amount: 90, currency: "ILS" })).toEqual({ ok: true });
  });
});

describe("type labels", () => {
  const hidden = (type, opts) => Store.shouldHideTile({ name: "Elden Ring", type }, opts);

  test.each(["Map", "Karte", "Mapa", "Carte", "Harita", "マップ", "지도", "地圖", "خريطة", "Пакет карт"])("%s is hidden by the DLC filter", (label) => {
    expect(hidden(label, { hideDlc: true })).toBe("dlc");
    expect(hidden(label, { hideAddons: true })).toBe(null);
  });

  test.each(["Virtuelle Währung", "Extension", "Pack d’extensions", "Eklenti", "追加コンテンツ", "가상 통화", "Дополнение", "Expansão"])("%s is hidden by the add-on filter", (label) => {
    expect(hidden(label, { hideAddons: true })).toBe("addon");
  });

  test("games stay, and a label nobody has listed hides nothing and is reported", () => {
    for (const label of [...Types.LABELS.game, "Etwas Neues", ""]) expect(hidden(label, { hideAddons: true, hideDlc: true })).toBe(null);
    expect(Store.classifyTile({ name: "x", type: "Etwas Neues" }).unknown).toBe("Etwas Neues");
    expect(Store.classifyTile({ name: "x", type: "" }).unknown).toBe(null);
  });

  test("no label has two meanings", () => {
    const all = Object.values(Types.LABELS).flat().map((l) => l.toLowerCase());
    expect(all.filter((l, i) => all.indexOf(l) !== i)).toEqual([]);
  });
});

describe("the name used on the PC side", () => {
  const insight = (env, gameName, game) => env.sendFromStore({ type: "FETCH_PRICE_INSIGHT", gameName, game });

  test("a Japanese page is matched by the page's English name", async () => {
    const env = createEnv().loadServiceWorker();
    const r = await insight(env, "エルデンリング", { ...ref, region: "JP", locale: "ja-jp" });
    expect(r.data).toMatchObject({ found: true });
    expect(r.data.points).toHaveLength(1);
  });

  test("without an English name nothing is guessed and nothing is sent", async () => {
    const env = createEnv().loadServiceWorker();
    expect((await insight(env, "エルデンリング", { ...ref, region: "JP", locale: "ja-jp", englishName: null })).data).toEqual({ found: false });
    expect(env.fetchLog.filter((u) => u.includes("cheapshark"))).toEqual([]);
  });
});
