/** Owned games: manual, synced, and (once confirmed with a real account) from the store's own page. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const { createEnv } = require("./support/sw-env");
const PSEPageData = require("../extension/store/page-data.js");
const PSEStore = require("../extension/store-adapter.js");

const fixture = (f) => fs.readFileSync(path.join(__dirname, "fixtures/ps-store", f), "utf8");
const merged = async (env) => (await env.send({ type: "GET_MERGED_OWNED" })).list;

describe("owned list", () => {
  test("a synced game can be taken off the list, stays off after the next sync, and can come back", async () => {
    const env = createEnv({ local: { psn_owned: ["Journey", "Hades"], manual_owned: ["Celeste"] } }).loadServiceWorker();
    await env.sendFromStore({ type: "REMOVE_MANUAL_OWNED", gameName: "Journey" });
    expect(await merged(env)).toEqual(["Hades", "Celeste"]);
    env.stores.local.psn_owned = ["Journey", "Hades", "Stray"];
    expect(await merged(env)).toEqual(["Hades", "Stray", "Celeste"]);
    await env.sendFromStore({ type: "ADD_MANUAL_OWNED", gameName: "Journey" });
    expect(await merged(env)).toContain("Journey");
  });

  test("many at once: only the new ones are added, and two writers do not lose each other's games", async () => {
    const env = createEnv({ local: { manual_owned: ["Celeste"] } }).loadServiceWorker();
    const [a] = await Promise.all([
      env.send({ type: "ADD_MANUAL_OWNED", gameNames: ["Hades", "celeste", "Hades", "", null] }),
      env.send({ type: "ADD_MANUAL_OWNED", gameName: "Stray" })
    ]);
    expect(a.added).toEqual(["Hades"]);
    expect(await merged(env)).toEqual(["Celeste", "Hades", "Stray"]);
  });

  test("games reported by a store page survive a PSN disconnect and are in the backup", async () => {
    const env = createEnv({ local: { psn_owned: ["Hades"] } }).loadServiceWorker();
    await env.sendFromStore({ type: "PAGE_SAYS_OWNED", gameName: "Journey" });
    await env.sendFromStore({ type: "PAGE_SAYS_OWNED", gameName: "Journey" });
    expect(await merged(env)).toEqual(["Hades", "Journey"]);
    await env.send({ type: "PSN_DISCONNECT" });
    expect(await merged(env)).toEqual(["Journey"]);
  });
});

describe("what the page says", () => {
  const check = (html) => {
    const url = "https://store.playstation.com/en-il/product/EP0700-PPSA04609_00-ELDENRING0000000";
    const doc = new JSDOM(html, { url }).window.document;
    const p = doc.querySelector('link[rel="canonical"]') ? new URL(doc.querySelector('link[rel="canonical"]').href).pathname : new URL(url).pathname;
    const data = PSEPageData.fromDocument(doc, { path: p }).data;
    return { data, owned: PSEStore.selfCheck(doc, { pathname: p }, data).checks.find((c) => c.id === "owned") };
  };

  test("Check this page reports whether ownedTitles is empty, filled or missing, and never which titles", () => {
    const html = fixture("data-product-en-il-elden-ring.html");
    expect(check(html).owned).toMatchObject({ status: "ok", detail: "ownedTitles: empty" });
    const filled = check(html.replace('"ownedTitles":[]', '"ownedTitles":[{"id":"SECRET-TITLE"}]'));
    expect(filled.owned.detail).toBe("ownedTitles: filled");
    expect(JSON.stringify(filled)).not.toContain("SECRET-TITLE");
    expect(check("<h1>x</h1>").owned).toMatchObject({ status: "warn", detail: "ownedTitles: missing" });
  });

  test("marking games as owned from the page stays off until it is confirmed with a real account", () => {
    expect(PSEStore.OWNED_FROM_PAGE).toBe(false);
  });
});
