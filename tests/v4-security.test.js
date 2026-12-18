/**
 * 4.0 "Bullseye", urgent fixes: who may ask the worker for what, how the optional PlayStation sign-in is kept, and
 * start-up work that used to run only on install or update.
 */
const { createEnv, jsonResponse, hostOf } = require("./support/sw-env");

const SONY = "https://ca.account.sony.com";
const NPSSO = "GOOD" + "x".repeat(56);
jest.setTimeout(20000);
afterEach(() => jest.restoreAllMocks());

const redirect = (location) => ({
  ok: false, status: 302, type: "basic", url: "", headers: { get: (k) => (k.toLowerCase() === "location" ? location : null) },
  json: async () => ({}), clone() { return this; }, text: async () => ""
});

/** A Sony that accepts any sign-in. `hold` is awaited before the answer to that step. */
function fakeSony(env, hold = {}) {
  const n = { authorize: 0, token: 0, refresh: 0 };
  env.route(async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "ca.account.sony.com" && u.pathname.endsWith("/authorize")) {
      n.authorize++;
      n.cookieDuringAuth = env.getCookie(SONY, "npsso");
      if (hold.authorize) await hold.authorize;
      return redirect("com.scee.psxandroid.scecompcall://redirect?code=v3.TESTCODE");
    }
    if (u.hostname === "ca.account.sony.com" && u.pathname.endsWith("/token")) {
      const refresh = String(init.body).includes("grant_type=refresh_token");
      n[refresh ? "refresh" : "token"]++;
      if (refresh && hold.refresh) await hold.refresh;
      return jsonResponse({ access_token: `acc-${n.token}-${n.refresh}`, refresh_token: "ref-1", expires_in: 3600 });
    }
    if (u.hostname === "m.np.playstation.com" && u.pathname.includes("/profiles")) return jsonResponse({ onlineId: "Tester" });
    if (u.hostname === "m.np.playstation.com" && u.pathname.includes("/trophyTitles")) {
      if (hold.trophies) await hold.trophies;
      return jsonResponse({ totalItemCount: 1, trophyTitles: [{ trophyTitleName: "Hades", progress: 5, npCommunicationId: "N1", definedTrophies: { gold: 1 }, earnedTrophies: {} }] });
    }
    return undefined;
  });
  return n;
}
const gate = () => { let open; const p = new Promise((r) => (open = r)); p.open = open; return p; };

describe("only the right sender gets an answer", () => {
  const PRIVATE = [
    { type: "PSN_AUTHENTICATE", npsso: NPSSO }, { type: "PSN_AUTO_DETECT" }, { type: "PSN_CONNECT_DETECTED" }, { type: "PSN_STATUS" },
    { type: "PSN_FETCH_LIBRARY" }, { type: "PSN_DISCONNECT" }, { type: "WIPE_ALL_DATA" }, { type: "DIAG_GET" },
    { type: "EXPORT_BACKUP" }, { type: "IMPORT_BACKUP", backup: {} }, { type: "CLEAR_CACHE" }
  ];

  test("a store page cannot use the sign-in, erase or diagnostics messages", async () => {
    const env = createEnv({ local: { wishlist: [{ name: "Keep me" }] } }).loadServiceWorker();
    env.setCookie(SONY, "npsso", NPSSO);
    const sony = fakeSony(env);
    for (const msg of PRIVATE) expect([msg.type, await env.sendFromStore(msg)]).toEqual([msg.type, { ok: false, success: false, error: "forbidden" }]);
    expect(sony.authorize).toBe(0);
    expect(env.stores.local.wishlist).toHaveLength(1);
  });

  test("a store page still gets what the cards need", async () => {
    const env = createEnv().loadServiceWorker();
    expect(await env.sendFromStore({ type: "IS_GAME_OWNED", gameName: "Hades" })).toEqual({ owned: false });
    expect(await env.sendFromStore({ type: "GET_RATES", target: "USD" })).toMatchObject({ ok: true });
  });

  test("other extensions, other sites and unknown senders get nothing", async () => {
    const env = createEnv().loadServiceWorker();
    const refused = { ok: false, success: false, error: "forbidden" };
    expect(await env.send({ type: "GET_WISHLIST" }, { id: "someone-else", url: "chrome-extension://other/x.html" })).toEqual(refused);
    expect(await env.send({ type: "GET_WISHLIST" }, {})).toEqual(refused);
    expect(await env.sendFromStore({ type: "IS_GAME_OWNED", gameName: "x" }, "https://evil.example/en-us/")).toEqual(refused);
    expect(await env.sendFromStore({ type: "IS_GAME_OWNED", gameName: "x" }, "http://store.playstation.com/")).toEqual(refused);
  });

  test("auto-detect never hands the sign-in token to a page: the worker connects by itself", async () => {
    const env = createEnv().loadServiceWorker();
    fakeSony(env);
    env.setCookie(SONY, "npsso", NPSSO);
    const found = await env.send({ type: "PSN_AUTO_DETECT" });
    expect(found).toEqual({ found: true });
    const r = await env.send({ type: "PSN_CONNECT_DETECTED" });
    expect(r.success).toBe(true);
    expect(JSON.stringify([found, r])).not.toContain(NPSSO);
  });
});

