/**
 * PS Store Enhancer — "buy now or wait", decided by fixed rules over recorded prices. Pure: no storage, no network.
 * It only describes what was recorded. It never predicts a sale.
 *
 * points: [[day, price, orig?, pct?, ends?, plus?], …] sorted by day, today's price included (see data/history.js)
 * The first rule that fits wins. Nothing that praises a price is said below the data threshold (ENOUGH).
 */
(function (root) {
  "use strict";

  const ENOUGH = { days: 30, span: 90 };
  const NEAR = 1.1; // up to 10% above the recorded low still counts as close to it
  const SALE_GAP_DAYS = 14; // discounted days closer than this belong to one sale, even with a full price read in between
  const RECENT_DAYS = 60; // without a crossed-out price, only a drop from a price this recent can be a sale
  const EPS = 0.005;

  const marked = (price, orig) => Number(orig) > price + EPS;

  /** The highest price recorded in the weeks before `day`. */
  const recentHigh = (pts, day) => pts.reduce((m, p) => (p[0] < day && p[0] >= day - RECENT_DAYS ? Math.max(m, p[1]) : m), 0);

  /**
   * How many sales in the last year, today not counted. A discount seen on several days is one sale until a day without
   * it. A drop the store did not mark counts only once the price went back up: one that stayed is the new price.
   * Either way, a sale that starts within SALE_GAP_DAYS of the last discounted day is the same sale.
   */
  function countSales(pts, today) {
    let sales = 0;
    let running = false;
    let last = -Infinity; // the last discounted day
    let drop = null; // an unmarked drop that has not gone back up yet: { price, fresh: is it a new sale, day: last seen }
    for (const p of pts) {
      if (p[0] <= today - 365 || p[0] >= today) continue;
      if (marked(p[1], p[2])) {
        if (!running && p[0] - last > SALE_GAP_DAYS) sales++;
        running = true;
        last = p[0];
        drop = null;
        continue;
      }
      if (drop && p[1] >= drop.price * 1.05) {
        if (drop.fresh) sales++;
        last = drop.day;
        drop = null;
      } else if (drop) drop.day = p[0];
      else if (p[1] <= recentHigh(pts, p[0]) * 0.95) drop = { price: p[1], fresh: p[0] - last > SALE_GAP_DAYS, day: p[0] };
      running = false;
    }
    return sales;
  }

  /** What was recorded, in numbers. `prices` excludes days without a usable price. */
  function facts(points, today) {
    const pts = (points || []).filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && Number(p[1]) > 0 && p[0] <= today);
    if (!pts.length) return null;
    let low = pts[0];
    let high = 0;
    for (const p of pts) {
      if (p[1] <= low[1]) low = p;
      high = Math.max(high, p[1]);
    }
    const days = new Set(pts.map((p) => p[0])).size;
    const span = pts[pts.length - 1][0] - pts[0][0] + 1;
    return { low: low[1], lowDay: low[0], high, recentHigh: recentHigh(pts, today), days, span, sales: countSales(pts, today), enough: days >= ENOUGH.days && span >= ENOUGH.span };
  }

  /**
   * @param {{points: any[], price: number, orig?: number|null, owned?: boolean, target?: {target: object, price: number}|null, today: number}} x
   *   target: the PlayStation target that this price meets (PSEAlerts), if any
   * @returns {{code: "owned"|"target"|"low"|"near"|"sale"|"wait"|"nosale"|"unknown", confidence: "high"|"low",
   *   reasons: {code: string, value?: number, day?: number, days?: number, span?: number, target?: object}[]}|null}
   */
  function decide({ points, price, orig, owned, target, today }) {
    const now = Number(price);
    if (!(now > 0)) return null;
    const f = facts(points, today);
    const reasons = [{ code: "now", value: now }];
    if (target) reasons.push({ code: "target", target: target.target });
    if (f) {
      reasons.push({ code: "low", value: f.low, day: f.lowDay }, { code: "sales", value: f.sales });
      reasons.push({ code: "days", days: f.days, span: f.span });
    }
    const answer = (code) => ({ code, confidence: f && f.enough ? "high" : "low", reasons });

    if (owned) return answer("owned");
    if (target) return answer("target");
    if (!f) return answer("unknown");
    const onSale = marked(now, orig) || now <= f.recentHigh * 0.95;
    if (onSale && f.low < now / NEAR - EPS) return answer("sale");
    if (onSale) return answer(!f.enough ? "unknown" : now <= f.low + EPS ? "low" : "near");
    if (f.sales > 0) return answer("wait");
    return answer(f.enough ? "nosale" : "unknown");
  }

  const api = { ENOUGH, facts, decide };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEVerdict = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
