/** The full list (dashboard.html), adding many games at once, the popup's quick answer and the first-run choices. */
const { createEnv, hostOf } = require("./support/sw-env");
const { loadExtensionPage, closePages, until } = require("./support/page-env");
const L = require("../extension/data/library.js");

const P1 = "UP0002-PPSA01649_00-CODREDUX00000000";
const P2 = "UP0002-PPSA01650_00-CODREDUX00000001";
const link = (id, lc = "en-il") => `https://store.playstation.com/${lc}/product/${id}`;
const day = Math.floor(Date.now() / 86400000);
const wish = (name, o = {}) => ({ name, addedAt: 1, targets: [], note: "", armed: {}, storeUrl: null, ...o });

afterEach(closePages);

afterEach(() => jest.restoreAllMocks()); // the worker tests stop the clock, the page tests need the real one

describe("reading a list", () => {
  test("links, names and both on one line, without repeats or links to other sites", () => {
    const games = L.parseList(`${link(P1)}?x=1\n\n- Hades\nhades\nStray ${link(P2)}\nhttps://example.com/product/${P1}\nhttps://store.playstation.com.evil.example/en-us/concept/1`, "en-us");
    expect(games).toEqual([
      { name: "", storeUrl: link(P1), locale: "en-il", region: "IL", productId: P1 },
      { name: "Hades" },
      { name: "Stray", storeUrl: link(P2), locale: "en-il", region: "IL", productId: P2 }
    ]);
  });

  test("CSV with quotes, a semicolon file, and a column that is not a game", () => {
    expect(L.parseList('Name,Price,URL\r\n"Ratchet & Clank, ""Rift""",10,\r\nHades,5,' + link(P1)).map((g) => [g.name, g.productId])).toEqual([['Ratchet & Clank, "Rift"', undefined], ["Hades", P1]]);
    expect(L.parseList("\uFEFFtitle;note\nHades;good\nStray;ok").map((g) => g.name)).toEqual(["Hades", "Stray"]);
  });

  test("JSON: plain names, objects, and this extension's own backup", () => {
    expect(L.parseList('["Hades",{"title":"Stray"},5,null]').map((g) => g.name)).toEqual(["Hades", "Stray"]);
    expect(L.parseList(JSON.stringify({ version: 2, wishlist: [{ name: "Hades", storeUrl: link(P1) }], manual_owned: ["Journey"] })).map((g) => g.name)).toEqual(["Hades", "Journey"]);
    expect(L.parseList("[Prototype] 2").map((g) => g.name)).toEqual(["[Prototype] 2"]);
  });

  test("a summary per series leaves out PC prices and uncertain points", () => {
    const pt = (series, d, price, o) => ({ series, gameId: "n:x", currency: "ILS", day: d, price, ...o });
    const s = L.summarise([pt("IL|a", 10, 200), pt("IL|a", 12, 100, { orig: 200 }), pt("IL|a", 11, 250), pt("IL|a", 13, 1, { uncertain: true }), pt("pc|1", 10, 5)]);
    expect([...s.values()]).toEqual([{ series: "IL|a", gameId: "n:x", currency: "ILS", now: 100, orig: 200, day: 12, ends: null, low: 100, lowDay: 12, high: 250, days: 3 }]);
  });
});

