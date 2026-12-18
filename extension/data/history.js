/**
 * PS Store Enhancer — which game and which price series a reading belongs to. Service worker only; storage is db.js.
 *
 * A page that carries the store's ids gives a series per country and edition. A page without them (an old layout, a
 * damaged data block) falls back to name + currency, as before 4.0; those points join the edition's series the first
 * time a page shows its ids together with the same name and currency.
 */
(function (root) {
  "use strict";

  const node = typeof require === "function" && typeof module !== "undefined";
  const db = root.PSEDb || (node ? require("./db.js") : null);
  const H = root.PSEHelpers || (node ? require("../helpers.js") : null);
  const Match = root.PSEMatch || (node ? require("../match.js") : null);

  const PRODUCT_ID = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/;
  const str = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  /** What a page says about its game, every field checked; null when it names neither a concept nor a product. */
  function cleanRef(ref) {
    if (!ref || typeof ref !== "object") return null;
    const conceptId = /^\d{1,12}$/.test(String(ref.conceptId || "")) ? String(ref.conceptId) : null;
    const productId = PRODUCT_ID.test(String(ref.productId || "")) ? String(ref.productId) : null;
    const region = /^[A-Z]{2}$/.test(String(ref.region || "")) ? String(ref.region) : null;
    if (!region || (!conceptId && !productId)) return null;
    return {
      conceptId,
      productId,
      region,
      locale: /^[a-z]{2}(-[a-z]{4})?-[a-z]{2}$/i.test(String(ref.locale || "")) ? String(ref.locale).toLowerCase() : null,
      englishName: str(ref.englishName, 200),
      productIds: (Array.isArray(ref.productIds) ? ref.productIds : []).filter((id) => PRODUCT_ID.test(String(id))).slice(0, 60)
    };
  }

  const nameSeries = (name, currency) => `old|ps_${currency}_${Match.titleKey(name)}`;
  const idSeries = (ref) => `${ref.region}|${ref.productId || `concept-${ref.conceptId}`}`;

  async function gameIdOf(ref, name) {
    if (ref && ref.conceptId) return `c:${ref.conceptId}`;
    if (ref && ref.productId) {
      const known = (await db.allGames()).find((g) => g.productIds.includes(ref.productId));
      if (known) return known.id;
    }
    return `n:${Match.titleKey(name)}`;
  }

  /** @param {{name:string, ref:object|null, amount:number, currency:string, extras?:object, source?:string, now?:number}} r */
  async function recordPs({ name, ref, amount, currency, extras = {}, source = "page", now = Date.now() }) {
    const day = H.dayNumber(now);
    const gameId = await gameIdOf(ref, name);
    const series = ref ? idSeries(ref) : nameSeries(name, currency);
    await db.saveGame({
      id: gameId,
      conceptId: ref && ref.conceptId,
      names: ref && ref.locale ? { [ref.locale]: name } : {},
      englishName: ref && ref.englishName,
      titleKey: Match.titleKey(name),
      productIds: ref ? [...ref.productIds, ...(ref.productId ? [ref.productId] : [])] : [],
      seen: day
    });
    if (ref) {
      await db.adoptSeries(nameSeries(name, currency), series, gameId);
      // The same page read once without its product id (only the concept id is in the address)
      if (ref.productId && ref.conceptId && ref.fromConcept) await db.adoptSeries(`${ref.region}|concept-${ref.conceptId}`, series, gameId);
    }
    await db.record([{ series, day, gameId, price: amount, currency, source, orig: extras.orig ?? null, pct: extras.pct ?? null, ends: extras.ends ?? null, plus: extras.plus ?? null }]);
    return { gameId, series };
  }

  /** Days whose currency was ambiguous when they were recorded never reach the user as a price. */
  const usable = (rows, currency) => rows.filter((r) => !r.uncertain && (!currency || r.currency === currency));

  /** The recorded points of one edition in one country, as the history helpers read them. */
  async function psPoints({ name, ref, currency }) {
    const byDay = new Map();
    for (const series of [nameSeries(name, currency), ...(ref ? [idSeries(ref)] : [])]) {
      for (const r of usable(await db.rowsOf(series), currency)) byDay.set(r.day, r);
    }
    return [...byDay.values()].sort((a, b) => a.day - b.day).map(db.toPoint);
  }

  async function recordPc(name, price, now = Date.now()) {
    if (!(Number(price) > 0)) return;
    const key = Match.titleKey(name);
    const day = H.dayNumber(now);
    const id = `n:${key}`;
    const known = await db.getGame(id);
    if (!known || known.seen !== day) await db.saveGame({ id, titleKey: key, seen: day });
    await db.record([{ series: `pc|${key}`, day, gameId: id, price: Number(price), currency: "USD", source: "cheapshark" }]);
  }

  const pcPoints = async (name) => (await db.rowsOf(`pc|${Match.titleKey(name)}`)).map(db.toPoint);

  /** Which games have a history: by product id and by name (listing pages only add to games already followed). */
  async function followed() {
    const games = await db.allGames();
    return { products: new Set(games.flatMap((g) => g.productIds)), titles: new Set(games.map((g) => g.titleKey).filter(Boolean)) };
  }

  /** Keep every game whose name or id is on the wishlist or the owned list; above the limit the rest go, oldest first. */
  async function prune(names, conceptIds) {
    const titles = new Set(names.map((n) => Match.titleKey(n)));
    const concepts = new Set(conceptIds.filter(Boolean).map(String));
    const games = await db.allGames();
    const keep = new Set(games.filter((g) => titles.has(g.titleKey) || concepts.has(g.conceptId)).map((g) => g.id));
    return db.prune(keep);
  }

  const api = { cleanRef, recordPs, psPoints, recordPc, pcPoints, followed, prune };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEHistory = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
