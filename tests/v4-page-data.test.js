/** The data blocks of real store pages: one game across regions, separate editions, trustworthy prices. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const D = require("../extension/store/page-data.js");

const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", "ps-store", `data-${name}.html`), "utf8");
const CALL = "10001130";
const read = (name, p) => D.fromHtml(fixture(name), { path: p }).data;

describe("one game, whatever the store's language and country", () => {
  const pages = [
    ["en-il", "ILS", 319],
    ["de-de", "EUR", 79.99],
    ["ja-jp", "JPY", 9800],
    ["es-cl", "USD", null],
    ["en-no", "NOK", null]
  ];

  test.each(pages)("%s", (locale, currency, price) => {
    const d = read(`concept-${locale}`, `/${locale}/concept/${CALL}`);
    expect(d.conceptId).toBe(CALL);
    expect(d.region).toBe(locale.slice(-2).toUpperCase());
    expect(d.main.currency).toBe(currency);
    expect(d.main.price).toBeGreaterThan(0);
    if (price) expect(d.main.price).toBe(price);
    expect(d.englishName).toBe("Call of Duty: Modern Warfare 4");
  });

  test("a translated edition name comes with its English one", () => {
    const vault = read("concept-ja-jp", `/ja-jp/concept/${CALL}`).editions.find((e) => /VAULT/.test(e.productId));
    expect(vault.name).toContain("秘蔵版");
    expect(vault.englishName).toBe("Call of Duty: Modern Warfare 4 - Vault Edition");
    expect(vault.price).toBe(13200);
  });
});

describe("editions", () => {
  test("each has its own product id and price", () => {
    const d = read("product-en-il-elden-ring", "/en-il/product/EP0700-PPSA04609_00-ELDENRING0000000");
    expect(d.conceptId).toBe("10000333");
    expect(d.productId).toBe("EP0700-PPSA04609_00-ELDENRING0000000");
    const prices = Object.fromEntries(d.editions.filter((e) => e.price).map((e) => [e.productId.slice(-16), e.price]));
    expect(prices).toEqual({ ELDENRING0000000: 239, ELDENRINGSOTEE00: 319, ELDENRINGDX00001: 399, ELDENRINGSOTEPB0: 199 });
  });

  test("a Plus trial is neither a price nor a Plus price", () => {
    const d = read("product-en-il-valheim", "/en-il/product/EP4837-PPSA28824_00-0VALHEIMBASEGAME");
    expect(d.main).toMatchObject({ price: 119, plus: null, currency: "ILS", free: false });
  });

  test("'Included' with Plus is not a price of zero; a free item is free", () => {
    const d = read("product-en-us-god-of-war", "/en-us/product/UP9000-CUSA07408_00-00000000GODOFWAR");
    expect(d.main).toMatchObject({ price: 19.99, plus: null, orig: null });
    expect(d.editions.find((e) => /COMICBOOK/.test(e.productId))).toMatchObject({ price: null, free: true });
  });
});

describe("what it refuses", () => {
  const page = ({ price = {}, concept = {}, id = "EP0001-PPSA00001_00-AAAAAAAAAAAAAAAA" } = {}) =>
    `<script id="env:x">${JSON.stringify({
      args: { productId: id },
      cache: {
        "Concept:77": { name: "Game", ...concept },
        [`Product:${id}`]: { name: "Game", invariantName: "Game", concept: { __ref: "Concept:77" } },
        [`GameCTA:ADD_TO_CART:ADD_TO_CART:${id}-E001`]: {
          price: { basePrice: "ILS 200.00", discountedPrice: "ILS 100.00", basePriceValue: 20000, discountedValue: 10000, currencyCode: "ILS", serviceBranding: ["NONE"], ...price }
        }
      }
    })}</script>`;
  const at = "/en-il/product/EP0001-PPSA00001_00-AAAAAAAAAAAAAAAA";
  const now = Date.UTC(2026, 11, 16);
  const main = (price) => D.fromHtml(page({ price }), { path: at, now }).data.main;

  test("a sale: current price, price before, and an end only in a clear format", () => {
    expect(main({})).toMatchObject({ price: 100, orig: 200, ends: null });
    expect(main({ endTime: String(now + 5 * 86400000) }).ends).toBe(Math.floor(now / 86400000) + 5);
    expect(main({ endTime: "2026-12-20T10:00:00Z" }).ends).toBe(Math.floor(Date.UTC(2026, 11, 20) / 86400000));
    for (const endTime of ["20/12/2026", "soon", 12345, "1999-01-01T00:00:00Z"]) expect(main({ endTime }).ends).toBeNull();
  });

  test("a number that does not match its own text", () => {
    expect(main({ discountedValue: 100 }).price).toBeNull();
    expect(main({ discountedPrice: "Unavailable" }).price).toBeNull();
  });

  test("a Plus member price is kept apart from the price everyone pays", () => {
    expect(main({ serviceBranding: ["PS_PLUS"] })).toMatchObject({ price: null, plus: 100 });
  });

  test("data left over from the previous game", () => {
    expect(D.fromHtml(page(), { path: "/en-il/concept/999" })).toMatchObject({ data: null, reason: "other-page" });
  });

  test("missing, damaged and oversized blocks answer with a reason and never throw", () => {
    expect(D.fromHtml("<p>nothing</p>", { path: at }).reason).toBe("missing");
    expect(D.fromHtml('<script id="env:a">{"cache":</script>', { path: at })).toMatchObject({ data: null, reason: "no-concept", damaged: 1 });
    expect(D.fromHtml(`<script id="env:a">"${"x".repeat(D.MAX_BYTES)}"</script>`, { path: at }).reason).toBe("too-big");
    expect(D.fromHtml(`<script id="env:a">{oops</script>${page()}`, { path: at }).data.conceptId).toBe("77");
  });

  test("owned titles are reported only as some or none", () => {
    const owned = (ownedTitles) => D.fromHtml(page({ concept: { ownedTitles } }), { path: at }).data.ownedTitles;
    expect([owned([]), owned([{ id: "secret" }]), owned(undefined)]).toEqual(["none", "some", null]);
  });
});

test("a document and its HTML give the same answer", () => {
  const html = fixture("concept-de-de");
  const opts = { path: `/de-de/concept/${CALL}`, now: 1 };
  expect(D.fromDocument(new JSDOM(html).window.document, opts)).toEqual(D.fromHtml(html, opts));
});
