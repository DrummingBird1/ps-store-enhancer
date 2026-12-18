/** Every page of the extension has a title, which screen readers announce (axe: document-title). */
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "extension");

test.each(fs.readdirSync(dir).filter((f) => f.endsWith(".html")))("%s has a non-empty <title>", (f) => {
  const html = fs.readFileSync(path.join(dir, f), "utf8");
  expect(html).toMatch(/<title>[^<\s][^<]*<\/title>/);
});