describe("what is kept of the sign-in", () => {
  test("the NPSSO is never stored; the access token stays in memory; with 'stay connected' only the refresh token is on disk", async () => {
    const env = createEnv().loadServiceWorker();
    fakeSony(env);
    expect((await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO, stay: true })).success).toBe(true);
    expect(JSON.stringify(env.stores.local)).not.toContain(NPSSO);
    expect(JSON.stringify(env.stores.local)).not.toContain("acc-1");
    expect(env.stores.session.psn_access_token).toBe("acc-1-0");
    expect(env.stores.local.psn_refresh_token).toBe("ref-1");
    expect(env.calls.accessLevel.local).toBe("TRUSTED_CONTEXTS"); // page scripts can no longer read it
  });

  test("without that choice nothing secret is written to disk", async () => {
    const env = createEnv().loadServiceWorker();
    fakeSony(env);
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    expect(JSON.stringify(env.stores.local)).not.toMatch(/ref-1|acc-1|GOOD/);
    expect(env.stores.session.psn_refresh_token).toBe("ref-1");
    expect(await env.send({ type: "PSN_STATUS" })).toMatchObject({ connected: true, staysConnected: false });
  });

  test("where storage cannot be locked, nothing secret is written to disk and the status says so", async () => {
    const env = createEnv({ noAccessLevel: true }).loadServiceWorker();
    fakeSony(env);
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    expect(JSON.stringify(env.stores.local)).not.toMatch(/ref-1|acc-1|GOOD/);
    expect(env.stores.session.psn_refresh_token).toBe("ref-1");
    expect(await env.send({ type: "PSN_STATUS" })).toMatchObject({ connected: true, sessionOnly: true });
  });

  test("updating from 3.0.1: the stored NPSSO is deleted, the tokens move, the connection survives", async () => {
    const now = Date.UTC(2026, 9, 15, 12);
    const env = createEnv({ local: {
      psn_npsso: NPSSO, psn_access_token: "old-acc", psn_refresh_token: "old-ref", psn_token_expiry: now + 3600000,
      psn_profile: { onlineId: "Tester" }, psn_library: [{ name: "Hades", type: "game" }], psn_owned: ["Hades"]
    } }).loadServiceWorker();
    const st = await env.send({ type: "PSN_STATUS" });
    expect(st).toMatchObject({ connected: true, gameCount: 1, needsReconnect: false });
    expect(env.stores.local.psn_npsso).toBeUndefined();
    expect(env.stores.local.psn_access_token).toBeUndefined();
    expect(env.stores.local.psn_refresh_token).toBe("old-ref");
    expect(env.stores.session.psn_access_token).toBe("old-acc");
  });

  test("updating with only an NPSSO left: it is deleted and the status asks to connect again, games stay", async () => {
    const env = createEnv({ local: { psn_npsso: NPSSO, psn_access_token: "old", psn_token_expiry: 1, psn_profile: { onlineId: "Tester" }, psn_owned: ["Hades"] } }).loadServiceWorker();
    const st = await env.send({ type: "PSN_STATUS" });
    expect(st).toMatchObject({ connected: false, needsReconnect: true });
    expect(JSON.stringify(env.stores)).not.toContain(NPSSO);
    expect((await env.send({ type: "GET_MERGED_OWNED" })).list).toEqual(["Hades"]);
  });
});

