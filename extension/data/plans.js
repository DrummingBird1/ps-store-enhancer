/**
 * PS Store Enhancer — purchases, priorities, groups, the monthly budget and release dates. Pure functions, used by the
 * service worker, the full list (dashboard.html) and the tests. Nothing here reads storage or the network.
 *
 * purchase  { id, name, region, productId, conceptId, price, full, currency, day }
 *           price: what was paid (0 = claimed free); full: the price without a sale, when known; day: the user's
 *           calendar day, counted like a UTC day number (localDay)
 * wish meta { priority: "must"|"maybe"|null, groups: string[] }
 * release   { day, preOrder } on a wishlist entry, from the game's own store page
 * budget    { amount, currency } per calendar month, in one currency
 */
(function (root) {
  "use strict";

  const node = typeof require === "function" && typeof module !== "undefined";
  const H = root.PSEHelpers || (node ? require("../helpers.js") : null);

  const DAY = 86400000;
  const MAX_GROUPS = 12;
  const MAX_GROUP_LEN = 40;
  const MAX_PURCHASES = 5000;
  const PRIORITIES = ["must", "maybe"];
  const PRODUCT = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/;

  const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  /** The user's calendar day as a day number: days count from 1970-01-01 on the local calendar, so months and "today" follow the user's clock. */
  const localDay = (now = Date.now()) => Math.floor((now - new Date(now).getTimezoneOffset() * 60000) / DAY);
  const today = localDay;
  const round2 = (n) => Math.round(n * 100) / 100;

  /* ──── priorities and groups ──── */
  const cleanPriority = (v) => (PRIORITIES.includes(v) ? v : null);

  /** Unique group names (case kept, compared without case), at most 12 of 40 characters. */
  function cleanGroups(v) {
    const out = [];
    const seen = new Set();
    for (const g of Array.isArray(v) ? v : []) {
      const name = text(g, MAX_GROUP_LEN);
      const k = name.toLocaleLowerCase();
      if (!name || seen.has(k)) continue;
      seen.add(k);
      out.push(name);
      if (out.length >= MAX_GROUPS) break;
    }
    return out;
  }

  /** Every group used in the wishlist, sorted. */
  function groupsOf(wishlist, locale) {
    const seen = new Map();
    for (const w of wishlist || []) for (const g of w.groups || []) if (!seen.has(g.toLocaleLowerCase())) seen.set(g.toLocaleLowerCase(), g);
    return [...seen.values()].sort(new Intl.Collator(locale, { sensitivity: "base", numeric: true }).compare);
  }

  /* ──── purchases ──── */
  /** A purchase from a message or a backup file; null when it does not make sense. */
  function cleanPurchase(p, now = Date.now()) {
    if (!p || typeof p !== "object") return null;
    const name = text(p.name, 200);
    const currency = String(p.currency || "").toUpperCase();
    const price = Number(p.price);
    if (!name || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(price) || price < 0) return null;
    if (price > 0 && !H.isPlausiblePrice(price, currency)) return null;
    const full = p.full == null || p.full === "" ? null : Number(p.full);
    if (full != null && (!Number.isFinite(full) || full <= 0 || !H.isPlausiblePrice(full, currency))) return null;
    if (full != null && full < price) return null; // paid more than the full price: a typing mistake
    const day = Number.isInteger(p.day) ? p.day : today(now);
    if (day < 15000 || day > today(now) + 1) return null;
    const region = /^[A-Z]{2}$/.test(String(p.region || "")) ? p.region : null;
    return {
      id: /^[a-z0-9]{6,24}$/.test(String(p.id || "")) ? p.id : Math.floor(now).toString(36) + Math.random().toString(36).slice(2, 8),
      name,
      region,
      productId: PRODUCT.test(String(p.productId || "")) ? p.productId : null,
      conceptId: /^\d{1,12}$/.test(String(p.conceptId || "")) ? String(p.conceptId) : null,
      price: round2(price),
      full: full == null ? null : round2(full),
      currency,
      day
    };
  }

  const monthOf = (day) => new Date(day * DAY).toISOString().slice(0, 7); // "2026-12" of a calendar day number

  /**
   * Per currency: what was spent, what it would have cost at full price, what was saved, the average discount of the
   * purchases made on a sale, and the spending of each of the last 12 months (oldest first). Never added across currencies.
   */
  function summarisePurchases(list, now = Date.now()) {
    const by = new Map();
    const months = [];
    const d = new Date(today(now) * DAY);
    for (let i = 11; i >= 0; i--) months.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
    for (const p of list || []) {
      let s = by.get(p.currency);
      if (!s) {
        s = { currency: p.currency, count: 0, spent: 0, full: 0, saved: 0, onSale: 0, offSum: 0, months: months.map((month) => ({ month, spent: 0 })) };
        by.set(p.currency, s);
      }
      const full = p.full != null ? p.full : p.price;
      s.count++;
      s.spent += p.price;
      s.full += full;
      s.saved += full - p.price;
      if (full > p.price) { s.onSale++; s.offSum += 1 - p.price / full; }
      const m = s.months.find((x) => x.month === monthOf(p.day));
      if (m) m.spent += p.price;
    }
    return [...by.values()].map((s) => ({
      currency: s.currency, count: s.count, spent: round2(s.spent), full: round2(s.full), saved: round2(s.saved),
      onSale: s.onSale, avgOff: s.onSale ? Math.round((s.offSum / s.onSale) * 100) : null,
      months: s.months.map((m) => ({ month: m.month, spent: round2(m.spent) }))
    })).sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
  }

  /** Spent this calendar month (the user's calendar) in one currency. */
  function spentThisMonth(list, currency, now = Date.now()) {
    const m = monthOf(today(now));
    return round2((list || []).filter((p) => p.currency === currency && monthOf(p.day) === m).reduce((n, p) => n + p.price, 0));
  }

  /* ──── budget ──── */
  function cleanBudget(b) {
    const amount = Number(b && b.amount);
    const currency = String((b && b.currency) || "").toUpperCase();
    // A month's budget may be many games' worth: ten times the cap on a single price
    if (!/^[A-Z]{3}$/.test(currency) || !(amount > 0) || !H.isPlausiblePrice(amount / 10, currency)) return null;
    return { amount: round2(amount), currency };
  }

  /**
   * What a wish would cost when its PlayStation target is met: a price target is its value; a "% off" target is the
   * full price less that much; "lowest recorded" is the lowest recorded price; "any sale" and no target are today's price.
   * null when there is no price for it.
   */
  function priceAtTarget(w) {
    const p = w && w.psPrice;
    if (!p || !(p.amount > 0)) return null;
    const t = (w.targets || []).find((x) => x.platform === "ps");
    const full = p.orig > p.amount ? p.orig : p.amount;
    if (!t) return p.amount;
    if (t.kind === "price" && t.value > 0) return Math.min(p.amount, t.value);
    if (t.kind === "percent" && t.value > 0) return Math.min(p.amount, round2(full * (1 - t.value / 100)));
    if (t.kind === "low" && w.low > 0) return Math.min(p.amount, w.low);
    return p.amount;
  }

  const RANK = { must: 0, maybe: 2 };
  const rankOf = (w) => (w.priority in RANK ? RANK[w.priority] : 1);

  /**
   * The month's budget against the wishlist, in the budget's currency only.
   * @param {object[]} wishlist entries as GET_LIBRARY gives them (with ready, sale, low)
   * @param {{amount:number,currency:string}|null} budget
   * @param {number} spent spent this month in that currency
   * @returns {{currency, amount, spent, left, now, atTargets, priced, unpriced, fits: object[]}|null}
   *   fits: what can be bought now within what is left, must-haves first, then those at their target or on sale, then
   *   the cheapest; the games already owned are not in a wishlist, so they are not counted.
   */
  function budgetPlan(wishlist, budget, spent) {
    if (!budget) return null;
    const cur = budget.currency;
    const mine = (wishlist || []).filter((w) => w.psPrice && w.psPrice.currency === cur && w.psPrice.amount > 0);
    const now = round2(mine.reduce((n, w) => n + w.psPrice.amount, 0));
    const atTargets = round2(mine.reduce((n, w) => n + priceAtTarget(w), 0));
    const left = round2(budget.amount - (spent || 0));
    const order = mine.slice().sort((a, b) => rankOf(a) - rankOf(b) || (b.ready || b.sale ? 1 : 0) - (a.ready || a.sale ? 1 : 0) || a.psPrice.amount - b.psPrice.amount);
    const fits = [];
    let room = left;
    for (const w of order) {
      if (w.psPrice.amount <= room + 0.005) { fits.push(w); room = round2(room - w.psPrice.amount); }
    }
    return { currency: cur, amount: budget.amount, spent: round2(spent || 0), left, now, atTargets, priced: mine.length, unpriced: (wishlist || []).length - mine.length, fits };
  }

  /* ──── release dates ──── */
  /** A release from a store page: an ISO time in the past three years or the next five → { day, preOrder }. */
  function cleanRelease(r, now = Date.now()) {
    if (!r || typeof r !== "object") return null;
    const day = Number.isInteger(r.day) ? r.day : null;
    if (day == null || day < today(now) - 3 * 366 || day > today(now) + 5 * 366) return null;
    return { day, preOrder: r.preOrder === true };
  }

  /** "upcoming" (with the days left), "today", "out" (released within the last 30 days) or null. */
  function releaseState(w, now = Date.now()) {
    const r = w && w.release;
    if (!r || !Number.isInteger(r.day)) return null;
    const left = r.day - today(now);
    if (left > 0) return { state: "upcoming", days: left };
    if (left === 0) return { state: "today", days: 0 };
    return left >= -30 ? { state: "out", days: -left } : null;
  }

  /**
   * Whether the store page's new reading of a pre-order should be told: the price went down from what was recorded
   * before, in the same currency, and is lower than the lowest drop already told. Only before the release day: once the
   * game is out, a lower price is an ordinary sale and the targets tell it.
   */
  function preOrderDrop(item, reading, now = Date.now()) {
    const before = item && item.psPrice;
    if (!item || !item.release || !item.release.preOrder || !before || !reading) return null;
    if (!(item.release.day > today(now))) return null;
    if (before.currency !== reading.currency || !(reading.amount < before.amount - 0.005)) return null;
    const told = item.armed && item.armed.preorder;
    if (told && told.currency === reading.currency && reading.amount >= told.amount - 0.005) return null;
    return { from: before.amount, to: reading.amount, currency: reading.currency };
  }

  /** Wishlist entries whose release day has come and that were not told yet (released at most 7 days ago). */
  function dueReleases(wishlist, now = Date.now()) {
    const d = today(now);
    return (wishlist || []).filter((w) => w.release && Number.isInteger(w.release.day) && w.release.day <= d && w.release.day >= d - 7 && w.releaseTold !== w.release.day);
  }

  const api = {
    PRIORITIES, MAX_GROUPS, MAX_GROUP_LEN, MAX_PURCHASES,
    localDay, cleanPriority, cleanGroups, groupsOf, cleanPurchase, summarisePurchases, spentThisMonth, monthOf,
    cleanBudget, priceAtTarget, budgetPlan, cleanRelease, releaseState, preOrderDrop, dueReleases
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEPlans = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
