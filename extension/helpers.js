/**
 * PS Store Enhancer — Pure UI/data helpers (no chrome.* or DOM APIs), unit-tested in Node and
 * shared by the service worker, the content script and the extension pages.
 */
(function (root) {
  "use strict";

  const DAY = 86400000;

  /** Attribute-safe HTML escaping (covers quotes too). */
  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** True for the Firefox build; takes the extension's own base URL (runtime.getURL("")). */
  function isFirefox(extensionUrl) {
    return String(extensionUrl || "").startsWith("moz-extension:");
  }

  /** Where "leave a review" goes: Firefox Add-ons in Firefox, the Chrome Web Store otherwise. */
  function reviewUrl(extensionUrl, id) {
    return isFirefox(extensionUrl)
      ? "https://addons.mozilla.org/firefox/addon/ps-store-enhancer/reviews/"
      : `https://chromewebstore.google.com/detail/${id}/reviews`;
  }

  /** Only http(s) URLs survive; anything else becomes "#". */
  function sanitizeUrl(url) {
    if (!url) return "#";
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") return u.href;
    } catch {
      /* fall through */
    }
    return "#";
  }

  /** "/en-il/…" and the three-part "/zh-hant-tw/…": [1] the language, [2] the country. */
  const STORE_LOCALE = /^\/([a-z]{2}(?:-[a-z]{4})?)-([a-z]{2})\//i;

  /** The store country of a PS Store path ("IL"), or null. */
  function regionFromStorePath(pathname) {
    const m = String(pathname || "").match(STORE_LOCALE);
    return m ? m[2].toUpperCase() : null;
  }

  /** PS Store search URL in the same locale as the current page (e.g. /en-il/). */
  function buildStoreSearchUrl(pathname, title) {
    const m = String(pathname || "").match(STORE_LOCALE);
    const locale = m ? `${m[1]}-${m[2]}` : "en-us";
    return `https://store.playstation.com/${locale}/search/${encodeURIComponent(title)}`;
  }

  /** Format a USD amount in `currency` using `rate` (USD→currency). */
  function formatMoney(usd, currency, rate, locale) {
    const cur = currency || "USD";
    const value = Number(usd) * (rate || 1);
    try {
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: cur,
        maximumFractionDigits: 2
      }).format(value);
    } catch {
      return `${value.toFixed(2)} ${cur}`;
    }
  }

  /* ───────────── price snapshots (real prices recorded by this browser) ───────────── */

  function dayNumber(ts) {
    return Math.floor(ts / DAY);
  }

  /** Days of price history kept per game (one point per day). */
  const MAX_HISTORY_POINTS = 400;

  /**
   * A point is [day, price] (v2.x data) or [day, price, original, percentOff, saleEndsDay, plusPrice]
   * (3.0). Trailing empty fields are dropped, so old points stay valid and small. Readers only
   * need indexes 0 and 1.
   */
  function buildPoint(day, price, extra) {
    const num = (v, min) => (Number.isFinite(Number(v)) && v != null && Number(v) > min ? Number(v) : null);
    const e = extra || {};
    const pt = [day, price, num(e.orig, 0), num(e.pct, 0), num(e.ends, 0), num(e.plus, 0)];
    while (pt.length > 2 && pt[pt.length - 1] === null) pt.pop();
    return pt;
  }

  /**
   * Record one price per day per game. Returns a NEW store object.
   * store shape: { [key]: { p: [[dayNumber, price, …], …], u: lastUpdatedDay } }
   * `extra` (optional): { orig, pct, ends, plus } = struck-through price, % off, sale end day number,
   * PlayStation Plus member price.
   */
  function addSnapshot(store, key, price, ts, limits, extra) {
    const { maxPoints = MAX_HISTORY_POINTS, maxGames = 300 } = limits || {};
    const p = Number(price);
    if (!key || !Number.isFinite(p) || p <= 0) return store || {};
    const next = { ...(store || {}) };
    const day = dayNumber(ts);
    const entry = next[key] ? { p: next[key].p.map((pt) => pt.slice()), u: next[key].u } : { p: [], u: day };
    const last = entry.p[entry.p.length - 1];
    let point = buildPoint(day, p, extra);
    if (last && last[0] === day) {
      // A later write the same day (search grid, background refresh) carries fewer details; when it is the
      // same price keep the sale details an earlier, richer write stored.
      if (last[1] === p) {
        const full = point.concat(Array(Math.max(0, 6 - point.length)).fill(null));
        for (let i = 2; i < 6; i++) if (full[i] == null && last[i] != null) full[i] = last[i];
        while (full.length > 2 && full[full.length - 1] === null) full.pop();
        point = full;
      }
      entry.p[entry.p.length - 1] = point;
    } else entry.p.push(point);
    entry.p = entry.p.slice(-maxPoints);
    entry.u = day;
    next[key] = entry;
    const keys = Object.keys(next);
    if (keys.length > maxGames) {
      keys
        .sort((a, b) => next[a].u - next[b].u)
        .slice(0, keys.length - maxGames)
        .forEach((k) => delete next[k]);
    }
    return next;
  }

  function sanitizePoint(pt, ceilDay) {
    if (!Array.isArray(pt)) return null;
    const day = Number(pt[0]);
    const price = Number(pt[1]);
    if (!Number.isInteger(day) || day < 18000 || day > ceilDay || !Number.isFinite(price) || price <= 0) return null;
    return buildPoint(day, price, { orig: pt[2], pct: pt[3], ends: pt[4], plus: pt[5] });
  }

  /**
   * Merge a backup's recorded prices into the local store: per game, the union of days (the local
   * point wins when both have the same day). Keys and points are validated and nothing from the future
   * is accepted. Games already stored are always merged; games that are only in the backup fill the free
   * slots (most recently updated first), so a restore can never push the local history out.
   * `limits.now` is for tests.
   */
  function mergeSnapshots(local, incoming, limits) {
    const { maxPoints = MAX_HISTORY_POINTS, maxGames = 300, now = Date.now() } = limits || {};
    const ceil = dayNumber(now) + 1;
    const out = { ...(local || {}) };
    if (!incoming || typeof incoming !== "object") return out;
    const entries = Object.entries(incoming)
      .slice(0, 2000)
      .filter(([key, e]) => key.length <= 200 && /^(pc_|ps_[A-Z]{3}_)\S/.test(key) && e && Array.isArray(e.p))
      .sort((a, b) => (Number(b[1].u) || 0) - (Number(a[1].u) || 0));
    let free = Math.max(0, maxGames - Object.keys(out).length);
    for (const [key, entry] of entries) {
      const isNew = !out[key];
      if (isNew && free <= 0) continue;
      const byDay = new Map();
      for (const pt of (out[key] && out[key].p) || []) byDay.set(pt[0], pt);
      for (const raw of entry.p.slice(-maxPoints * 2)) {
        const pt = sanitizePoint(raw, ceil);
        if (pt && !byDay.has(pt[0])) byDay.set(pt[0], pt);
      }
      const p = [...byDay.values()].sort((a, b) => a[0] - b[0]).slice(-maxPoints);
      if (!p.length) continue;
      const u = Math.min(ceil, Math.max(Number(out[key] && out[key].u) || 0, Number(entry.u) || 0, p[p.length - 1][0]));
      out[key] = { p, u };
      if (isNew) free--;
    }
    return out;
  }

  /**
   * Price movement vs ~windowDays ago from recorded points. Needs at least two points on
   * different days; with less history than the window it compares against the oldest point
   * and reports the real span, so the UI can say "vs 9 days ago".
   * @returns {{direction:"up"|"down"|"flat", pct:number, from:number, to:number, spanDays:number}|null}
   */
  function trendFromSnapshots(points, nowTs, windowDays) {
    const win = windowDays || 30;
    if (!Array.isArray(points) || points.length < 2) return null;
    const latest = points[points.length - 1];
    const target = dayNumber(nowTs) - win;
    let ref = null;
    for (const pt of points) {
      if (pt[0] >= latest[0]) continue;
      if (!ref || Math.abs(pt[0] - target) < Math.abs(ref[0] - target)) ref = pt;
    }
    if (!ref || ref[1] <= 0) return null;
    const pct = ((latest[1] - ref[1]) / ref[1]) * 100;
    const direction = Math.abs(pct) < 1 ? "flat" : pct > 0 ? "up" : "down";
    return { direction, pct: Math.round(pct * 10) / 10, from: ref[1], to: latest[1], spanDays: latest[0] - ref[0] };
  }

  /**
   * Summary of the PlayStation Store prices this browser recorded for one game and currency.
   * `enough` is false until there are points on at least two different days, so callers can say
   * "not enough history yet" instead of drawing a trend from one dot.
   */
  function psHistoryStats(points, nowTs) {
    if (!Array.isArray(points) || !points.length) return null;
    const days = new Set(points.map((pt) => pt[0]));
    let low = points[0];
    for (const pt of points) if (pt[1] < low[1]) low = pt;
    const last = points[points.length - 1];
    return {
      count: points.length,
      enough: days.size >= 2,
      firstDay: points[0][0],
      spanDays: last[0] - points[0][0],
      low: { price: low[1], day: low[0] },
      last: {
        day: last[0],
        price: last[1],
        orig: last[2] ?? null,
        pct: last[3] ?? null,
        ends: last[4] ?? null,
        plus: last[5] ?? null
      },
      atLow: last[1] <= low[1] * 1.005,
      trend: trendFromSnapshots(points, nowTs, 30)
    };
  }

  /** "At the all-time low" / "Near the all-time low" classification (within 10%). */
  function lowStatus(current, ever) {
    const c = Number(current);
    const e = Number(ever);
    if (!(c > 0) || !(e > 0)) return null;
    if (c <= e * 1.005) return "at";
    if (c <= e * 1.1) return "near";
    return null;
  }

  /* ───────────── wishlist ───────────── */

  /** A wishlist item is "ready to buy" when its last price meets its price OR percent target. */
  function isDealReady(item) {
    if (!item || item.lastCheckedPrice == null) return false;
    if (item.targetPrice != null && item.lastCheckedPrice <= item.targetPrice) return true;
    if (item.targetPercent != null && item.lastSavings != null && item.lastSavings >= item.targetPercent) {
      return true;
    }
    return false;
  }

  /** Sort/filter the options-page wishlist. `mode`: added | name | price | discount. */
  function sortWishlist(list, mode, filterText) {
    const f = String(filterText || "").trim().toLowerCase();
    const items = (list || []).filter((i) => !f || String(i.name || "").toLowerCase().includes(f));
    const num = (v, dflt) => (v == null ? dflt : Number(v));
    const by = {
      added: (a, b) => num(b.addedAt, 0) - num(a.addedAt, 0),
      name: (a, b) => String(a.name || "").localeCompare(String(b.name || "")),
      price: (a, b) => num(a.lastCheckedPrice, Infinity) - num(b.lastCheckedPrice, Infinity),
      discount: (a, b) => num(b.lastSavings, -1) - num(a.lastSavings, -1)
    };
    return items.slice().sort(by[mode] || by.added);
  }

  /* ───────────── trophy / completionist helpers ───────────── */

  /** "100-120" → 110, "100+" → 100, "6-10" → 8, junk → null. */
  function midpointHours(text) {
    const m = String(text || "").match(/(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?))?/);
    if (!m) return null;
    const a = parseFloat(m[1]);
    const b = m[2] != null ? parseFloat(m[2]) : a;
    return (a + b) / 2;
  }

  /** One glance value: 0-100 from difficulty (60%) and time to complete (40%, capped at 120 h). */
  function completionistScore(difficulty, hoursText) {
    const d = Number(difficulty);
    if (!(d >= 1 && d <= 10)) return null;
    const h = midpointHours(hoursText);
    const score = Math.round((d / 10) * 60 + (h == null ? 0 : (Math.min(h, 120) / 120) * 40));
    const tier = score <= 25 ? "quick" : score <= 50 ? "moderate" : score <= 75 ? "demanding" : "grind";
    return { score, tier, hours: h };
  }

  function pricePerHour(price, hoursText) {
    const h = midpointHours(hoursText);
    const p = Number(price);
    if (!(h > 0) || !(p >= 0)) return null;
    return Math.round((p / h) * 100) / 100;
  }

  /**
   * Games the user already owns whose (known) trophy difficulty is within ±1 of `difficulty`.
   * @param {string} selfKey normalized key of the current game (excluded)
   * @param {Object<string,{difficulty:number}>} db trophy DB keyed by title
   * @param {(s:string)=>string} norm title normalizer
   */
  function similarOwned(selfKey, difficulty, ownedNames, db, norm, limit) {
    const index = new Map(Object.entries(db || {}).map(([k, v]) => [norm(k), { key: k, v }]));
    const out = [];
    for (const name of ownedNames || []) {
      const key = norm(name);
      if (key === selfKey) continue;
      const hit = index.get(key);
      if (hit && Math.abs(hit.v.difficulty - difficulty) <= 1) out.push({ name, difficulty: hit.v.difficulty });
      if (out.length >= (limit || 3)) break;
    }
    return out;
  }

  /* ───────────── recurring sale windows (informational, never a prediction) ───────────── */

  const SALE_WINDOWS = [
    { id: "steam-spring", name: "Steam Spring Sale", month: 3, day: 19, length: 7 },
    { id: "ps-days-of-play", name: "PlayStation Days of Play", month: 5, day: 28, length: 14 },
    { id: "steam-summer", name: "Steam Summer Sale", month: 6, day: 26, length: 14 },
    { id: "steam-autumn", name: "Steam Autumn Sale", month: 11, day: 26, length: 7 },
    { id: "ps-black-friday", name: "Black Friday", month: 11, day: 27, length: 5 },
    { id: "steam-winter", name: "Steam Winter Sale", month: 12, day: 19, length: 14 }
  ];

  /**
   * The next occurrence of each usual sale window, soonest first. `daysUntil` is 0 while the
   * usual window is under way. Dates are typical, not announced — callers must say "usually".
   */
  function upcomingSales(now, limit) {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const rows = SALE_WINDOWS.map((w) => {
      let start = Date.UTC(now.getFullYear(), w.month - 1, w.day);
      if (start + w.length * DAY < today) start = Date.UTC(now.getFullYear() + 1, w.month - 1, w.day);
      const daysUntil = Math.max(0, Math.round((start - today) / DAY));
      return { id: w.id, name: w.name, month: w.month, day: w.day, daysUntil, underway: start <= today };
    });
    rows.sort((a, b) => a.daysUntil - b.daysUntil);
    return rows.slice(0, limit || 2);
  }

  /* ───────────── shareable wishlist link (no backend: the list lives in the URL fragment) ───────────── */

  function b64urlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function b64urlDecode(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  /** Names + last-seen PC price only — never targets or notes. Max 200 games. */
  function encodeShareList(wishlist) {
    const items = (wishlist || []).slice(0, 200).map((i) => ({
      n: String(i.name || "").slice(0, 120),
      p: i.lastCheckedPrice != null ? Number(i.lastCheckedPrice) : null
    }));
    return b64urlEncode(JSON.stringify({ v: 1, i: items }));
  }

  /** Validating decoder; returns [] for anything malformed. */
  function decodeShareList(fragment) {
    try {
      const data = JSON.parse(b64urlDecode(String(fragment || "").replace(/^#/, "")));
      if (!data || data.v !== 1 || !Array.isArray(data.i)) return [];
      return data.i
        .slice(0, 200)
        .filter((x) => x && typeof x.n === "string" && x.n.trim())
        .map((x) => ({
          name: x.n.slice(0, 120),
          price: typeof x.p === "number" && Number.isFinite(x.p) && x.p >= 0 ? x.p : null
        }));
    } catch {
      return [];
    }
  }

  /* ───────────── PS Store price read from the page ───────────── */

  // What each store country charges, read from the stores themselves (JSON-LD priceCurrency, 2026-12-16). Many
  // Latin American and Gulf stores charge US dollars, not their own currency.
  /** @type {Object<string, string>} */
  const LOCALE_CURRENCY = {
    US: "USD", GB: "GBP", IL: "ILS", JP: "JPY", KR: "KRW", BR: "BRL", CA: "CAD", AU: "AUD", NZ: "NZD", TR: "TRY",
    AE: "AED", SA: "SAR", UA: "UAH", RU: "RUB", PL: "PLN", SE: "SEK", NO: "NOK", DK: "DKK", CZ: "CZK", CH: "CHF",
    IN: "INR", MX: "MXN", ZA: "ZAR", HK: "HKD", TW: "TWD", SG: "SGD", MY: "MYR", TH: "THB", ID: "IDR", HU: "HUF", RO: "RON"
  };
  for (const c of "IE DE FR ES IT NL PT AT BE FI GR SK SI EE LV LT LU MT CY HR BG IS".split(" ")) LOCALE_CURRENCY[c] = "EUR";
  for (const c of "AR BO CL CO CR EC SV GT HN NI PA PY PE UY BH KW LB OM QA".split(" ")) LOCALE_CURRENCY[c] = "USD";

  const ISO_IN_TEXT = new RegExp(`\\b(${[...new Set([...Object.values(LOCALE_CURRENCY), "CLP", "COP", "PEN", "BGN", "CNY", "VND", "PHP"])].join("|")})(?![A-Z])`);

  // Signs that name one currency. Order matters: "NT$" before "$".
  /** @type {Array<[RegExp, string]>} */
  const SIGNS = [
    [/R\$/, "BRL"], [/CA\$|C\$/, "CAD"], [/AU\$|A\$/, "AUD"], [/US\$/, "USD"], [/NT\$/, "TWD"], [/HK\$/, "HKD"], [/NZ\$/, "NZD"], [/MX\$/, "MXN"],
    [/€/, "EUR"], [/£/, "GBP"], [/₪/, "ILS"], [/₩|원/, "KRW"], [/₺|\bTL\b/, "TRY"], [/₹|\bRs\b/, "INR"], [/₴/, "UAH"], [/₽/, "RUB"], [/円/, "JPY"],
    [/z[łl]/i, "PLN"], [/Kč/i, "CZK"], [/\bRp/, "IDR"], [/\bRM/, "MYR"], [/\bFt\b/, "HUF"], [/лв/, "BGN"]
  ];
  // Signs several countries share: the store's country decides; without it only "$" and "¥" have a usual meaning.
  /** @type {Array<[RegExp, string[], string|null]>} */
  const SHARED_SIGNS = [
    [/kr/i, ["SEK", "NOK", "DKK", "ISK"], null],
    [/¥/, ["JPY", "CNY"], "JPY"],
    [/\$/, ["USD", "CAD", "AUD", "NZD", "MXN", "CLP", "COP", "SGD", "HKD", "TWD"], "USD"]
  ];

  /** The currency a price text names, given the store country's currency (`hint`); null when it cannot be told. */
  function currencyOfText(raw, hint) {
    const iso = raw.match(ISO_IN_TEXT);
    if (iso) return iso[1];
    for (const [re, cur] of SIGNS) if (re.test(raw)) return cur;
    for (const [re, options, usual] of SHARED_SIGNS) if (re.test(raw)) return options.includes(hint) ? hint : usual;
    return hint || null;
  }

  /** Currency charged by the store country of a path like "/en-il/…" (null when unknown). */
  function currencyFromStorePath(pathname) {
    return LOCALE_CURRENCY[regionFromStorePath(pathname) || ""] || null;
  }

  /**
   * Parse a displayed price ("$59.99", "59,99 €", "¥7,990", "R$ 299,90", "Free") into
   * { amount, currency }. Returns null for free / unparseable text. `hint` is a fallback ISO code.
   */
  function parsePsPrice(text, hint) {
    const raw = String(text || "").replace(/ /g, " ").trim();
    const m = raw.match(/(\d[\d.,\s]*\d|\d)/);
    if (!m) return null;
    let num = m[1].replace(/\s/g, "");
    const lastDot = num.lastIndexOf(".");
    const lastComma = num.lastIndexOf(",");
    if (lastDot !== -1 && lastComma !== -1) {
      const dec = lastDot > lastComma ? "." : ",";
      num = dec === "." ? num.replace(/,/g, "") : num.replace(/\./g, "").replace(",", ".");
    } else if (lastComma !== -1 || lastDot !== -1) {
      const sep = lastComma !== -1 ? "," : ".";
      const parts = num.split(sep);
      const tail = parts[parts.length - 1];
      num = parts.length === 2 && tail.length <= 2 ? parts[0] + "." + tail : parts.join("");
    }
    const amount = parseFloat(num);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const currency = currencyOfText(raw, hint);
    return currency ? { amount, currency } : null;
  }

  const HIGH_UNIT_CURRENCIES = new Set(["JPY", "KRW", "HUF", "CLP", "COP", "IDR", "VND", "TWD"]);
  const MID_UNIT_CURRENCIES = new Set(["INR", "TRY", "MXN", "CZK", "ZAR", "THB", "PHP", "RUB", "UAH"]);

  /**
   * Backstop against mis-parsed prices: no store item costs more than 5,000 in a normal currency, 25,000
   * in INR/TRY/MXN-like ones or 5,000,000 in a high-unit one such as JPY/KRW. "$79.99" glued to the next
   * text node as "79.991" used to be read as 79,991.
   */
  function isPlausiblePrice(amount, currency) {
    const a = Number(amount);
    if (!(a > 0) || !Number.isFinite(a)) return false;
    const cur = String(currency || "").toUpperCase();
    return a <= (HIGH_UNIT_CURRENCIES.has(cur) ? 5000000 : MID_UNIT_CURRENCIES.has(cur) ? 25000 : 5000);
  }

  const api = {
    escapeHtml,
    sanitizeUrl,
    buildStoreSearchUrl,
    formatMoney,
    dayNumber,
    addSnapshot,
    MAX_HISTORY_POINTS,
    mergeSnapshots,
    psHistoryStats,
    isPlausiblePrice,
    trendFromSnapshots,
    lowStatus,
    isDealReady,
    sortWishlist,
    midpointHours,
    completionistScore,
    pricePerHour,
    similarOwned,
    upcomingSales,
    SALE_WINDOWS,
    encodeShareList,
    decodeShareList,
    regionFromStorePath,
    currencyFromStorePath,
    parsePsPrice,
    isFirefox,
    reviewUrl,
    DAY
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEHelpers = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