describe("one sign-in at a time", () => {
  test("two connects at once make one sign-in, and the user's own cookie is back afterwards", async () => {
    const env = createEnv().loadServiceWorker();
    const sony = fakeSony(env);
    env.setCookie(SONY, "npsso", "REAL-USER-COOKIE");
    const [a, b] = await Promise.all([env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO }), env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO })]);
    expect([a.success, b.success, sony.authorize, sony.token]).toEqual([true, true, 1, 1]);
    expect(env.getCookie(SONY, "npsso").value).toBe("REAL-USER-COOKIE");
  });

  test("two requests with an expired token make one refresh", async () => {
    const env = createEnv().loadServiceWorker();
    const sony = fakeSony(env);
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    await env.chrome.storage.session.set({ psn_token_expiry: 1 });
    const [a, b] = await Promise.all([self.PSN.getAccessToken(), self.PSN.getAccessToken()]);
    expect(a).toBe(b);
    expect(sony.refresh).toBe(1);
  });

  test("a worker that was stopped in the middle puts the user's cookie back at the next start", async () => {
    const first = createEnv().loadServiceWorker();
    const hold = gate();
    const sony = fakeSony(first, { authorize: hold });
    first.setCookie(SONY, "npsso", "REAL-USER-COOKIE");
    const pending = first.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    while (!sony.authorize) await new Promise((r) => setTimeout(r, 1));
    expect(first.getCookie(SONY, "npsso").value).toBe(NPSSO);
    // the browser stops the worker here; memory-only storage and the cookie jar are what is left
    const second = createEnv({ session: first.stores.session, local: first.stores.local });
    second.setCookie(SONY, "npsso", first.getCookie(SONY, "npsso").value);
    second.loadServiceWorker();
    await second.send({ type: "PSN_STATUS" });
    expect(second.getCookie(SONY, "npsso").value).toBe("REAL-USER-COOKIE");
    expect(Object.keys(second.stores.session)).not.toContain("pse_cookie_restore");
    hold.open();
    await pending;
  });
});

describe("disconnect leaves nothing behind", () => {
  const leftovers = (env) => [...Object.keys(env.stores.local), ...Object.keys(env.stores.session)].filter((k) => /psn/i.test(k));

  test("tokens, library, and the cached trophy data all go; the manual list stays", async () => {
    const env = createEnv({ sync: { enableTrophyRarity: true }, local: { manual_owned: ["Mine"], pse_cache_psn_rarity_N1: { data: 1, ts: 1, ttl: 1 } } }).loadServiceWorker();
    fakeSony(env);
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    await env.send({ type: "FETCH_PSN_TROPHY", gameName: "Hades" });
    expect(leftovers(env).some((k) => k.startsWith("pse_cache_psn_trophy_"))).toBe(true);
    await env.send({ type: "PSN_DISCONNECT" });
    expect(leftovers(env)).toEqual([]);
    expect(env.stores.local.manual_owned).toEqual(["Mine"]);
  });

  test("a refresh that was under way cannot bring the tokens back", async () => {
    const env = createEnv().loadServiceWorker();
    const hold = gate();
    const sony = fakeSony(env, { refresh: hold });
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    await env.chrome.storage.session.set({ psn_token_expiry: 1 });
    const pending = self.PSN.getAccessToken();
    while (!sony.refresh) await new Promise((r) => setTimeout(r, 1));
    await env.send({ type: "PSN_DISCONNECT" });
    hold.open();
    expect(await pending).toBeNull();
    expect(leftovers(env)).toEqual([]);
  });

  test("a trophy lookup that was under way leaves no cache entry", async () => {
    const env = createEnv().loadServiceWorker();
    const hold = gate();
    fakeSony(env, { trophies: hold });
    await env.send({ type: "PSN_AUTHENTICATE", npsso: NPSSO });
    const pending = env.send({ type: "FETCH_PSN_TROPHY", gameName: "Hades" });
    await env.settle(2);
    await env.send({ type: "PSN_DISCONNECT" });
    hold.open();
    await pending;
    expect(leftovers(env)).toEqual([]);
  });
});

