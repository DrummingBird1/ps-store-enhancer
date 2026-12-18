/** PS Store Enhancer — a recorded price series as a small step graph (the price holds until the next recorded change). */
(function (root) {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";

  /**
   * @param {{doc: Document, points: any[][], money: (n: number) => string, date: (day: number) => string, label: string}} o
   *   points: [[day, price, …], …] sorted by day
   */
  function draw({ doc, points, money, date, label }) {
    const el = (tag, attrs, text) => {
      const n = doc.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      if (text != null) n.textContent = text;
      return n;
    };
    const W = 640, H = 170, L = 8, R = 8, T = 24, B = 26;
    const first = points[0][0], last = points[points.length - 1][0];
    const prices = points.map((p) => p[1]);
    const min = Math.min(...prices), max = Math.max(...prices);
    const x = (d) => (last === first ? W / 2 : L + ((d - first) / (last - first)) * (W - L - R));
    const y = (v) => (max === min ? (T + H - B) / 2 : T + (1 - (v - min) / (max - min)) * (H - T - B));
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "graph", role: "img", "aria-label": `${label}: ${money(prices[prices.length - 1])} · ${money(min)}–${money(max)} · ${date(first)} – ${date(last)}`, direction: "ltr" });
    for (const v of max === min ? [min] : [max, min]) {
      svg.append(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "graph-rule" }), el("text", { x: L, y: y(v) - 5, class: "graph-text" }, money(v)));
    }
    const path = points.map((p, i) => (i ? `H${x(p[0]).toFixed(1)}V${y(p[1]).toFixed(1)}` : `M${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`)).join("");
    svg.append(el("path", { d: path, class: "graph-line" }));
    // A dot where the price changed, so a long flat stretch stays one line
    points.forEach((p, i) => {
      if (i && i < points.length - 1 && points[i - 1][1] === p[1]) return;
      const dot = el("circle", { cx: x(p[0]).toFixed(1), cy: y(p[1]).toFixed(1), r: p[1] === min ? 4.5 : 3, class: p[1] === min ? "graph-low" : "graph-dot" });
      dot.append(el("title", {}, `${date(p[0])}: ${money(p[1])}`));
      svg.append(dot);
    });
    svg.append(el("text", { x: L, y: H - 6, class: "graph-text" }, date(first)));
    if (last !== first) svg.append(el("text", { x: W - R, y: H - 6, class: "graph-text", "text-anchor": "end" }, date(last)));
    return svg;
  }

  const api = { draw };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEPriceGraph = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
