/** "Buy now or wait": every rule against recorded histories, and what the worker and the page do with it. */
const V = require("../extension/data/verdict.js");
const { createEnv } = require("./support/sw-env");

const T = 20800;
/** n days ending `ago` days before today, one point every `step` days, at `price` (with `orig` when it is a sale). */
const run = (price, n, { ago = 0, step = 1, orig = null } = {}) => Array.from({ length: n }, (_, i) => [T - ago - (n - 1 - i) * step, price, orig]);
const join = (...runs) => runs.flat().sort((a, b) => a[0] - b[0]);
const full = join(run(289, 40, { step: 3, ago: 1 }));
const target = { target: { platform: "ps", kind: "price", value: 150 }, price: 144 };

const TABLE = [
  // [what, points, price, orig, more, code]
  ["nothing recorded", [], 289, null, {}, "unknown"],
  ["one day, full price", run(289, 1), 289, null, {}, "unknown"],
  ["one day, on sale", run(144, 1, { orig: 289 }), 144, 289, {}, "unknown"],
  ["29 days over 90, at the low", join(run(289, 28, { step: 4, ago: 1 }), run(144, 1, { orig: 289 })), 144, 289, {}, "unknown"],
  ["30 days over 89, at the low", join([[T - 88, 289]], run(289, 28, { ago: 1 }), run(144, 1, { orig: 289 })), 144, 289, {}, "unknown"],
  ["30 days over 90, at the low", join([[T - 89, 289]], run(289, 28, { ago: 1 }), run(144, 1, { orig: 289 })), 144, 289, {}, "low"],
  ["a new low", join(full, run(200, 5, { ago: 60, orig: 289 }), run(144, 1, { orig: 289 })), 144, 289, {}, "low"],
  ["the same low again", join(full, run(144, 5, { ago: 60, orig: 289 }), run(144, 1, { orig: 289 })), 144, 289, {}, "low"],
  ["5% above the low", join(full, run(144, 5, { ago: 60, orig: 289 }), run(151, 1, { orig: 289 })), 151, 289, {}, "near"],
  ["10% above the low", join(full, run(100, 5, { ago: 60, orig: 289 }), run(110, 1, { orig: 289 })), 110, 289, {}, "near"],
  ["12% above the low", join(full, run(100, 5, { ago: 60, orig: 289 }), run(112, 1, { orig: 289 })), 112, 289, {}, "sale"],
  ["on sale, was much cheaper", join(full, run(100, 5, { ago: 60, orig: 289 }), run(200, 1, { orig: 289 })), 200, 289, {}, "sale"],
  ["cheaper before, little data: a fact, so it is said", join(run(100, 2, { ago: 20, orig: 289 }), run(200, 1, { orig: 289 })), 200, 289, {}, "sale"],
  ["near the low, little data", join(run(144, 2, { ago: 20, orig: 289 }), run(150, 1, { orig: 289 })), 150, 289, {}, "unknown"],
  ["full price, a sale half a year ago", join(full, run(144, 5, { ago: 180, orig: 289 })), 289, null, {}, "wait"],
  ["full price, a sale last month, little data", join(run(144, 3, { ago: 30, orig: 289 }), run(289, 2)), 289, null, {}, "wait"],
  ["full price, the only sale was over a year ago", join(full, run(144, 5, { ago: 400, orig: 289 })), 289, null, {}, "nosale"],
  ["full price, never on sale", full, 289, null, {}, "nosale"],
  ["the price it always has is not a low", run(289, 100), 289, null, {}, "nosale"],
  ["a drop the store did not mark as a sale", join(full, run(144, 1)), 144, null, {}, "low"],
  ["a 2% dip is not a sale", join(full, run(284, 1)), 284, null, {}, "nosale"],
  ["owned beats everything", join(full, run(144, 1, { orig: 289 })), 144, 289, { owned: true, target }, "owned"],
  ["a target beats the low", join(full, run(144, 1, { orig: 289 })), 144, 289, { target }, "target"],
  ["a target needs no history", run(144, 1, { orig: 289 }), 144, 289, { target }, "target"],
  ["days in the future are ignored", join(full, [[T + 5, 10, 289]]), 289, null, {}, "nosale"]
];

