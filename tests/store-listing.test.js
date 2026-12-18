/**
 * Store descriptions (rule R-AI-39): one file per language of extension/_locales, each with the Solvaris page and
 * site, the privacy policy, support and the three donation links, a "New in" section, and no Markdown, which the
 * Chrome and Edge stores would show as typed.
 */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const LOCALES = fs.readdirSync(path.join(root, "extension", "_locales")).sort();
const DIR = path.join(root, "store-assets", "store-listing");
const version = JSON.parse(fs.readFileSync(path.join(root, "extension", "manifest.json"), "utf8")).version;
const LINKS = [
  "https://solvaris-website.pages.dev/",
  "https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html",
  "https://github.com/DrummingBird1/ps-store-enhancer/issues",
  "https://ko-fi.com/solvaris1",
  "https://buymeacoffee.com/solvaris",
  "https://www.patreon.com/c/Solvaris"
];
const read = (l) => fs.readFileSync(path.join(DIR, `${l}.txt`), "utf8");

test("every language of the extension has a description file, and there are no others", () => {
  expect(LOCALES).toHaveLength(16);
  expect(fs.readdirSync(DIR).filter((f) => f.endsWith(".txt")).map((f) => f.slice(0, -4)).sort()).toEqual(LOCALES);
});

test.each(LOCALES)("%s: every link, a New-in section for this version, privacy, and no Markdown", (l) => {
  const s = read(l);
  for (const u of LINKS) expect(s).toContain(u);
  expect(s).toContain(l === "he" ? "https://solvaris-website.pages.dev/he/projects/ps-store-enhancer/" : "https://solvaris-website.pages.dev/projects/ps-store-enhancer/");
  expect(s).toMatch(new RegExp(`^🆕 .*${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m"));
  expect(s).toMatch(/^🔒 /m);
  expect(s).not.toMatch(/^#{1,6}\s|\*\*|__|\[[^\]]+\]\([^)]+\)|^\s*[-*]\s|`/m);
  expect(s).not.toMatch(/ko-fi\.com\/(?!solvaris1)|C:[\\/]|@gmail/i);
  expect(s.length).toBeLessThan(10000); // Edge's limit, the smallest of the three stores
});

test("the English copy in STORE-LISTING.txt is the same text as en.txt", () => {
  const norm = (x) => x.replace(/\r\n/g, "\n");
  expect(norm(fs.readFileSync(path.join(root, "store-assets", "STORE-LISTING.txt"), "utf8"))).toContain(norm(read("en")).trim());
});