describe("start-up", () => {
  test("missing alarms are created on every start, existing ones are left alone", async () => {
    const env = createEnv({ alarms: [{ name: "pse-cache-purge", periodInMinutes: 360 }] }).loadServiceWorker();
    await env.settle();
    expect(env.calls.alarms).not.toContain("pse-cache-purge");
    expect(env.calls.alarms).toEqual(expect.arrayContaining(["pse-psn-sync", "pse-wishlist-check", "pse-wishlist-digest"]));
  });

  test("store tabs hear about a changed owned list or wishlist once, and about nothing else", async () => {
    const env = createEnv().loadServiceWorker();
    env.storeTabs = [{ id: 3 }];
    await env.settle();
    await env.chrome.storage.local.set({ pse_netlog: [1] });
    await env.settle(120);
    expect(env.calls.tabMessages).toEqual([]);
    await env.send({ type: "ADD_MANUAL_OWNED", gameName: "A" });
    await env.send({ type: "ADD_MANUAL_OWNED", gameName: "B" });
    await env.settle(120);
    expect(env.calls.tabMessages).toEqual([{ id: 3, msg: { type: "PSE_DATA_CHANGED", keys: ["manual_owned"] } }]);
  });

  test("an update from 3.x opens the what's-new page once, and a reload of the same version opens nothing", async () => {
    const env = createEnv().loadServiceWorker();
    await env.fireInstalled({ reason: "update", previousVersion: "3.0.1" });
    expect(env.calls.tabs).toEqual(["chrome-extension://test/changelog.html?v=9.9.9#whats-new"]);
    expect(env.stores.local.pse_changelog_unseen).toBe("9.9.9");

    const reload = createEnv().loadServiceWorker();
    await reload.fireInstalled({ reason: "update", previousVersion: "9.9.9" });
    expect(reload.calls.tabs).toEqual([]);
    expect(reload.stores.local.pse_changelog_unseen).toBeUndefined();
  });

  test("an update applied with no window open opens the what's-new page at the next browser start, once", async () => {
    const env = createEnv().loadServiceWorker();
    env.noWindow = true;
    await env.fireInstalled({ reason: "update", previousVersion: "3.0.1" });
    expect(env.calls.tabs).toEqual([]);
    expect(env.stores.local.pse_whatsnew_tab).toBe("9.9.9");
    env.noWindow = false;
    await env.fireStartup();
    expect(env.calls.tabs).toEqual(["chrome-extension://test/changelog.html?v=9.9.9#whats-new"]);
    expect(env.stores.local.pse_whatsnew_tab).toBeUndefined();
    await env.fireStartup();
    expect(env.calls.tabs).toHaveLength(1);
  });
});

describe("page state goes through the worker", () => {
  test("a store page reads and writes only its own small settings", async () => {
    const env = createEnv({ local: { pse_collapsed: { trophies: true }, pse_tour_pending: true, pse_changelog_unseen: "4.0.0", wishlist: [{ name: "Hades" }] } }).loadServiceWorker();
    expect(await env.sendFromStore({ type: "GET_PAGE_STATE" })).toEqual({ collapsed: { trophies: true }, tourPending: true, changelogUnseen: "4.0.0", rate: {} });
    await env.sendFromStore({ type: "SET_PAGE_STATE", collapsed: { priceInsight: true, evil: "x" }, tourPending: false, rate: { views: 3, first: 5, done: false, junk: 1 }, wishlist: [] });
    expect(env.stores.local).toMatchObject({ pse_collapsed: { priceInsight: true }, pse_rate: { views: 3, first: 5, done: false }, wishlist: [{ name: "Hades" }] });
    expect(env.stores.local.pse_collapsed.evil).toBeUndefined();
    expect(env.stores.local.pse_rate.junk).toBeUndefined();
    expect(env.stores.local.pse_tour_pending).toBeUndefined();
  });
});

describe("exchange rates", () => {
  test.each(["RUB", "AED", "SAR", "TWD", "CLP", "COP", "PEN", "ILS"])("%s comes from the v2 service", async (cur) => {
    const env = createEnv().loadServiceWorker();
    env.route((url) => {
      if (hostOf(url) !== "api.frankfurter.dev") return undefined;
      const u = new URL(url);
      // v1 answers 404 for the currencies the European Central Bank does not publish
      if (!u.pathname.startsWith("/v2/")) return jsonResponse({ message: "not found" }, 404);
      return jsonResponse([{ date: "2026-12-16", base: "USD", quote: u.searchParams.get("quotes"), rate: 3.5 }]);
    });
    expect(await env.send({ type: "GET_RATES", target: cur })).toMatchObject({ ok: true, rates: { USD: 1, [cur]: 3.5 } });
  });

  test("a broken answer is an error, never a made-up rate", async () => {
    const env = createEnv().loadServiceWorker();
    env.route((url) => (hostOf(url) === "api.frankfurter.dev" ? jsonResponse([{ base: "USD", quote: "ILS", rate: "x" }]) : undefined));
    expect((await env.send({ type: "GET_RATES", target: "ILS" })).ok).toBe(false);
    expect((await env.send({ type: "GET_RATES", target: "IL&x=1" })).ok).toBe(false);
  });
});
