const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const EXT = path.join(ROOT, "extension");
const LOCALES = fs.readdirSync(path.join(EXT, "_locales")).filter((d) => fs.statSync(path.join(EXT, "_locales", d)).isDirectory());
const load = (l) => JSON.parse(fs.readFileSync(path.join(EXT, "_locales", l, "messages.json"), "utf8"));
const en = load("en");
const sources = fs
  .readdirSync(EXT, { recursive: true })
  .map((f) => String(f))
  .filter((f) => /\.(js|html)$/.test(f))
  .map((f) => [f, fs.readFileSync(path.join(EXT, f), "utf8")]);
const allSource = sources.map(([, s]) => s).join("\n");

const TOKEN = /\$([A-Z][A-Z_]*)\$/g;
const tokensOf = (s) => [...String(s).matchAll(TOKEN)].map((m) => m[1]).sort();

describe("locale files", () => {
  test("there are 16 supported languages including the RTL ones", () => {
    expect(LOCALES.sort()).toEqual(["ar", "de", "en", "es", "fr", "he", "it", "ja", "ko", "nl", "pl", "pt_BR", "ru", "tr", "zh_CN", "zh_TW"]);
  });

  test.each(LOCALES)("%s has exactly the English key set", (l) => {
    const keys = Object.keys(load(l));
    expect(keys.filter((k) => !(k in en))).toEqual([]);
    expect(Object.keys(en).filter((k) => !keys.includes(k))).toEqual([]);
  });

  test.each(LOCALES)("%s keeps every placeholder of the English message", (l) => {
    const d = load(l);
    const bad = [];
    for (const [k, v] of Object.entries(en)) {
      if (JSON.stringify(tokensOf(v.message)) !== JSON.stringify(tokensOf(d[k].message))) bad.push(k);
      const phNames = Object.keys(v.placeholders || {}).sort();
      const phNamesL = Object.keys(d[k].placeholders || {}).sort();
      if (JSON.stringify(phNames) !== JSON.stringify(phNamesL)) bad.push(k + " (placeholders block)");
    }
    expect(bad).toEqual([]);
  });

  test.each(LOCALES)("%s points every placeholder at the same argument as English", (l) => {
    // $PRICE$ -> content "$1": a translator swapping two of these would put the price where the percentage belongs
    const d = load(l);
    const bad = [];
    for (const [k, v] of Object.entries(en)) {
      for (const [name, def] of Object.entries(v.placeholders || {})) {
        const mine = d[k].placeholders && d[k].placeholders[name];
        if (!mine || mine.content !== def.content) bad.push(`${k}.${name}: ${mine && mine.content} (English ${def.content})`);
      }
    }
    expect(bad).toEqual([]);
  });

  test.each(LOCALES)("%s: extName and extDesc fit the Chrome Web Store limits", (l) => {
    const d = load(l);
    expect(d.extName.message).toBe("PS Store Enhancer");
    expect(d.extDesc.message.length).toBeLessThanOrEqual(132);
  });

  test.each(LOCALES)("%s has no empty messages", (l) => {
    const d = load(l);
    expect(Object.entries(d).filter(([, v]) => !String(v.message).trim()).map(([k]) => k)).toEqual([]);
  });
});

describe("i18n keys used by the code", () => {
  const used = new Set();
  for (const [, s] of sources) {
    for (const m of s.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)) used.add(m[1]);
    for (const m of s.matchAll(/data-i18n(?:-[a-z]+)?="([A-Za-z0-9_]+)"/g)) used.add(m[1]);
    for (const m of s.matchAll(/getMessage\(\s*"([A-Za-z0-9_]+)"/g)) used.add(m[1]);
  }
  // documentation examples and the "tier_" prefix are not real keys
  for (const k of ["keyName", "keyWithPlaceholder", "tier_"]) used.delete(k);
  // keys reached through variables (kept explicit so a typo here fails the test)
  for (const k of ["quick", "moderate", "demanding", "grind"]) used.add("tier_" + k);
  for (const k of ["Down", "Up", "Flat"]) used.add("insightTrend" + k);
  for (const k of ["Insight", "Compare", "Trophies", "Wishlist"]) used.add("tourStep" + k);
  for (const k of ["PriceInsight", "CrossPlatform", "Trophies"]) used.add("card" + k);

  test("every used key exists in English", () => {
    expect([...used].filter((k) => !(k in en)).sort()).toEqual([]);
  });

  test("no English key is left unused", () => {
    const dynamicPrefix = /^(psnErr|psnWait|chl_|tier_)/;
    const unused = Object.keys(en).filter((k) => {
      if (used.has(k) || dynamicPrefix.test(k)) return false;
      if (["extName", "extDesc", "ctxMenuFind", "genericError", "wishlistPriceDropTitle", "wishlistPriceDropBody", "wishlistPercentDropBody", "wishlistDigestTitle", "wishlistDigestBody"].includes(k)) return false;
      return !allSource.includes(`"${k}"`);
    });
    expect(unused).toEqual([]);
  });

  test("the manifest's __MSG_ keys exist", () => {
    const manifest = fs.readFileSync(path.join(EXT, "manifest.json"), "utf8");
    for (const m of manifest.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) expect(en).toHaveProperty(m[1]);
  });

  test("changelog highlight keys exist in every language", () => {
    const data = require("../extension/changelog-data.js");
    for (const entry of data) {
      expect(entry.keys === undefined || entry.keys.length === entry.highlights.length).toBe(true);
      for (const k of entry.keys || []) for (const l of LOCALES) expect(load(l)).toHaveProperty(k);
    }
  });
});