describe("rules", () => {
  test("the table has 25 histories and reaches every verdict", () => {
    expect(TABLE).toHaveLength(25);
    expect([...new Set(TABLE.map((x) => x[5]))].sort()).toEqual(["low", "near", "nosale", "owned", "sale", "target", "unknown", "wait"]);
  });

  test.each(TABLE)("%s", (_, points, price, orig, more, code) => {
    const v = V.decide({ points, price, orig, today: T, ...more });
    expect(v.code).toBe(code);
    expect(v.reasons[0]).toEqual({ code: "now", value: price });
    // no praise below the threshold, whatever the history
    if (["low", "near"].includes(v.code)) expect(v.confidence).toBe("high");
  });

  test("two sales far apart count as two, a long one as one", () => {
    expect(V.facts(join(full, run(144, 14, { ago: 200, orig: 289 }), run(144, 14, { ago: 60, orig: 289 })), T).sales).toBe(2);
    expect(V.facts(join(full, run(144, 30, { ago: 60, orig: 289 })), T).sales).toBe(1);
  });

  test("no price, no verdict", () => expect(V.decide({ points: full, price: 0, today: T })).toBe(null));
});

const ID = "EP9000-PPSA08338_00-MARVELSPIDERMAN2";
const DLX = "EP9000-PPSA08338_00-SPIDERMAN2DELUXE";
const ref = { region: "IL", locale: "en-il", conceptId: "10002456", productId: ID, englishName: "Spider", productIds: [ID, DLX] };

describe("worker", () => {
  const see = (env, amount, more = {}) => env.sendFromStore({ type: "RECORD_PS_PRICE", gameName: "Spider", game: ref, amount, currency: "ILS", ...more });
  const ask = (env) => env.sendFromStore({ type: "PS_PRICE_HISTORY", gameName: "Spider", game: ref, currency: "ILS" });

  test("owned, target, and each edition's own lowest price", async () => {
    const env = createEnv().loadServiceWorker();
    const editions = (amount) => [{ productId: DLX, name: "Spider Deluxe", amount }];
    await see(env, 289, { editions: editions(389) });
    expect((await ask(env)).verdict.code).toBe("unknown");
    env.advanceDays(1);
    await see(env, 144, { orig: 289, editions: editions(200) });
    expect((await ask(env)).editionLows).toEqual({ [ID]: 144, [DLX]: 200 });
    await env.sendFromStore({ type: "ADD_WISHLIST", gameName: "Spider", game: ref });
    await env.sendFromStore({ type: "SET_WISHLIST_TARGET", gameName: "Spider", game: ref, targets: [{ platform: "ps", kind: "price", value: 150, currency: "ILS", region: "IL" }] });
    expect((await ask(env)).verdict.code).toBe("target");
    await env.sendFromStore({ type: "ADD_MANUAL_OWNED", gameName: "Spider" });
    expect((await ask(env)).verdict.code).toBe("owned");
  });

  test("one badge per tile, the most useful one, and no request for it", async () => {
    const env = createEnv({ local: { manual_owned: ["Journey"], wishlist: [{ name: "Hades", targets: [] }, { name: "Celeste", targets: [{ platform: "ps", kind: "price", value: 50, currency: "ILS" }] }] } }).loadServiceWorker();
    const r = await env.sendFromStore({
      type: "TILE_BADGES", region: "IL", locale: "en-il",
      items: [["Journey", 60], ["Hades", 90], ["Celeste", 49], ["Celeste", 51], ["Unknown", 10], ["", null]].map(([gameName, amount]) => ({ gameName, amount, currency: "ILS" }))
    });
    expect(r.badges).toEqual(["owned", "wish", "target", "wish", null, null]);
    expect(env.fetchLog).toEqual([]);
  });
});
