/**
 * PS Store Enhancer — pure helpers of the full list (dashboard.html): what a pasted text or a chosen file names, and one
 * summary per recorded price series. Used by the page and by the service worker.
 */
(function (root) {
  "use strict";

  const MAX_ITEMS = 2000;
  const LINK = /https:\/\/store\.playstation\.com\/(?:([a-z]{2}(?:-[a-z]{4})?-[a-z]{2})\/)?(product|concept)\/([A-Za-z0-9_-]{1,60})[^\s"'<>,;]*/i;
  const PRODUCT_ID = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/;

  /** One store link → { storeUrl, locale, region, productId | conceptId }, or null. */
  function readLink(text, locale) {
    const m = LINK.exec(String(text || ""));
    if (!m) return null;
    const lc = (m[1] || locale || "").toLowerCase();
    const id = m[3];
    const kind = m[2].toLowerCase();
    if (!lc || (kind === "product" ? !PRODUCT_ID.test(id) : !/^\d{1,12}$/.test(id))) return null;
    return { storeUrl: `https://store.playstation.com/${lc}/${kind}/${id}`, locale: lc, region: lc.slice(-2).toUpperCase(), ...(kind === "product" ? { productId: id } : { conceptId: id }) };
  }

  const cleanName = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 200);

  /** A game from one free line: a link, a name, or both in any order. */
  function readLine(line, locale) {
    const link = readLink(line, locale);
    const rest = cleanName(String(line).replace(/https?:\/\/\S+/gi, " ").replace(/^[\s\-–—•*·|,;:]+|[\s\-–—•*·|,;:]+$/g, ""));
    if (!link && /https?:\/\//i.test(line)) return null; // a link to somewhere else names no game
    const name = rest.length > 1 ? rest : "";
    return link || name ? { name, ...(link || {}) } : null;
  }

  /** RFC 4180 rows; the separator is whichever of , ; and tab the first line uses most. */
  function csvRows(text) {
    const first = text.split(/\r?\n/, 1)[0];
    const count = (c) => first.split(c).length;
    const sep = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0];
    const rows = [[]];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && !cell) quoted = true;
      else if (c === sep) { rows[rows.length - 1].push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        rows[rows.length - 1].push(cell);
        cell = "";
        rows.push([]);
      } else cell += c;
    }
    rows[rows.length - 1].push(cell);
    return rows.filter((r) => r.some((x) => x.trim()));
  }

  const NAME_HEAD = /^(name|title|game|game ?name|שם|titel|nom|nombre|nome|название)$/i;
  const LINK_HEAD = /^(url|link|store ?url|href)$/i;

  function fromCsv(text, locale) {
    const rows = csvRows(text);
    if (!rows.length) return null;
    const head = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim());
    const n = head.findIndex((h) => NAME_HEAD.test(h));
    const u = head.findIndex((h) => LINK_HEAD.test(h));
    if (n < 0 && u < 0) return null;
    return rows.slice(1).map((r) => {
      const link = u >= 0 ? readLink(r[u], locale) : null;
      const name = n >= 0 ? cleanName(r[n]) : "";
      return name || link ? { name, ...(link || {}) } : null;
    });
  }

  function fromJson(raw, locale) {
    const lists = Array.isArray(raw) ? [raw] : raw && typeof raw === "object" ? ["wishlist", "games", "items", "manual_owned"].map((k) => raw[k]).filter(Array.isArray) : [];
    return lists.flat().map((x) => {
      if (typeof x === "string") return readLine(x, locale);
      if (!x || typeof x !== "object") return null;
      const link = readLink(x.storeUrl || x.url || x.link, locale);
      const name = cleanName([x.name, x.title, x.gameName].find((v) => typeof v === "string"));
      return name || link ? { name, ...(link || {}) } : null;
    });
  }

  /**
   * @param {string} text pasted text, or the content of a CSV or JSON file
   * @param {string} [locale] the store country for links that name none, e.g. "en-il"
   * @param {(name: string) => string} [keyOf] how two names are compared
   */
  function parseList(text, locale, keyOf = (n) => n.toLowerCase()) {
    const src = String(text || "").replace(/^\uFEFF/, "").slice(0, 5e6).trim();
    let found = null;
    if (/^[[{]/.test(src)) {
      try { found = fromJson(JSON.parse(src), locale); } catch { /* not JSON after all */ }
    }
    if (!found) found = fromCsv(src, locale) || src.split(/\r?\n/).map((l) => readLine(l, locale));
    const seen = new Set();
    const out = [];
    for (const g of found) {
      const key = g && (g.storeUrl || keyOf(g.name));
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(g);
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  }

  /** One summary per PlayStation price series: Map(series → { series, gameId, currency, now, orig, day, low, lowDay, high, days }). */
  function summarise(points) {
    const out = new Map();
    for (const p of points) {
      if (p.uncertain || String(p.series).startsWith("pc|") || !(p.price > 0)) continue;
      let s = out.get(p.series);
      if (!s) {
        s = { series: p.series, gameId: p.gameId, currency: p.currency, now: p.price, orig: p.orig ?? null, day: p.day, ends: null, low: p.price, lowDay: p.day, high: p.price, days: 0 };
        out.set(p.series, s);
      }
      s.days++;
      if (p.day >= s.day) {
        // Only the game's own page says when a sale ends: a later reading of the same price in a list keeps that
        s.ends = p.ends ?? (p.price === s.now && s.ends >= p.day ? s.ends : null);
        s.day = p.day; s.now = p.price; s.orig = p.orig ?? null;
      }
      if (p.price < s.low || (p.price === s.low && p.day > s.lowDay)) { s.low = p.price; s.lowDay = p.day; }
      s.high = Math.max(s.high, p.price);
    }
    return out;
  }

  const api = { MAX_ITEMS, readLink, parseList, summarise };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSELibrary = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
