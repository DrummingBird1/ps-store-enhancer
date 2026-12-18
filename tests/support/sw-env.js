/**
 * Test environment for the service-worker code: a small in-memory `chrome.*`, a routable `fetch`
 * stub and a loader that evaluates the real extension files in service-worker order.
 */
const fs = require("fs");
const path = require("path");
const { createIndexedDB } = require("./fake-idb.js");

const EXT = path.join(__dirname, "..", "..", "extension");
const FIX = path.join(__dirname, "..", "fixtures");

/*
 * Every test loads a fresh worker, but the worker's code finds `chrome` through the global object, which
 * points at the newest test's chrome. A timer an earlier worker left running (the 300 ms "tell the store
 * tabs" delay, say, after a slow start-up) would act on a later test's chrome and break that test. A real
 * browser runs one worker, so a new test cancels the timers that are still waiting from the tests before it.
 */
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
const workerTimers = new Set();
// Installed once, before any test's own timer mocks (jest.spyOn or fake timers wrap or replace it, and give it back)
global.setTimeout = (fn, ms, ...args) => {
  const id = realSetTimeout(() => {
    workerTimers.delete(id);
    if (typeof fn === "function") fn(...args);
  }, ms);
  workerTimers.add(id);
  return id;
};
global.clearTimeout = (id) => {
  workerTimers.delete(id);
  realClearTimeout(id);
};
function cancelEarlierWorkerTimers() {
  for (const id of workerTimers) realClearTimeout(id);
  workerTimers.clear();
}

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
/** Host name of a URL ("" when it is not one): tests compare hosts exactly instead of searching the URL text. */
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

function jsonResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    type: "basic",
    url: "",
    headers: { get: (k) => headers[String(k).toLowerCase()] ?? null },
    json: async () => clone(data),
    clone() { return this; },
    text: async () => (typeof data === "string" ? data : JSON.stringify(data))
  };
}

/** Real CheapShark responses captured from the live API (see tests/fixtures). */
function cheapSharkRoute(url) {
  const u = new URL(url);
  if (u.hostname !== "www.cheapshark.com") return undefined;
  const p = u.pathname.replace("/api/1.0/", "");
  const q = u.searchParams;
  if (p === "stores") return jsonResponse(fixture("cs-stores.json"));
  if (p === "games" && q.get("title")) {
    const t = q.get("title").toLowerCase();
    if (t.startsWith("elden ring")) return jsonResponse(fixture("cs-games-elden-ring.json"));
    if (t.startsWith("cyberpunk")) return jsonResponse(fixture("cs-games-cyberpunk.json"));
    if (t.startsWith("astro bot")) return jsonResponse(fixture("cs-games-astro-bot.json"));
    if (t.startsWith("hades")) return jsonResponse(fixture("cs-games-hades.json"));
    return jsonResponse([]);
  }
  if (p === "games" && q.get("id") === "236717") return jsonResponse(fixture("cs-game-236717.json"));
  if (p === "deals" && q.get("steamAppID") === "1245620") return jsonResponse(fixture("cs-deals-steam-1245620.json"));
  return jsonResponse({ error: "no fixture" }, 404);
}

/**
 * @param {object} [opts]
 * @param {object} [opts.local] / [opts.sync] / [opts.session]  what storage holds before the worker starts
 * @param {boolean} [opts.noAccessLevel]  a browser without storage.setAccessLevel (Firefox)
 * @param {object[]} [opts.alarms]  alarms that already exist
 */
