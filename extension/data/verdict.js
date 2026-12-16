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
  const SALE_GAP_DAYS = 45; // discounted days further apart than this are two sales, not one seen twice
  const EPS = 0.005;

  /** Was this day's price a discount? The store said so, or it was clearly below a price recorded before it. */
  function discounted(pt, highBefore) {
    return (Number(pt[2]) > 0 && pt[1] < pt[2] - EPS) || (highBefore > 0 && pt[1] <= highBefore * 0.95);
  }

  /** What was recorded, in numbers. `prices` excludes days without a usable price. */
  function facts(points, today) {
    const pts = (points || []).filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && Number(p[1]) > 0 && p[0] <= today);
    if (!pts.length) return null;
    let low = pts[0];
    let high = 0;
    let lastSaleDay = null;
    let sales = 0;
    for (const p of pts) {
      const isSale = discounted(p, high);
      if (p[1] <= low[1]) low = p;
      high = Math.max(high, p[1]);
      if (isSale && p[0] < today && p[0] > today - 365) {
        if (lastSaleDay == null || p[0] - lastSaleDay > SALE_GAP_DAYS) sales++;
        lastSaleDay = p[0];
      }
    }
    const days = new Set(pts.map((p) => p[0])).size;
    const span = pts[pts.length - 1][0] - pts[0][0] + 1;
    return { low: low[1], lowDay: low[0], high, days, span, sales, enough: days >= ENOUGH.days && span >= ENOUGH.span };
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
    const onSale = Number(orig) > now + EPS || now <= f.high * 0.95;
    if (onSale && f.low < now / NEAR - EPS) return answer("sale");
    if (onSale) return answer(!f.enough ? "unknown" : now <= f.low + EPS ? "low" : "near");
    if (f.sales > 0) return answer("wait");
    return answer(f.enough ? "nosale" : "unknown");
  }

  const api = { ENOUGH, facts, decide };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEVerdict = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
