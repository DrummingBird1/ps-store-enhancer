/**
 * PS Store Enhancer — price targets. Pure functions: no storage, no network, no clock of their own.
 *
 * target   { platform: "ps"|"pc", kind: "price"|"percent"|"low"|"sale", value, currency, region, includePlus }
 * reading  { platform, price, orig, pct, plus, currency, region }   one price that was seen, wherever it was seen
 *          plusKnown: false when the place it was read from never shows Plus prices (a tile in a list)
 * armed    { price, plus }   kept per platform on the wishlist entry: the price the user was last told about
 *
 * One alert per sale. While the price stays where it was (or only details of it are missing in a reading) nothing is
 * said again; a further drop is said; once the price has gone back up, the next sale counts as new.
 */
(function (root) {
  "use strict";

  const KINDS = ["price", "percent", "low", "sale"];
  const EPS = 0.005;
  const FRESH_DAYS = 7; // a price without a known end date says nothing about today after this long
  const num = (v) => (v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

  /** One target with every field checked, or null. */
  function cleanTarget(t) {
    if (!t || typeof t !== "object" || !KINDS.includes(t.kind)) return null;
    const platform = t.platform === "pc" ? "pc" : t.platform === "ps" ? "ps" : null;
    if (!platform || (platform === "pc" && (t.kind === "low" || t.kind === "sale"))) return null;
    const value = num(t.value);
    const currency = platform === "pc" ? "USD" : /^[A-Z]{3}$/.test(String(t.currency)) ? t.currency : null;
    if (t.kind === "price" && (!value || value > 1e9 || !currency)) return null;
    if (t.kind === "percent" && (!value || value > 100)) return null;
    return {
      platform,
      kind: t.kind,
      value: t.kind === "price" || t.kind === "percent" ? value : null,
      currency,
      region: platform === "ps" && /^[A-Z]{2}$/.test(String(t.region)) ? t.region : null,
      includePlus: platform === "ps" && t.includePlus === true
    };
  }

  const cleanTargets = (list) => (Array.isArray(list) ? list : []).slice(0, 8).map(cleanTarget).filter(Boolean);

  /** An entry's targets. Up to 3.0 an entry had one target, always in US dollars against the PC price. */
  function targetsOf(item) {
    if (item && Array.isArray(item.targets)) return cleanTargets(item.targets);
    return cleanTargets([
      { platform: "pc", kind: "price", value: item && item.targetPrice },
      { platform: "pc", kind: "percent", value: item && item.targetPercent }
    ]);
  }

  /** The entry in its 4.0 shape (changed in place). */
  function upgrade(item) {
    if (!Array.isArray(item.targets)) item.targets = targetsOf(item);
    // Up to 3.0 `notified` meant "already told about this price"
    if (item.notified === true && num(item.lastCheckedPrice) && item.targets.some((t) => t.platform === "pc")) {
      item.armed = { ...item.armed, pc: { price: Number(item.lastCheckedPrice) } };
    }
    delete item.notified;
    delete item.targetPrice;
    delete item.targetPercent;
    return item;
  }

  /**
   * Does this reading meet the target? Returns the price that does, or null.
   * @param {{low?: number|null, high?: number|null}} [seen] lowest and highest price recorded before this reading
   */
  function meets(target, reading, seen = {}) {
    const price = num(reading.price);
    if (target.platform !== reading.platform || (target.region && reading.region && target.region !== reading.region)) return null;
    const plus = target.includePlus ? num(reading.plus) : null;
    const best = price == null ? plus : plus == null ? price : Math.min(price, plus);
    if (best == null) return null;
    if (target.currency && reading.currency && target.currency !== reading.currency) return null;
    const orig = num(reading.orig) || (plus != null && price != null && plus < price ? price : null);
    const full = Math.max(orig || 0, num(seen.high) || 0);
    if (target.kind === "price") return best <= target.value + EPS ? best : null;
    if (target.kind === "percent") {
      const pct = orig ? (1 - best / orig) * 100 : num(reading.pct) || 0;
      return Math.round(pct) >= target.value ? best : null;
    }
    if (target.kind === "sale") return orig && best < orig - EPS ? best : null;
    // "low": the price it always has is not a low, so something higher must have been seen
    return num(seen.low) && best <= seen.low + EPS && best < full - EPS ? best : null;
  }

  /**
   * A price that only the Plus offer gives is armed `until` the last day that offer is known to run. After that day the
   * next deal is news again, unless it is the same Plus offer, extended.
   * @returns {{armed: {price:number, plus?:boolean, until?:number}|null, hit: {target:object, price:number}|null, event: boolean}}
   *   armed: what to keep for next time; event: tell the user now
   */
  function evaluate({ targets, reading, seen, armed }) {
    let hit = null;
    for (const target of targets) {
      const price = meets(target, reading, seen);
      if (price != null && (!hit || price < hit.price - EPS)) hit = { target, price };
    }
    const over = plusOver(armed, reading.day);
    if (hit) {
      const viaPlus = !(num(reading.price) <= hit.price + EPS);
      const event = !armed || hit.price < armed.price - EPS || (over && !viaPlus);
      const plus = viaPlus ? { plus: true, ...(reading.plusUntil ? { until: reading.plusUntil } : {}) } : {};
      return { armed: event ? { price: hit.price, ...plus } : { ...armed, ...plus }, hit, event };
    }
    const now = num(reading.price);
    // Not met, but not dearer either: the reading only lacks a detail (a page that does not show the old price)
    const unseen = armed && armed.plus && reading.plusKnown === false;
    const same = armed && !over && (unseen || (now != null && now <= armed.price + EPS)) && targets.some((t) => t.platform === reading.platform);
    return { armed: same ? armed : null, hit: null, event: false };
  }

  /** Is the Plus offer that armed this entry known to have ended before `day`? */
  const plusOver = (armed, day) => !!(armed && armed.plus && armed.until < day);

  /** The last day a price read at `seenAt` can be taken as today's, when its sale ends on `ends` (if known). */
  const currentUntil = ({ ends, seenAt }) => (num(ends) ? Number(ends) : Math.floor(Number(seenAt || 0) / 86400000) + FRESH_DAYS);

  /** Can a PlayStation price that was read earlier still be today's price? Not after its sale ended, nor after a week. */
  function isCurrent(psPrice, now) {
    return !!psPrice && Math.floor(now / 86400000) <= currentUntil(psPrice);
  }

  const onSale = (item, now) => !!(item.psPrice && num(item.psPrice.orig) > item.psPrice.amount + EPS && isCurrent(item.psPrice, now));

  /** Is at least one of the entry's targets met, as far as is known at `now`? Drives the number on the toolbar icon. */
  function isReady(item, now = Date.now()) {
    if (!item) return false;
    const targets = targetsOf(item);
    if (item.armed && item.armed.ps && isCurrent(item.psPrice, now) && targets.some((t) => t.platform === "ps")) {
      if (!plusOver(item.armed.ps, Math.floor(now / 86400000))) return true;
      const { amount, orig, pct, currency } = item.psPrice; // the Plus offer is over: does the price for everyone do?
      if (targets.some((t) => meets(t, { platform: "ps", price: amount, orig, pct, currency }) != null)) return true;
    }
    if (num(item.lastCheckedAt) && now - item.lastCheckedAt > FRESH_DAYS * 86400000) return false;
    const reading = { platform: "pc", price: item.lastCheckedPrice, pct: item.lastSavings, currency: "USD" };
    return targets.some((t) => t.platform === "pc" && meets(t, reading) != null);
  }

  /** When was the PlayStation price last read: { code: "never"|"today"|"days"|"failed", days }. */
  function checkStatus(item, now) {
    const seen = num(item.psPrice && item.psPrice.seenAt);
    const days = seen ? Math.max(0, Math.floor(now / 86400000) - Math.floor(seen / 86400000)) : null;
    const c = item.psCheck;
    if (c && c.ok === false && Number(c.at) > (seen || 0)) return { code: "failed", days };
    if (days == null) return { code: "never", days: null };
    return { code: days === 0 ? "today" : "days", days };
  }

  const api = { KINDS, cleanTarget, cleanTargets, targetsOf, upgrade, meets, evaluate, currentUntil, isCurrent, onSale, isReady, checkStatus };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEAlerts = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
