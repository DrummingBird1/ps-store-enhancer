/**
 * PS Store Enhancer — games and price history (IndexedDB "pse"). Service worker only.
 *
 *  games   { id, conceptId, names: {locale: name}, englishName, titleKey, productIds: [], seen }
 *          id is "c:<conceptId>", or "n:<titleKey>" for a game whose store id is not known yet
 *  points  one row per series and day: { series, day, gameId, price, orig, pct, ends, plus, currency, source, uncertain }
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
        if (!db.objectStoreNames.contains("points")) {
          const points = db.createObjectStore("points", { keyPath: ["series", "day"] });
          points.createIndex("series", "series");
          points.createIndex("gameId", "gameId");
        }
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

  /** @param {Array<{series:string, day:number, gameId:string, price:number, currency:string}>} rows */
  function record(rows) {
    if (!rows.length) return Promise.resolve(0);
    return transaction(["points"], "readwrite", async ({ points }) => {
      for (const row of rows) points.put(mergeDay(await wait(points.get([row.series, row.day])), row));
      return rows.length;
    });
  }

  /**
   * Many games and rows at once (the move to 4.0, a restored backup). What is already here stays as it is, so running
   * it twice changes nothing. Answers how many of the given rows are in the database afterwards.
   */
  function load({ games = [], points = [] }) {
    return transaction(["games", "points"], "readwrite", async (s) => {
      const haveGames = new Set(await wait(s.games.getAllKeys()));
      for (const g of games) if (!haveGames.has(g.id)) s.games.put(g);
      const have = new Set((await wait(s.points.getAllKeys())).map((k) => k.join("\n")));
      for (const row of points) if (!have.has(`${row.series}\n${row.day}`)) s.points.put(row);
      const after = new Set((await wait(s.points.getAllKeys())).map((k) => k.join("\n")));
      return points.filter((row) => after.has(`${row.series}\n${row.day}`)).length;
    });
  }

  async function rowsOf(series) {
    const rows = await transaction(["points"], "readonly", ({ points }) => wait(points.index("series").getAll(series)));
    return rows.sort((a, b) => a.day - b.day);
  }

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
    return transaction(["points"], "readwrite", async ({ points }) => {
      const rows = await wait(points.index("series").getAll(from));
      for (const row of rows) {
        if (!(await wait(points.get([to, row.day])))) points.put({ ...row, series: to, gameId });
        points.delete([from, row.day]);
      }
      return rows.length;
    });
  }

  /** Above `max` games, drop the ones not seen for longest, with their points. `keep` (a Set of ids) always stays. */
  async function prune(keep, max = MAX_GAMES) {
    const games = await allGames();
    const over = games.length - max;
    if (over <= 0) return 0;
    const drop = games.filter((g) => !keep.has(g.id)).sort((a, b) => (a.seen || 0) - (b.seen || 0)).slice(0, over);
    await transaction(["games", "points"], "readwrite", async (s) => {
      for (const g of drop) {
        for (const key of await wait(s.points.index("gameId").getAllKeys(g.id))) s.points.delete(key);
        s.games.delete(g.id);
      }
    });
    return drop.length;
  }

  /* ───────────── events, backup, erase ───────────── */

  const addEvent = (e) => transaction(["events"], "readwrite", ({ events }) => wait(events.add(e)));
  const eventsOf = (gameId) => transaction(["events"], "readonly", ({ events }) => wait(events.index("gameId").getAll(gameId)));

  const exportAll = () =>
    transaction(["games", "points"], "readonly", async ({ games, points }) => {
      const g = wait(games.getAll());
      const p = wait(points.getAll());
      return { games: await g, points: await p };
    });

  const counts = () =>
    transaction(["games", "points"], "readonly", async ({ games, points }) => {
      const g = wait(games.count());
      const p = wait(points.count());
      return { games: await g, points: await p };
    });

  const clear = () =>
    transaction(["games", "points", "events"], "readwrite", (s) => {
      s.games.clear();
      s.points.clear();
      s.events.clear();
    });

  const api = { MAX_GAMES, open, record, load, rowsOf, toPoint, saveGame, getGame, allGames, adoptSeries, prune, addEvent, eventsOf, exportAll, counts, clear };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEDb = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