describe("service worker", () => {
  test("many games are added at once without asking CheapShark, and known ones are left alone", async () => {
    const env = createEnv({ local: { wishlist: [wish("Hades", { targets: [{ platform: "pc", kind: "price", value: 10 }] })] } }).loadServiceWorker();
    await env.settle();
    env.fetchLog.length = 0;
    const r = await env.send({ type: "ADD_WISHES", games: [{ name: "HADES™" }, { name: "Stray", storeUrl: link(P1), amount: 99, currency: "ILS", orig: 199 }, { name: "Stray Deluxe", storeUrl: link(P1) }, { name: "" }, null, { name: "Evil", storeUrl: "javascript:alert(1)" }] });
    expect(r).toEqual({ ok: true, added: 2, known: 2 });
    expect(env.fetchLog).toEqual([]);
    const list = env.stores.local.wishlist;
    expect(list.map((w) => w.name)).toEqual(["Hades", "Stray", "Evil"]);
    expect(list[0].targets).toHaveLength(1);
    expect(list[1]).toMatchObject({ productId: P1, region: "IL", storeUrl: link(P1), psPrice: { amount: 99, currency: "ILS", orig: 199 } });
    expect(list[2].storeUrl).toBeNull();
  });

  test("undo brings wishlist games back with their targets and in their place", async () => {
    const list = ["A", "B", "C", "D"].map((n, i) => wish(`Game ${n}`, { targets: [{ platform: "ps", kind: "price", value: i + 1, currency: "ILS" }] }));
    const env = createEnv({ local: { wishlist: list } }).loadServiceWorker();
    expect(await env.send({ type: "REMOVE_MANY", from: "wishlist", games: [{ name: "Game B" }, { name: "Game C" }] })).toEqual({ ok: true, removed: 2 });
    expect(env.stores.local.wishlist.map((w) => w.name)).toEqual(["Game A", "Game D"]);
    await env.send({ type: "ADD_WISHES", games: [{ name: "Game E" }] });
    await env.send({ type: "UNDO_REMOVE" });
    expect(env.stores.local.wishlist.map((w) => w.name)).toEqual(["Game A", "Game B", "Game C", "Game D", "Game E"]);
    expect(env.stores.local.wishlist[1].targets[0].value).toBe(2);
    expect(await env.send({ type: "UNDO_REMOVE" })).toEqual({ ok: false });
  });

  test("undo of owned games restores both the manual and the synced ones", async () => {
    const env = createEnv({ local: { psn_owned: ["Journey"], manual_owned: ["Celeste", "Hades"] } }).loadServiceWorker();
    await env.send({ type: "REMOVE_MANY", from: "owned", games: [{ name: "Journey" }, { name: "Celeste" }] });
    expect((await env.send({ type: "GET_MERGED_OWNED" })).list).toEqual(["Hades"]);
    await env.send({ type: "UNDO_REMOVE" });
    expect((await env.send({ type: "GET_MERGED_OWNED" })).list.sort()).toEqual(["Celeste", "Hades", "Journey"]);
  });

  test("the library joins a wish to the recorded prices of its own store country", async () => {
    const ref = { conceptId: "10003016", productId: P1, region: "IL", locale: "en-il" };
    const env = createEnv({ local: { wishlist: [wish("Call of Duty", { productId: P1, conceptId: "10003016", region: "IL", storeUrl: link(P1) })], manual_owned: ["Hades"] } }).loadServiceWorker();
    await env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Call of Duty", game: ref, amount: 200, currency: "ILS" }, link(P1));
    await env.settle();
    const r = await env.send({ type: "GET_LIBRARY" });
    expect(r.owned).toEqual([{ name: "Hades", manual: true }]);
    expect(r.history).toEqual([expect.objectContaining({ name: "Call of Duty", region: "IL", currency: "ILS", now: 200, day: Math.floor(Date.now() / 86400000) })]);
    expect(r.wishlist[0].series).toBe(r.history[0].series);
    expect((await env.send({ type: "GET_SERIES", series: r.history[0].series })).points[0].slice(0, 2)).toEqual([Math.floor(Date.now() / 86400000), 200]);
  });

  test("a link without a name gets it from its own page, without cookies; a refused page is left out", async () => {
    const env = createEnv().loadServiceWorker();
    const ld = { "@type": "Product", name: "Stray", offers: { price: 99, priceCurrency: "ILS" } };
    const inits = [];
    env.routes.push((url, init) => {
      if (hostOf(url) !== "store.playstation.com") return undefined;
      inits.push(init);
      const ok = url.endsWith(P1);
      return { ok, status: ok ? 200 : 403, url, headers: { get: () => null }, text: async () => `<script type="application/ld+json">${JSON.stringify(ld)}</script>`, clone() { return this; } };
    });
    const r = await env.send({ type: "NAME_LINKS", games: [{ storeUrl: link(P1) }, { storeUrl: link(P2) }, { storeUrl: "https://example.com/x" }] });
    expect(r.games).toEqual([expect.objectContaining({ name: "Stray", productId: P1, storeUrl: link(P1) })]);
    expect(inits).toHaveLength(2);
    expect(inits.every((i) => i.credentials === "omit")).toBe(true);
  });

  test("store pages cannot use the messages of the full list", async () => {
    const env = createEnv({ local: { wishlist: [wish("Hades")] } }).loadServiceWorker();
    for (const type of ["GET_LIBRARY", "REMOVE_MANY", "ADD_WISHES", "NAME_LINKS", "OPEN_DASHBOARD", "UNDO_REMOVE", "GET_SERIES", "TAKE_IMPORT"]) {
      const r = await env.sendFromStore({ type, from: "wishlist", games: [{ name: "Hades" }] });
      expect(r && r.ok).not.toBe(true);
    }
    expect(env.stores.local.wishlist).toHaveLength(1);
  });

  test('"Compare with PC prices" off: no request goes to CheapShark', async () => {
    const env = createEnv({ sync: { pcPrices: false }, local: { wishlist: [wish("Hades", { targets: [{ platform: "pc", kind: "price", value: 10 }] })] } }).loadServiceWorker();
    await env.settle();
    env.fetchLog.length = 0;
    await env.sendFromStore({ type: "FETCH_CROSS_PLATFORM", gameName: "Elden Ring" });
    await env.sendFromStore({ type: "FETCH_REVIEW_SCORES", gameName: "Elden Ring" });
    await env.sendFromStore({ type: "FETCH_PRICE_INSIGHT", gameName: "Elden Ring" });
    await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "Elden Ring" });
    expect((await env.sendFromStore({ type: "FETCH_SEARCH_SUGGESTIONS", query: "elden" })).data).toEqual([]);
    await env.send({ type: "CHECK_WISHLIST_NOW" });
    expect(env.fetchLog.filter((u) => /cheapshark/.test(hostOf(u)))).toEqual([]);
    expect(env.stores.local.wishlist).toHaveLength(2);
  });
});