describe("i18n.js in a manually chosen language", () => {
  const vm = require("vm");
  async function start(lang) {
    const ctx = {
      chrome: {
        storage: { sync: { get: async () => ({ userLanguage: lang }) } },
        runtime: { getURL: (p) => p },
        i18n: { getMessage: () => "native", getUILanguage: () => "en" }
      },
      fetch: async (url) => {
        const l = /_locales\/([^/]+)\//.exec(url)[1];
        return { ok: true, json: async () => load(l) };
      },
      document: { documentElement: {}, querySelectorAll: () => [] },
      console
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(EXT, "i18n.js"), "utf8"), ctx);
    await vm.runInContext("initI18n()", ctx);
    return (key, ...subs) => vm.runInContext("t", ctx)(key, ...subs);
  }

  test("a price that starts with $1-$9 is not rewritten by the next argument ($29.99 stayed 209.99)", async () => {
    const t = await start("en");
    expect(t("psSaleLine", "$29.99", "20")).toBe("Was $29.99 · 20% off");
    expect(t("psSaleLine", "$19.99", "50")).toBe("Was $19.99 · 50% off");
    expect(t("saleSoon", "Steam Autumn Sale", "$2 Nov", "19")).toBe("Steam Autumn Sale usually starts around $2 Nov (in 19 days)");
  });

  test("values with replacement patterns ($&, $1) arrive as they are, and unknown tokens stay", async () => {
    const t = await start("en");
    expect(t("pricePerHourLine", "$&$1")).toBe("≈ $&$1 per hour (cheapest PC price)");
    expect(t("pricePerHourLine")).toBe("≈ $PRICE$ per hour (cheapest PC price)");
  });

  test("psSaleLine in every language: a price that looks like $1 / $2 is not rewritten, and each value lands on its own token", async () => {
    for (const l of LOCALES) {
      const t = await start(l);
      const out = t("psSaleLine", "A$2B", "C$1D");
      expect(out).toContain("A$2B");
      expect(out).toContain("C$1D");
      expect(out).not.toMatch(/\$(ORIGINAL|PCT)\$/);
      expect(out).toBe(expectedMessage(load(l).psSaleLine, ["A$2B", "C$1D"]));
    }
  });

  /**
   * What a message must read as: its text with every $NAME$ (Chrome placeholder) or $1-$9 swapped for the argument it
   * points at, and nothing else touched. Written with split/join so it shares no code with the replacer under test.
   */
  function expectedMessage(def, args) {
    const byName = new Map(Object.entries(def.placeholders || {}).map(([name, p]) => [name.toUpperCase(), Number(String(p.content).slice(1)) - 1]));
    return def.message
      .split(/(\$[A-Za-z_][A-Za-z0-9_]*\$|\$[1-9])/)
      .map((part) => {
        const named = /^\$([A-Za-z_][A-Za-z0-9_]*)\$$/.exec(part);
        const idx = named ? byName.get(named[1].toUpperCase()) : /^\$[1-9]$/.test(part) ? Number(part[1]) - 1 : undefined;
        return idx !== undefined && idx < args.length ? args[idx] : part;
      })
      .join("");
  }

  test.each(LOCALES)("%s: every message with placeholders gets each value verbatim, at the position of its own token", async (l) => {
    const t = await start(l);
    const messages = load(l);
    const wrong = [];
    let checked = 0;
    for (const [key, def] of Object.entries(messages)) {
      if (!def.placeholders) continue;
      const wanted = Math.max(...Object.values(def.placeholders).map((p) => Number(String(p.content).slice(1))));
      // values that reveal their number, and that a second pass or a replacement pattern would corrupt ("$2" inside "$29.99", "$&")
      const args = Array.from({ length: wanted }, (_, i) => "<" + (i + 1) + ">$" + ((i % 9) + 1) + "$&");
      const got = t(key, ...args);
      if (got !== expectedMessage(def, args)) wrong.push(`${key}: ${got}`);
      checked++;
    }
    expect(checked).toBe(Object.values(en).filter((m) => m.placeholders).length); // every message of the English set, none skipped
    expect(wrong).toEqual([]);
  });
});
