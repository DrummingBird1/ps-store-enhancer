/**
 * PS Store Enhancer — the backup file. Service worker only.
 *
 * Format 2 (from 4.0): settings, wishlist, owned games, purchases, the monthly budget and the price history. Never anything about the PlayStation
 * sign-in. Files from every older version are read too. A file is data from outside: each field is checked, whatever
 * does not fit is left out and counted, and nothing the user has now is changed or removed by a merge.
 */
(function (root) {
  "use strict";

  const node = typeof require === "function" && typeof module !== "undefined";
  const H = root.PSEHelpers || (node ? require("../helpers.js") : null);
  const Match = root.PSEMatch || (node ? require("../match.js") : null);
  const Alerts = root.PSEAlerts || (node ? require("../alerts/engine.js") : null);
  const Migrations = root.PSEMigrations || (node ? require("./migrations.js") : null);
  const Plans = root.PSEPlans || (node ? require("./plans.js") : null);

  const FORMAT = 2;
  const APPS = ["PS Store Enhancer", "PS Store Insight", "GameDeals+ for PS Store"]; // the project was renamed twice
  const MAX_LIST = 5000;
  const MAX_POINTS = 500000;
  const PRODUCT = "[A-Z]{2}\\d{4}-[A-Z]{4}\\d{5}_\\d{2}-[A-Z0-9]{16}";
  const SERIES = new RegExp(`^(?:[A-Z]{2}\\|(?:${PRODUCT}|concept-\\d{1,12})|pc\\|.{1,200}|old\\|ps_[A-Z]{3}_.{1,200})$`, "s");
  const GAME_ID = /^(?:c:\d{1,12}|n:.{1,200})$/s;

  const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const list = (v) => (Array.isArray(v) ? v : []);
  const positive = (v) => (v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

  /** Settings with a known name and a sane value. */
  function cleanSettings(raw, defaults) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    const choices = { theme: ["auto", "light", "dark", "contrast"], digestMode: ["instant", "weekly"] };
    for (const [key, dflt] of Object.entries(defaults)) {
      const v = raw[key];
      if (typeof dflt === "boolean") {
        if (typeof v === "boolean") out[key] = v;
      } else if (choices[key]) {
        if (choices[key].includes(v)) out[key] = v;
      } else if (key === "displayCurrency") {
        if (/^([A-Z]{3})?$/.test(v)) out[key] = v;
      } else if (key === "pspricesRegion") {
        if (/^([A-Z]{2})?$/.test(v)) out[key] = v;
      } else if (Array.isArray(dflt) && Array.isArray(v)) {
        out[key] = [...new Set(v.filter((k) => defaults.cardOrder.includes(k)))];
      }
    }
    if (typeof raw.userLanguage === "string" && /^(auto|[a-z]{2}(_[A-Z]{2})?)$/.test(raw.userLanguage)) out.userLanguage = raw.userLanguage;
    return out;
  }

  function cleanPoint(p, today) {
    if (!p || typeof p !== "object" || !SERIES.test(String(p.series)) || !GAME_ID.test(String(p.gameId))) return null;
    if (!Number.isInteger(p.day) || p.day < 15000 || p.day > today + 1) return null;
    if (!/^[A-Z]{3}$/.test(String(p.currency)) || !H.isPlausiblePrice(Number(p.price), p.currency)) return null;
    return {
      series: p.series, day: p.day, gameId: p.gameId, price: Number(p.price), currency: p.currency,
      orig: positive(p.orig), pct: positive(p.pct), ends: positive(p.ends), plus: positive(p.plus),
      source: text(p.source, 20) || "backup",
      ...(p.uncertain === true ? { uncertain: true } : {})
    };
  }

  function cleanGame(g) {
    if (!g || typeof g !== "object" || !GAME_ID.test(String(g.id))) return null;
    const names = {};
    for (const [locale, name] of Object.entries(g.names && typeof g.names === "object" ? g.names : {}).slice(0, 80)) {
      if (/^[a-z]{2}(-[a-z]{4})?-[a-z]{2}$/.test(locale) && text(name, 200)) names[locale] = text(name, 200);
    }
    return {
      id: g.id,
      conceptId: /^\d{1,12}$/.test(String(g.conceptId || "")) ? String(g.conceptId) : null,
      names,
      englishName: text(g.englishName, 200) || null,
      titleKey: text(g.titleKey, 200),
      productIds: list(g.productIds).filter((id) => new RegExp(`^${PRODUCT}$`).test(String(id))).slice(0, 60),
      seen: Number.isInteger(g.seen) && g.seen > 0 ? g.seen : 0
    };
  }

  function cleanWish(w, helpers) {
    const name = text(w && w.name, 200);
    if (!name) return null;
    const added = positive(w.addedAt);
    const item = {
      name,
      ...helpers.idsOf(helpers.cleanRef(w)),
      storeUrl: helpers.cleanStoreUrl(w.storeUrl),
      addedAt: added && added <= helpers.now ? added : helpers.now,
      targets: Alerts.targetsOf(w),
      note: text(w.note, 200),
      psPrice: helpers.validPsPrice(w.psPrice),
      lastCheckedPrice: positive(w.lastCheckedPrice),
      lastSavings: positive(w.lastSavings),
      lastCheapestStore: text(w.lastCheapestStore, 60) || null,
      lastCheckedAt: positive(w.lastCheckedAt),
      armed: {}
    };
    const priority = Plans.cleanPriority(w.priority);
    const groups = Plans.cleanGroups(w.groups);
    const release = Plans.cleanRelease(w.release, helpers.now);
    if (priority) item.priority = priority;
    if (groups.length) item.groups = groups;
    if (release) item.release = release;
    // What was told already stays told: release day, and the lowest pre-order price announced
    if (release && w.releaseTold === release.day) item.releaseTold = release.day;
    const pre = w.armed && w.armed.preorder;
    if (pre && /^[A-Z]{3}$/.test(String(pre.currency)) && pre.amount > 0 && Number.isFinite(pre.amount)) item.armed.preorder = { amount: pre.amount, currency: pre.currency };
    const seenAt = positive(w.psPrice && w.psPrice.seenAt);
    if (item.psPrice) item.psPrice.seenAt = seenAt && seenAt <= helpers.now ? seenAt : item.addedAt; // not "seen just now"
    return item;
  }

  function build({ version, settings, wishlist, owned, purchases = [], budget = null, games, points, now = Date.now() }) {
    return {
      app: APPS[0], format: FORMAT, version, exportedAt: new Date(now).toISOString(),
      settings, wishlist, manual_owned: owned, purchases, budget, history: { games, points }
    };
  }

  /**
   * A parsed file → clean data, or null when it is not one of our files.
   * @param {any} raw
   * @param {{defaults: object, cleanRef: Function, idsOf: Function, cleanStoreUrl: Function, validPsPrice: Function, now?: number}} env
   */
  function read(raw, env) {
    const now = env.now || Date.now();
    const helpers = { ...env, now };
    if (!raw || typeof raw !== "object" || !APPS.includes(raw.app)) return null;
    if (raw.format != null && !(Number(raw.format) <= FORMAT)) return null; // made by a later version
    const today = H.dayNumber(now);
    let skipped = 0;
    const pick = (items, clean, max) => {
      const out = [];
      for (const it of list(items).slice(0, max)) {
        const c = clean(it);
        if (c) out.push(c);
        else skipped++;
      }
      return out;
    };
    const wishlist = pick(raw.wishlist, (w) => cleanWish(w, helpers), MAX_LIST);
    const owned = pick(raw.manual_owned, (n) => text(n, 200) || null, MAX_LIST);
    const purchases = raw.purchases == null ? [] : pick(raw.purchases, (p) => Plans.cleanPurchase(p, now), Plans.MAX_PURCHASES);
    const budget = raw.budget == null ? null : Plans.cleanBudget(raw.budget);
    if (raw.budget != null && !budget) skipped++;
    let games = [];
    let points = [];
    if (raw.history && typeof raw.history === "object") {
      games = pick(raw.history.games, cleanGame, MAX_LIST);
      points = pick(raw.history.points, (p) => cleanPoint(p, today), MAX_POINTS);
    } else if (raw.pse_snapshots && typeof raw.pse_snapshots === "object") {
      // Before 4.0: checked by the code that has always checked them
      const snapshots = H.mergeSnapshots({}, raw.pse_snapshots, { maxGames: MAX_LIST, now });
      points = Object.entries(snapshots).flatMap(([key, e]) => Migrations.rowsOfEntry(key, e));
    }
    const known = new Set(games.map((g) => g.id));
    for (const p of points) {
      if (known.has(p.gameId)) continue;
      known.add(p.gameId);
      const id = p.gameId;
      games.push({ id, conceptId: id.startsWith("c:") ? id.slice(2) : null, names: {}, englishName: null, productIds: [], titleKey: id.startsWith("n:") ? id.slice(2) : "", seen: p.day });
    }
    return { settings: cleanSettings(raw.settings, env.defaults), wishlist, owned, purchases, budget, games, points, skipped };
  }

  /** One entry per country and product; by name when one of the two has no product id. */
  const sameWish = (a, b) =>
    (!a.region || !b.region || a.region === b.region) &&
    (a.productId && b.productId ? a.productId === b.productId : Match.sameGame(a.name, b.name));

  /** What a merge would add to what is here now. */
  function plan(data, current) {
    const wishlist = [...current.wishlist];
    const newWishes = data.wishlist.filter((w) => {
      if (wishlist.some((g) => sameWish(g, w))) return false;
      wishlist.push(w);
      return true;
    });
    const owned = [...current.owned];
    const newOwned = data.owned.filter((n) => {
      if (owned.some((g) => Match.sameGame(g, n))) return false;
      owned.push(n);
      return true;
    });
    owned.sort((a, b) => a.localeCompare(b));
    // A purchase already here is skipped: the same id (a file read twice), or the same game, country, day, price and
    // currency (the same purchase recorded on another computer). Two purchases inside one file are both kept.
    const purchaseKey = (p) => `${Match.titleKey(p.name)}|${p.region || ""}|${p.day}|${p.price}|${p.currency}`;
    const purchases = [...(current.purchases || [])];
    const haveIds = new Set(purchases.map((p) => p.id));
    const haveKeys = new Set(purchases.map(purchaseKey));
    const newPurchases = (data.purchases || []).filter((p) => {
      if (haveIds.has(p.id) || haveKeys.has(purchaseKey(p))) return false;
      haveIds.add(p.id);
      purchases.push(p);
      return true;
    });
    const newPoints = data.points.filter((p) => !current.pointKeys.has(`${p.series}\n${p.day}`));
    const usedGames = new Set(newPoints.map((p) => p.gameId));
    return {
      wishlist, owned, purchases: purchases.slice(-Plans.MAX_PURCHASES),
      // The budget here now stays; the file's is used only when there is none
      budget: current.budget || data.budget || null,
      games: data.games.filter((g) => usedGames.has(g.id)),
      points: newPoints,
      counts: { wishlist: newWishes.length, owned: newOwned.length, purchases: newPurchases.length, prices: newPoints.length, settings: Object.keys(data.settings).length, skipped: data.skipped }
    };
  }

  const api = { FORMAT, build, read, plan };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEBackup = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
