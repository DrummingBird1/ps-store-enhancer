/**
 * Every language the extension speaks has its own full set of store pictures: the five screenshots and the two
 * promo tiles, at the sizes the stores accept. A language added to _locales without its pictures fails here.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LOCALES = fs.readdirSync(path.join(ROOT, "extension", "_locales")).sort();
const SHOTS = ["1-buy-or-wait.png", "2-price-target.png", "3-full-list.png", "4-search-badges.png", "5-pc-comparison.png"];
const TILES = { "small-tile-440x280.png": [440, 280], "marquee-tile-1400x560.png": [1400, 560] };

/** Width and height from a PNG's header, or null when the file is not a PNG. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString("latin1", 1, 4) !== "PNG" || b.toString("latin1", 12, 16) !== "IHDR") return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const dirs = (d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

test("there are 16 languages", () => {
  expect(LOCALES).toHaveLength(16);
});

describe.each(LOCALES)("%s", (lang) => {
  test("has the five screenshots at 1280×800", () => {
    for (const f of SHOTS) {
      const p = path.join(ROOT, "store-assets", "screenshots", lang, f);
      expect([f, fs.existsSync(p)]).toEqual([f, true]);
      expect([f, pngSize(p)]).toEqual([f, [1280, 800]]);
    }
  });

  test("has both promo tiles at their sizes", () => {
    for (const [f, size] of Object.entries(TILES)) {
      const p = path.join(ROOT, "store-assets", "promo", lang, f);
      expect([f, fs.existsSync(p)]).toEqual([f, true]);
      expect([f, pngSize(p)]).toEqual([f, size]);
    }
  });
});

test("no picture folder for a language the extension does not have", () => {
  expect(dirs(path.join(ROOT, "store-assets", "screenshots")).sort()).toEqual(LOCALES);
  expect(dirs(path.join(ROOT, "store-assets", "promo")).filter((d) => d !== "src").sort()).toEqual(LOCALES);
});

test("no two languages share the same picture", () => {
  const seen = new Map();
  for (const lang of LOCALES) {
    for (const f of SHOTS) {
      const key = fs.readFileSync(path.join(ROOT, "store-assets", "screenshots", lang, f)).toString("base64");
      expect([lang, f, seen.get(key)]).toEqual([lang, f, undefined]);
      seen.set(key, `${lang}/${f}`);
    }
  }
});