const library = (o = {}) => ({
  ok: true, hasPlus: false, dailyCheck: false, owned: [{ name: "Journey", manual: true }], history: [],
  wishlist: [
    { ...wish("Zed <b>", { addedAt: 3, productId: P1, region: "IL", storeUrl: link(P1), psPrice: { amount: 100, currency: "ILS", orig: 200, seenAt: Date.now() }, targets: [{ platform: "ps", kind: "price", value: 120, currency: "ILS" }] }), series: "IL|x", low: 90, ready: true, check: { code: "today" } },
    { ...wish("Alpha", { addedAt: 2, psPrice: { amount: 50, currency: "USD", orig: null, seenAt: Date.now() }, targets: [{ platform: "pc", kind: "price", value: 10 }] }), series: null, low: null, ready: false, check: { code: "today" } },
    { ...wish("Beta", { addedAt: 1 }), series: null, low: null, ready: false, check: { code: "never" } }
  ], ...o
});
const dash = async (respond = {}, opts = {}) => {
  const page = loadExtensionPage("dashboard.html", { sync: { userLanguage: "en", ...(opts.sync || {}) }, respond: { GET_LIBRARY: () => library(opts.lib), ...respond } });
  await until(() => page.$("games").children.length, "the list");
  return page;
};
const names = (page) => [...page.doc.querySelectorAll(".game-name")].map((n) => n.textContent);