function createEnv(opts = {}) {
  cancelEarlierWorkerTimers();
  jest.resetModules();
  const stores = { local: { ...(opts.local || {}) }, sync: { ...(opts.sync || {}) }, session: { ...(opts.session || {}) } };
  const changeListeners = [];
  const notifyChange = (name, before, after) => {
    const changes = {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) changes[k] = { oldValue: before[k], newValue: after[k] };
    }
    if (Object.keys(changes).length) changeListeners.forEach((l) => l(changes, name));
  };

  const area = (name) => ({
    ...(opts.noAccessLevel ? {} : { setAccessLevel: async ({ accessLevel }) => { calls.accessLevel[name] = accessLevel; } }),
    async get(keys) {
      const all = stores[name];
      if (keys == null) return clone(all);
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (k in all) out[k] = clone(all[k]);
        else if (keys && typeof keys === "object" && !Array.isArray(keys)) out[k] = keys[k];
      }
      return out;
    },
    async set(items) {
      const before = { ...stores[name] };
      for (const [k, v] of Object.entries(items)) stores[name][k] = clone(v);
      notifyChange(name, before, stores[name]);
    },
    async remove(keys) {
      const before = { ...stores[name] };
      for (const k of [].concat(keys)) delete stores[name][k];
      notifyChange(name, before, stores[name]);
    },
    async clear() {
      const before = { ...stores[name] };
      for (const k of Object.keys(stores[name])) delete stores[name][k];
      notifyChange(name, before, stores[name]);
    }
  });

  const ev = { message: null, installed: null, alarm: null, ctx: null, notif: null };
  const calls = { notifications: [], badge: [], alarms: [], tabs: [], tabMessages: [], cookiesSet: [], cookiesRemoved: [], accessLevel: {} };
  const alarms = new Map((opts.alarms || []).map((a) => [a.name, a]));
  const cookies = new Map();
  const webRequestListeners = [];

  const chrome = {
    storage: { local: area("local"), sync: area("sync"), session: area("session"), onChanged: { addListener: (fn) => changeListeners.push(fn) } },
    runtime: {
      id: "testextensionid",
      getURL: (p) => `chrome-extension://test/${p}`,
      getManifest: () => ({ version: "9.9.9" }),
      onMessage: { addListener: (fn) => (ev.message = fn) },
      onInstalled: { addListener: (fn) => (ev.installed = fn) },
      onStartup: { addListener: (fn) => (ev.startup = fn) }
    },
    alarms: {
      create: (n, o) => { calls.alarms.push(n); alarms.set(n, { name: n, ...o }); },
      get: async (n) => alarms.get(n),
      clear: async (n) => alarms.delete(n),
      onAlarm: { addListener: (fn) => (ev.alarm = fn) }
    },
    contextMenus: { removeAll: (cb) => cb && cb(), create: () => {}, onClicked: { addListener: (fn) => (ev.menu = fn) } },
    notifications: {
      create: async (id, o) => { calls.notifications.push({ id, ...o }); return id; },
      clear: () => {},
      onClicked: { addListener: (fn) => (ev.notif = fn) }
    },
    action: { setBadgeText: ({ text }) => calls.badge.push(text), setBadgeBackgroundColor: () => {} },
    tabs: {
      create: async (o) => { if (env.noWindow) throw new Error("No current window"); calls.tabs.push(o.url); },
      query: async () => env.storeTabs,
      sendMessage: async (id, msg) => { calls.tabMessages.push({ id, msg }); }
    },
    i18n: { getMessage: (k, subs) => `${k}:${[].concat(subs || []).join("|")}` },
    cookies: {
      get: async ({ url, name }) => cookies.get(`${url}|${name}`) || null,
      set: async (d) => {
        calls.cookiesSet.push({ ...d, value: "[value]" });
        cookies.set(`${d.url}|${d.name}`, { name: d.name, value: d.value, path: d.path, secure: d.secure, httpOnly: d.httpOnly, hostOnly: !d.domain, domain: d.domain, sameSite: d.sameSite });
        return d;
      },
      remove: async ({ url, name }) => { calls.cookiesRemoved.push(name); cookies.delete(`${url}|${name}`); }
    }
  };

  let now = Date.UTC(2026, 9, 15, 12, 0, 0);
  jest.spyOn(Date, "now").mockImplementation(() => now);

  const env = {
    chrome, stores, calls, cookies, webRequestListeners,
    setNow: (t) => { now = t; },
    advanceDays: (d) => { now += d * 86400000; },
    idb: createIndexedDB(),
    /** Every recorded price: { series: [[day, price], …] }. */
    async history() {
      const out = {};
      for (const row of (await self.PSEDb.exportAll()).points.sort((a, b) => a.day - b.day)) (out[row.series] = out[row.series] || []).push([row.day, row.price]);
      return out;
    },
    fetchLog: [],
    routes: [],
    /** Register a fetch route: fn(url, init) → response | undefined (first match wins). */
    route(fn) { env.routes.unshift(fn); },
    enableWebRequest() {
      const event = (name) => ({
        addListener: (fn, filter) => { fn.__event = name; fn.__filter = filter; webRequestListeners.push(fn); },
        removeListener: (fn) => { const i = webRequestListeners.indexOf(fn); if (i >= 0) webRequestListeners.splice(i, 1); }
      });
      chrome.webRequest = { onBeforeRedirect: event("onBeforeRedirect"), onHeadersReceived: event("onHeadersReceived") };
    },
    /** declarativeNetRequest session rules, as the extension installs them. */
    enableDnr() {
      env.dnrRules = [];
      env.dnrCalls = 0;
      chrome.declarativeNetRequest = {
        updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
          env.dnrCalls++;
          env.dnrRules = env.dnrRules.filter((r) => !removeRuleIds.includes(r.id)).concat(addRules);
        }
      };
    },
    /** True when an installed session rule strips the Origin header from this URL for non-tab requests. */
    originRemovedFor(url) {
      const bare = String(url).replace(/^https:\/\//, "");
      return (env.dnrRules || []).some(
        (r) =>
          r.action.type === "modifyHeaders" &&
          r.action.requestHeaders.some((h) => h.header === "origin" && h.operation === "remove") &&
          bare.startsWith(r.condition.urlFilter.replace(/^\|\|/, "")) &&
          (r.condition.tabIds || []).includes(-1)
      );
    },
    /** Deliver a webRequest event to the listeners registered for it. */
    fireWebRequest(name, details) {
      webRequestListeners.filter((l) => l.__event === name).forEach((l) => l(details));
    },
    setCookie(url, name, value) { cookies.set(`${url}|${name}`, { name, value, path: "/", secure: true, httpOnly: true, hostOnly: true }); },
    getCookie(url, name) { return cookies.get(`${url}|${name}`) || null; },
    /** Open store tabs, as chrome.tabs.query reports them. */
    storeTabs: [],
    /** A message from one of the extension's own pages (popup, Settings). */
    send(msg, sender) {
      return new Promise((resolve) => {
        const ret = ev.message(msg, sender || { id: "testextensionid", url: chrome.runtime.getURL("options.html") }, resolve);
        if (ret !== true) resolve(undefined);
      });
    },
    /** The same message from the content script on a store page. */
    sendFromStore(msg, url = "https://store.playstation.com/en-us/concept/1") {
      return env.send(msg, { id: "testextensionid", tab: { id: 7 }, frameId: 0, url });
    },
    /** Let everything the worker started on its own (start-up, storage events) finish. */
    async settle(ms = 0) { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, ms)); },
    fireAlarm(name) { return ev.alarm({ name }); },
    fireInstalled(details) { return ev.installed(details); },
    fireStartup() { return ev.startup && ev.startup(); },
    fireNotifClick(id) { return ev.notif(id); },
    menuClick: (info) => ev.menu(info),
    /** Evaluate the real extension files in service-worker order. */
    loadServiceWorker() {
      global.self = global;
      global.chrome = chrome;
      global.importScripts = () => {};
      global.indexedDB = env.idb;
      global.fetch = jest.fn(async (url, init) => {
        env.fetchLog.push(String(url));
        for (const r of env.routes) {
          const res = await r(String(url), init);
          if (res !== undefined) return res;
        }
        const cs = cheapSharkRoute(String(url));
        if (cs) return cs;
        return jsonResponse({ error: `unrouted ${url}` }, 599);
      });
      for (const f of ["match.js", "helpers.js", "data/product-types.js", "store-adapter.js", "cache.js", "diag.js", "net.js", "cheapshark.js", "psn.js", "store/page-data.js", "data/db.js", "data/migrations.js", "data/history.js", "alerts/engine.js", "data/verdict.js", "data/library.js", "data/plans.js", "data/backup.js", "background.js"]) {
        require(path.join(EXT, f));
      }
      return env;
    }
  };
  return env;
}

module.exports = { createEnv, fixture, jsonResponse, hostOf, EXT };
