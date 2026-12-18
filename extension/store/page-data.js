/**
 * PS Store Enhancer — the data a store page carries about itself.
 *
 * Product and concept pages embed JSON blocks (`<script id="env:…">`) with the game's stable concept id, every
 * edition's product id, English name and price. This file reads them, from a document (content script) or from raw
 * HTML (service worker, which has no DOM).
 *
 * The blocks are internal to Sony and can change on any day, so nothing here is the only source of anything: when a
 * block is missing, damaged, too big or about another game, `read` answers null with a reason and the caller goes on
 * with store-adapter.js. A price is accepted only when its number and its displayed text agree.
 *
 * Checked against real pages on 2026-12-16 (tests/fixtures/ps-store/data-*.html). Not seen yet: a page with a running
 * sale, so the format of `endTime` is unverified and an unknown format is ignored.
 */
(function (root) {
  "use strict";

  const H = root.PSEHelpers || (typeof require === "function" ? require("../helpers.js") : null);
  const DAY = 86400000;
  const MAX_BYTES = 2 * 1024 * 1024;
  const PRODUCT_ID = /[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}/;
  // Currencies the store writes without decimals: there the number is the whole amount, elsewhere it is ×100
  const WHOLE_UNITS = new Set(["JPY", "KRW"]);

  const refOf = (v) => (v && typeof v === "object" && v.__ref ? String(v.__ref) : "");
  const idOf = (ref, type) => (ref.startsWith(`${type}:`) ? ref.slice(type.length + 1) : null);
  const cleanName = (s) => (s ? String(s).replace(/[™®©]/g, "").replace(/\s+/g, " ").trim().slice(0, 200) || null : null);

  function blocksOfDocument(doc) {
    return [...doc.querySelectorAll('script[id^="env:"]')].map((s) => s.textContent || "");
  }

  function blocksOfHtml(html) {
    const out = [];
    const re = /<script\b[^>]*\bid=["']env:[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(String(html || "")))) out.push(m[1]);
    return out;
  }

  /** All blocks merged into one { id → entity } map, plus the ids the page was built for. */
  function mergeBlocks(blocks) {
    const entities = new Map();
    const args = {};
    let damaged = 0;
    for (const textValue of blocks) {
      let j;
      try {
        j = JSON.parse(textValue);
      } catch {
        damaged++;
        continue;
      }
      if (!j || typeof j !== "object") continue;
      for (const k of ["conceptId", "productId"]) if (j.args && j.args[k] && !args[k]) args[k] = String(j.args[k]);
      for (const [id, e] of Object.entries(j.cache || {})) {
        if (e && typeof e === "object") entities.set(id, { ...(entities.get(id) || {}), ...e });
      }
    }
    return { entities, args, damaged };
  }

  /** One displayed price and its number → the amount, or null when they disagree or it is not a price. */
  function amountOf(display, value, currency) {
    const n = Number(value);
    if (!/^[A-Z]{3}$/.test(String(currency)) || !(n > 0)) return null;
    const amount = WHOLE_UNITS.has(currency) ? n : n / 100;
    const shown = H.parsePsPrice(String(display || ""), currency);
    if (!shown || Math.abs(shown.amount - amount) > 0.005) return null;
    return H.isPlausiblePrice(amount, currency) ? amount : null;
  }

  /** A sale's end as a UTC day number; only clear timestamps are accepted. */
  function endDay(value, now) {
    if (value == null || value === "") return null;
    const ts = /^\d{13}$/.test(String(value)) ? Number(value) : /^\d{4}-\d\d-\d\dT/.test(String(value)) ? Date.parse(value) : NaN;
    if (!Number.isFinite(ts) || ts < now - DAY || ts > now + 3 * 365 * DAY) return null;
    return Math.floor(ts / DAY);
  }

  /**
   * A release day from the page: the edition's own `releaseDate` (an ISO time), else the concept's when the store gives
   * a whole date (type DAY_MONTH_YEAR; a month or a year alone is not a day). Seen on real pages on 2026-12-18.
   */
  // The store's own time zone for countries where midnight plus half a day is not enough: east of UTC+12 in summer
  // (New Zealand), or where a release at a set hour of the day would cross midnight UTC
  const STORE_ZONES = {
    NZ: "Pacific/Auckland", AU: "Australia/Sydney", JP: "Asia/Tokyo", KR: "Asia/Seoul", TW: "Asia/Taipei", HK: "Asia/Hong_Kong",
    US: "America/New_York", CA: "America/Toronto", BR: "America/Sao_Paulo", MX: "America/Mexico_City", GB: "Europe/London", DE: "Europe/Berlin", FR: "Europe/Paris", IL: "Asia/Jerusalem"
  };
  const dayIn = (ts, zone) => {
    try {
      const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
      const d = Date.parse(f + "T00:00:00Z");
      return Number.isFinite(d) ? Math.floor(d / DAY) : null;
    } catch { return null; }
  };

  function releaseDay(product, concept, now, region) {
    const iso = (v) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) ? Date.parse(v) : NaN);
    let ts = iso(product && product.releaseDate);
    const c = concept && concept.releaseDate;
    if (!Number.isFinite(ts) && c && typeof c === "object" && c.type === "DAY_MONTH_YEAR") ts = iso(c.value);
    if (!Number.isFinite(ts) || ts < now - 3 * 366 * DAY || ts > now + 5 * 366 * DAY) return null;
    // The store gives the release as midnight in its own country, as a UTC time (05:00Z for the US, 15:00Z the day
    // before for Japan). Half a day later is inside that same calendar day for every time zone within ±12 hours.
    const zone = STORE_ZONES[String(region || "").toUpperCase()];
    const local = zone ? dayIn(ts, zone) : null;
    return local != null ? local : Math.floor((ts + DAY / 2) / DAY);
  }

  /** The store marks a pre-order on the edition's button: webctas[].meta.preOrder. */
  const isPreOrder = (product) => [].concat((product && product.webctas) || []).some((c) => c && c.meta && c.meta.preOrder === true);

  /** The offers of every product: { productId → { price, orig, plus, ends, currency, free } }. */
  function readOffers(entities, now) {
    const offers = new Map();
    for (const [key, cta] of entities) {
      if (!key.startsWith("GameCTA:") || !cta.price) continue;
      const productId = (key.match(PRODUCT_ID) || [])[0];
      if (!productId) continue;
      const p = cta.price;
      const o = offers.get(productId) || { price: null, orig: null, plus: null, ends: null, currency: null, free: false };
      const brands = [].concat(p.serviceBranding || []);
      const currency = String(p.currencyCode || "");
      const amount = amountOf(p.discountedPrice, p.discountedValue, currency);
      if (!brands.length || brands.every((b) => b === "NONE")) {
        if (p.isFree) o.free = true;
        if (amount != null && o.price == null) {
          const base = amountOf(p.basePrice, p.basePriceValue, currency);
          o.price = amount;
          o.currency = currency;
          o.orig = base != null && base > amount ? base : null;
          o.ends = o.orig ? endDay(p.endTime, now) : null;
        }
      } else if (brands.includes("PS_PLUS") && amount != null && (o.plus == null || amount < o.plus)) {
        o.plus = amount;
        o.currency = o.currency || currency;
      }
      offers.set(productId, o);
    }
    return offers;
  }

  /**
   * @param {string[]} blocks the text of the page's env blocks
   * @param {{path:string, now?:number}} opts the page's path: data about another game (left over from an in-page
   *   navigation) is refused
   * @returns {{data: object|null, reason: string|null, damaged: number}}
   */
  function read(blocks, opts) {
    const path = String((opts && opts.path) || "");
    const now = (opts && opts.now) || Date.now();
    const none = (reason, damaged = 0) => ({ data: null, reason, damaged });
    if (!blocks.length) return none("missing");
    if (blocks.reduce((n, b) => n + b.length, 0) > MAX_BYTES) return none("too-big");
    const { entities, args, damaged } = mergeBlocks(blocks);

    const products = new Map();
    for (const [key, e] of entities) {
      const id = idOf(key, "Product");
      if (id && PRODUCT_ID.test(id)) products.set(id, e);
    }
    const pathId = (path.match(/\/(?:concept|product)\/([^/?#]+)/i) || [])[1] || "";
    const conceptOf = (id) => idOf(refOf((products.get(id) || {}).concept), "Concept");
    const conceptId = args.conceptId || conceptOf(args.productId) || conceptOf(pathId);
    if (!conceptId || !/^\d{1,12}$/.test(conceptId)) return none("no-concept", damaged);
    if (pathId !== conceptId && pathId !== args.productId && conceptOf(pathId) !== conceptId) return none("other-page", damaged);

    const concept = entities.get(`Concept:${conceptId}`) || {};
    const productId = products.has(pathId) ? pathId : args.productId || idOf(refOf(concept.defaultProduct), "Product");
    const offers = readOffers(entities, now);
    const region = H.regionFromStorePath(path);
    const editions = [];
    for (const [id, p] of products) {
      if (idOf(refOf(p.concept), "Concept") !== conceptId) continue;
      editions.push({
        productId: id,
        name: cleanName(p.name),
        englishName: cleanName(p.invariantName),
        edition: cleanName(p.edition && p.edition.name),
        kind: p.storeDisplayClassification ? String(p.storeDisplayClassification) : null,
        release: releaseDay(p, concept, now, region),
        preOrder: isPreOrder(p),
        ...(offers.get(id) || { price: null, orig: null, plus: null, ends: null, currency: null, free: false })
      });
    }
    // Which button the store offers for this edition (ADD_TO_CART, …): only its type, shown in "Check this page"
    const cta = [...entities.keys()].find((k) => k.startsWith("GameCTA:") && productId && k.includes(productId));
    const main = editions.find((e) => e.productId === productId) || null;
    return {
      data: {
        conceptId,
        productId: main ? main.productId : null,
        region,
        name: main ? main.name : cleanName(concept.name),
        englishName: main ? main.englishName : cleanName(concept.invariantName),
        main,
        editions,
        // The release of the edition the page is about; for a concept page without one, the concept's
        release: main ? main.release : releaseDay(null, concept, now, region),
        preOrder: main ? main.preOrder : false,
        // null: the page says nothing. Only ever "some" or "none": which titles they are is not read.
        ownedTitles: Array.isArray(concept.ownedTitles) ? (concept.ownedTitles.length ? "some" : "none") : null,
        cta: cta ? (cta.split(":")[1].match(/^[A-Z_]{2,40}$/) || [null])[0] : null,
        source: "page-json"
      },
      reason: null,
      damaged
    };
  }

  const api = {
    MAX_BYTES,
    fromDocument: (doc, opts) => read(blocksOfDocument(doc), opts),
    fromHtml: (html, opts) => read(blocksOfHtml(html), opts)
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEPageData = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