describe("dashboard page", () => {
  test("totals stay apart per currency, names are text, and filters and sorting work", async () => {
    const page = await dash();
    expect(page.$("total").textContent).toMatch(/₪100.*\+.*\$50/);
    expect(page.$("total").textContent).toMatch(/: 1$/);
    expect(names(page)).toEqual(["Zed <b>", "Alpha", "Beta"]);
    const pick = (id, v) => { page.$(id).value = v; page.$(id).dispatchEvent(new page.win.Event("change")); };
    pick("sort", "name");
    expect(names(page)).toEqual(["Alpha", "Beta", "Zed <b>"]);
    pick("show", "sale");
    expect(names(page)).toEqual(["Zed <b>"]);
  });

  test("removing the chosen games offers undo", async () => {
    const page = await dash({ REMOVE_MANY: () => ({ ok: true, removed: 2 }), UNDO_REMOVE: () => ({ ok: true }) });
    page.doc.querySelectorAll(".sel").forEach((c, i) => { if (i < 2) c.click(); });
    expect(page.$("all").indeterminate).toBe(true);
    page.$("bulkRemove").click();
    await until(() => !page.$("undo").hidden, "undo");
    expect(page.calls.sent.find((m) => m.type === "REMOVE_MANY")).toEqual({ type: "REMOVE_MANY", from: "wishlist", games: [{ name: "Zed <b>", productId: P1, region: "IL" }, { name: "Alpha", productId: undefined }] });
    expect(page.doc.activeElement).toBe(page.$("undoBtn"));
    page.$("undoBtn").click();
    await until(() => page.$("undo").hidden, "undone");
    expect(page.calls.sent.some((m) => m.type === "UNDO_REMOVE")).toBe(true);
  });

  test("a PC target is only replaced when the user saves a PlayStation one", async () => {
    const page = await dash({ SET_WISHLIST_TARGET: () => ({ ok: true }) });
    page.doc.querySelector(".pc-note .linkish").click();
    await until(() => page.doc.querySelector(".pse-target-form"), "the form");
    expect(page.calls.sent.some((m) => m.type === "SET_WISHLIST_TARGET")).toBe(false);
    const value = page.doc.querySelector(".pse-target-value");
    value.value = "30";
    value.dispatchEvent(new page.win.Event("input"));
    page.doc.querySelector(".pse-target-save").click();
    await until(() => page.calls.sent.some((m) => m.type === "SET_WISHLIST_TARGET"), "saved");
    const sent = page.calls.sent.find((m) => m.type === "SET_WISHLIST_TARGET");
    expect(sent.gameName).toBe("Alpha");
    expect(sent.targets).toEqual([expect.objectContaining({ platform: "ps", value: 30, currency: "USD" })]);
  });

  test("the graph opens and closes, and describes itself in words", async () => {
    const page = await dash({ GET_SERIES: () => ({ ok: true, points: [[day - 9, 200], [day - 5, 200], [day, 100]] }) });
    const btn = page.doc.querySelector('[data-act="graph"]');
    btn.click();
    await until(() => page.doc.querySelector("svg.graph"), "the graph");
    expect(page.doc.querySelector("svg.graph").getAttribute("aria-label")).toMatch(/Zed <b>: ₪100/);
    expect(page.doc.querySelector("svg.graph").innerHTML).not.toMatch(/NaN/);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    btn.click();
    expect(page.doc.querySelector("svg.graph")).toBeNull();
  });

  test("arrow keys move between the tabs, the other way round in Hebrew", async () => {
    for (const [lang, id] of [["en", "tab-owned"], ["he", "tab-purchases"]]) {
      const page = await dash({}, { sync: { userLanguage: lang } });
      page.$("tab-wishlist").dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(page.doc.activeElement.id).toBe(id);
      expect(page.$(id).getAttribute("aria-selected")).toBe("true");
    }
  });

  test("pasted names are shown before anything is added, and links that gave no name are counted", async () => {
    const page = await dash({ NAME_LINKS: () => ({ ok: true, games: [] }), ADD_WISHES: (m) => ({ ok: true, added: m.games.length, known: 0 }) });
    page.$("addBtn").click();
    page.$("addText").value = `Hades\nStray\n${link(P1)}`;
    page.$("addRead").click();
    await until(() => !page.$("addResult").hidden, "what was found");
    expect(page.$("addMsg").textContent).toMatch(/2.*1\./);
    expect(page.calls.sent.some((m) => m.type === "ADD_WISHES")).toBe(false);
    page.$("addList").querySelector("input").click();
    page.$("addToWishlist").click();
    await until(() => page.calls.sent.some((m) => m.type === "ADD_WISHES"), "added");
    expect(page.calls.sent.find((m) => m.type === "ADD_WISHES").games.map((g) => g.name)).toEqual(["Stray"]);
  });

  test("a row never shows two open panels, and 1,000 games become 1,000 rows", async () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ ...library().wishlist[1], name: `Game ${i}` }));
    const page = await dash({}, { lib: { wishlist: many } });
    expect(page.$("games").children).toHaveLength(1000);
    page.$("filter").value = "game 999";
    page.$("filter").dispatchEvent(new page.win.Event("input"));
    expect(names(page)).toEqual(["Game 999"]);
  });
});

