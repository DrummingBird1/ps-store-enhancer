/** Every icon the manifest names exists at its size; the store pictures have the sizes the dashboards ask for. */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const size = (f) => { const b = fs.readFileSync(path.join(root, f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const manifest = JSON.parse(fs.readFileSync(path.join(root, "extension", "manifest.json"), "utf8"));

test.each([["icons", manifest.icons], ["toolbar button", manifest.action.default_icon]])("%s: each size is a PNG of that size, 16 to 128", (_, set) => {
  expect(Object.keys(set)).toEqual(expect.arrayContaining(["16", "32", "48"]));
  for (const [px, f] of Object.entries(set)) expect(size(path.join("extension", f))).toEqual([Number(px), Number(px)]);
});

test("store and site pictures of the icon", () => {
  expect(size("store-assets/store-icon-128.png")).toEqual([128, 128]);
  expect(size("store-assets/icon.png")).toEqual([128, 128]);
  expect(size("store-assets/edge-logo-300.png")).toEqual([300, 300]);
  // the site uses the same picture as the READMEs: the site build copies it from store-assets/
  expect(require("../scripts/build-site.js").COPIES["assets/icon.png"]).toBe("store-assets/icon.png");
});
