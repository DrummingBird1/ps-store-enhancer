/**
 * PS Store Enhancer — games and price history (IndexedDB "pse"). Service worker only.
 *
 *  games   { id, conceptId, names: {locale: name}, englishName, titleKey, productIds: [], seen }
 *          id is "c:<conceptId>", or "n:<titleKey>" for a game whose store id is not known yet
 *  series  { series, gameId, rows: [{ day, price, orig, pct, ends, plus, currency, source, uncertain }] }, one per price
 *          series. A record per day was ten times slower to fill and to read. Outside this file a row also carries its
 *          `series` and `gameId`.
 *  events  { gameId, type, at, … }  alerts that were sent
 *
 * A series is one thing that has a price: "IL|EP0700-…" (an edition in a country), "pc|<titleKey>" (the cheapest PC
 * price, USD), or "old|ps_ILS_<titleKey>" (recorded up to 3.0.1, when only the name and currency were known).
 *
 * Nothing is evicted by age. `prune` drops games above a limit, never one the caller says to keep.
 */
(function (root) {
  "use strict";

  const NAME = "pse";
  const VERSION = 1;
  const MAX_GAMES = 2000;

  const wait = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  let opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = root.indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("games")) db.createObjectStore("games", { keyPath: "id" });
        if (!db.objectStoreNames.contains("series")) db.createObjectStore("series", { keyPath: "series" }).createIndex("gameId", "gameId");
        if (!db.objectStoreNames.contains("events")) {
          db.createObjectStore("events", { keyPath: "seq", autoIncrement: true }).createIndex("gameId", "gameId");
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("database blocked"));
    });
    opening.catch(() => { opening = null; }); // the next call tries again
    return opening;
  }

  /** Run `work(stores)` in one transaction; resolves with its result once everything is on disk. */
  async function transaction(names, mode, work) {
    const db = await open();
    const tx = db.transaction(names, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("transaction aborted"));
    });
    done.catch(() => {}); // reported below, through `work` or the await
    let result;
    try {
      result = await work(Object.fromEntries(names.map((n) => [n, tx.objectStore(n)])));
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      throw e;
    }
    await done;
    return result;
  }

  /* ───────────── points ───────────── */

  const FIELDS = ["orig", "pct", "ends", "plus"];

  /** A later, poorer reading of the same price on the same day keeps the details an earlier one had. */
  function mergeDay(old, next) {
    if (!old || old.price !== next.price) return next;
    const out = { ...next };
    for (const f of FIELDS) if (out[f] == null && old[f] != null) out[f] = old[f];
    return out;
  }

  /** The shape the history helpers use: [day, price, orig, pct, ends, plus], without empty fields at the end. */
  function toPoint(r) {
    const pt = [r.day, r.price, r.orig ?? null, r.pct ?? null, r.ends ?? null, r.plus ?? null];
    while (pt.length > 2 && pt[pt.length - 1] === null) pt.pop();
    return pt;
  }

  const rowsIn = (doc) => (doc ? doc.rows.map((row) => ({ ...row, series: doc.series, gameId: doc.gameId })) : []);

  /** The document of one series with `rows` put into it; `merge(old, next)` decides a day both have. */
  function withRows(doc, series, gameId, rows, merge) {
    const byDay = new Map((doc ? doc.rows : []).map((row) => [row.day, row]));
    for (const { series: _s, gameId: _g, ...row } of rows) byDay.set(row.day, merge(byDay.get(row.day), row));
    return { series, gameId, rows: [...byDay.values()].sort((a, b) => a.day - b.day) };
  }

  function bySeries(rows) {
    const out = new Map();
    for (const row of rows) {
      if (!out.has(row.series)) out.set(row.series, []);
      out.get(row.series).push(row);
    }
    return out;
  }

  /** @param {Array<{series:string, day:number, gameId:string, price:number, currency:string}>} rows */
  function record(rows) {
    if (!rows.length) return Promise.resolve(0);
    return transaction(["series"], "readwrite", async (s) => {
      for (const [series, own] of bySeries(rows)) s.series.put(withRows(await wait(s.series.get(series)), series, own[0].gameId, own, mergeDay));
      return rows.length;
    });
  }

  /**
   * Many games and rows at once (the move to 4.0, a restored backup). What is already here stays as it is, so running
   * it twice changes nothing. Answers how many of the given rows are in the database afterwards.
   */
  function load({ games = [], points = [] }) {
    return transaction(["games", "series"], "readwrite", async (s) => {
      const haveGames = new Set(await wait(s.games.getAllKeys()));
      for (const g of games) if (!haveGames.has(g.id)) s.games.put(g);
      let there = 0;
      for (const [series, own] of bySeries(points)) {
        const doc = await wait(s.series.get(series));
        s.series.put(withRows(doc, series, doc ? doc.gameId : own[0].gameId, own, (old, next) => old || next));
        const days = new Set((await wait(s.series.get(series))).rows.map((row) => row.day));
        there += own.filter((row) => days.has(row.day)).length;
      }
      return there;
    });
  }

  const rowsOf = async (series) => rowsIn(await transaction(["series"], "readonly", (s) => wait(s.series.get(series))));

  /* ───────────── games ───────────── */

  /** Create or complete a game. Known names and product ids are added to, never replaced by nothing. */
  function saveGame(g) {
    return transaction(["games"], "readwrite", async ({ games }) => {
      const old = (await wait(games.get(g.id))) || { id: g.id, conceptId: null, names: {}, englishName: null, titleKey: null, productIds: [] };
      const next = {
        ...old,
        conceptId: g.conceptId || old.conceptId,
        englishName: g.englishName || old.englishName,
        titleKey: g.titleKey || old.titleKey,
        names: { ...old.names, ...(g.names || {}) },
        productIds: [...new Set([...old.productIds, ...(g.productIds || [])])].slice(-60),
        seen: Math.max(old.seen || 0, g.seen || 0)
      };
      games.put(next);
      return next;
    });
  }

  const getGame = (id) => transaction(["games"], "readonly", ({ games }) => wait(games.get(id)));
  const allGames = () => transaction(["games"], "readonly", ({ games }) => wait(games.getAll()));

  /**
   * Points recorded by name before 4.0 become part of the edition's own series, once its ids are known. Days the new
   * series already has are kept as they are. Returns how many days moved.
   */
  function adoptSeries(from, to, gameId) {
    return transaction(["series"], "readwrite", async (s) => {
      const old = await wait(s.series.get(from));
      if (!old) return 0;
      s.series.put(withRows(await wait(s.series.get(to)), to, gameId, old.rows, (have, next) => have || next));
      s.series.delete(from);
      return old.rows.length;
    });
  }

  /** Above `max` games, drop the ones not seen for longest, with their points. `keep` (a Set of ids) always stays. */
  async function prune(keep, max = MAX_GAMES) {
    const games = await allGames();
    const over = games.length - max;
    if (over <= 0) return 0;
    const drop = games.filter((g) => !keep.has(g.id)).sort((a, b) => (a.seen || 0) - (b.seen || 0)).slice(0, over);
    await transaction(["games", "series"], "readwrite", async (s) => {
      for (const g of drop) {
        for (const key of await wait(s.series.index("gameId").getAllKeys(g.id))) s.series.delete(key);
        s.games.delete(g.id);
      }
    });
    return drop.length;
  }

  /* ───────────── events, backup, erase ───────────── */

  const addEvent = (e) => transaction(["events"], "readwrite", ({ events }) => wait(events.add(e)));
  const eventsOf = (gameId) => transaction(["events"], "readonly", ({ events }) => wait(events.index("gameId").getAll(gameId)));

  const exportAll = () =>
    transaction(["games", "series"], "readonly", async (s) => {
      const games = wait(s.games.getAll());
      const docs = wait(s.series.getAll());
      return { games: await games, points: (await docs).flatMap(rowsIn) };
    });

  const counts = async () => {
    const { games, points } = await exportAll();
    return { games: games.length, points: points.length };
  };

  const clear = () =>
    transaction(["games", "series", "events"], "readwrite", (s) => {
      s.games.clear();
      s.series.clear();
      s.events.clear();
    });

  const api = { MAX_GAMES, open, record, load, rowsOf, toPoint, saveGame, getGame, allGames, adoptSeries, prune, addEvent, eventsOf, exportAll, counts, clear };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEDb = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