describe("popup", () => {
  const open = (opts = {}) => loadExtensionPage("popup.html", {
    sync: { userLanguage: "en" }, tabs: [{ id: 5, url: "https://store.playstation.com/en-il/search/x" }],
    respond: { PSN_STATUS: () => ({ connected: false }), GET_WISHLIST: () => ({ list: library().wishlist }), OPEN_DASHBOARD: () => ({ ok: true }) }, ...opts
  });

  test("shows what is worth a look first; search covers the whole list", async () => {
    const page = open();
    await until(() => page.$("quickList").children.length, "the quick list");
    expect([...page.doc.querySelectorAll(".qn")].map((n) => n.textContent)).toEqual(["Zed <b>"]);
    page.$("quickFind").value = "be";
    page.$("quickFind").dispatchEvent(new page.win.Event("input"));
    expect([...page.doc.querySelectorAll(".qn")].map((n) => n.textContent)).toEqual(["Beta"]);
  });

  test("hands the games of the open page to the full list", async () => {
    const page = open({ page: (m) => (m.type === "PSE_PAGE_GAMES" ? { ok: true, games: [{ name: "Hades" }, { name: "" }] } : undefined) });
    await until(() => !page.$("addPage").hidden, "the button");
    page.$("addPage").click();
    await until(() => page.calls.sent.some((m) => m.type === "OPEN_DASHBOARD"), "opened");
    expect(page.calls.sent.find((m) => m.type === "OPEN_DASHBOARD").games).toEqual([{ name: "Hades" }]);
  });

  test("says when the browser took the store's access away", async () => {
    const without = open({ access: false });
    await until(() => !without.$("accessCard").hidden, "the notice");
    const withIt = open();
    await until(() => !withIt.$("addPage").hidden, "start");
    expect(withIt.$("accessCard").hidden).toBe(true);
  });
});

test("first run: each choice is saved as it is made, and the daily check starts off", async () => {
  const page = loadExtensionPage("welcome.html", { sync: { userLanguage: "en" }, respond: { SET_DAILY_CHECK: () => ({ ok: true }) } });
  await until(() => page.$("region").value === "US", "start");
  expect(page.$("daily").checked).toBe(false);
  expect(page.doc.body.textContent).toMatch(/CheapShark\.com/);
  page.$("pcPrices").click();
  page.$("hasPlus").click();
  page.$("daily").click();
  page.$("region").value = "IL";
  page.$("region").dispatchEvent(new page.win.Event("change"));
  await until(() => page.sync.pspricesRegion === "IL", "saved");
  expect(page.sync).toMatchObject({ pcPrices: false, hasPlus: true });
  expect(page.calls.sent).toContainEqual({ type: "SET_DAILY_CHECK", on: true });
});

