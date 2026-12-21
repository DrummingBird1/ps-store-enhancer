/**
 * The built website (scripts/build-site.js) against the extension site rule:
 *  - English pages at the root, Hebrew pages in he/ (right-to-left), each with a switch to the other language;
 *  - privacy-policy.html (the name the stores link to) built from docs/PRIVACY.md, changelog.html from CHANGELOG.md;
 *  - every local link and picture resolves; nothing is loaded from another server, no analytics;
 *  - pictures and fonts are copied in at build time, site/ keeps no copy of them;
 *  - the landing pages link the stores, the Solvaris project page and the donation pages.
 * tests/site.test.js checks the English pages in much more depth (contrast, headings, images, the pinned policy wording).
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const builtSite = require("./support/built-site");
const { renderPolicy, renderChangelog, inline, parseBlocks, COPIES, COPY_DIRS } = require("../scripts/build-site.js");

const REPO = path.join(__dirname, "..");
const OUT = builtSite();
const read = (rel) => fs.readFileSync(path.join(OUT, rel), "utf8");
const doc = (rel) => new JSDOM(read(rel)).window.document;

function walk(dir, rel = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? walk(path.join(dir, e.name), r) : [r];
  });
}
const FILES = walk(OUT);
const HTML = FILES.filter((f) => f.endsWith(".html"));
const PAIRS = ["index.html", "privacy-policy.html", "changelog.html"];
const SOLVARIS = "https://solvaris-website.pages.dev/projects/ps-store-enhancer/";
const DONATE = ["https://ko-fi.com/solvaris1", "https://buymeacoffee.com/solvaris", "https://www.patreon.com/c/Solvaris"];

/** Where a relative URL of page `from` lands inside the built site (null when it leaves it). */
function target(from, url) {
  const clean = url.split("#")[0].split("?")[0];
  if (!clean) return from;
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  return joined.startsWith("..") ? null : joined;
}
const isRemote = (u) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(u);

describe("the pages, in English and Hebrew", () => {
  test.each(PAIRS)("%s exists at the root and in he/", (page) => {
    expect(FILES).toContain(page);
    expect(FILES).toContain(`he/${page}`);
  });

  test.each(HTML.map((f) => [f]))("%s: language and direction", (file) => {
    const html = doc(file).documentElement;
    if (file.startsWith("he/")) {
      expect(html.getAttribute("lang")).toBe("he");
      expect(html.getAttribute("dir")).toBe("rtl");
    } else {
      expect(html.getAttribute("lang")).toBe("en");
      expect(html.getAttribute("dir") || "ltr").toBe("ltr");
    }
  });

  test.each(HTML.map((f) => [f]))("%s: the language switch leads to the page in the other language", (file) => {
    const a = doc(file).querySelector(".site-header a.lang-switch");
    expect(a).not.toBeNull();
    const to = target(file, a.getAttribute("href"));
    expect(FILES).toContain(to);
    expect(to.startsWith("he/")).toBe(!file.startsWith("he/"));
    if (PAIRS.includes(path.posix.basename(file))) expect(path.posix.basename(to)).toBe(path.posix.basename(file));
  });

  test("the stores' privacy address keeps working: privacy-policy.html", () => {
    expect(doc("privacy-policy.html").querySelector("h1").textContent).toMatch(/Privacy Policy/);
  });
});

describe("links and loads", () => {
  test.each(HTML.map((f) => [f]))("%s: every local href and src resolves, and every #anchor exists", (file) => {
    const d = doc(file);
    const bad = [];
    for (const el of d.querySelectorAll("[href], [src], [srcset]")) {
      const urls = [el.getAttribute("href"), el.getAttribute("src"), ...(el.getAttribute("srcset") || "").split(",").map((c) => c.trim().split(/\s+/)[0])].filter(Boolean);
      for (const u of urls) {
        if (isRemote(u)) continue;
        const to = target(file, u);
        if (to === null) { bad.push(`${u} leaves the site`); continue; }
        if (!FILES.includes(to)) { bad.push(`${u} -> ${to} is not in the site`); continue; }
        const hash = u.includes("#") ? u.split("#")[1] : "";
        if (hash && to.endsWith(".html")) {
          const other = to === file ? d : doc(to);
          if (!other.getElementById(decodeURIComponent(hash))) bad.push(`${u}: no #${hash} in ${to}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test.each(HTML.map((f) => [f]))("%s: nothing is loaded from another server", (file) => {
    const d = doc(file);
    const loads = [
      ...[...d.querySelectorAll("script[src], img[src], iframe[src], source[src], video[src], audio[src], embed[src]")].map((e) => e.getAttribute("src")),
      ...[...d.querySelectorAll("link[href]")].filter((l) => !/^(?:alternate|canonical)$/i.test(l.getAttribute("rel") || "")).map((l) => l.getAttribute("href"))
    ];
    expect(loads.filter(isRemote)).toEqual([]);
    const inlineCode = [...d.querySelectorAll("script:not([src]), style")].map((e) => e.textContent).join("\n");
    // inline code may name an address (a store link it builds), but must not load one
    expect(inlineCode).not.toMatch(/(?:fetch|import|importScripts|sendBeacon)\s*\(\s*["'`](?:https?:)?\/\/|@import|url\(\s*["']?(?:https?:)?\/\/|new\s+(?:WebSocket|EventSource)\b/);
  });

  test("no analytics, trackers, external fonts or CDNs anywhere in the built site", () => {
    const text = FILES.filter((f) => /\.(?:html|css|js|json)$/.test(f)).map((f) => read(f)).join("\n");
    expect(text).not.toMatch(/google-analytics|googletagmanager|gtag\(|plausible\.io|matomo\.|clarity\.ms|hotjar|fonts\.googleapis|fonts\.gstatic|cdnjs|jsdelivr|unpkg/i);
    for (const css of FILES.filter((f) => f.endsWith(".css"))) expect(read(css)).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//i);
  });
});

describe("generated from their sources", () => {
  const SOURCES = { en: "docs/PRIVACY.md", he: "docs/PRIVACY.he.md" };
  const prefix = (lang) => (lang === "en" ? "" : "he/");

  test.each(Object.entries(SOURCES))("%s privacy page holds the policy of %s, section by section", (lang, src) => {
    const policy = renderPolicy(fs.readFileSync(path.join(REPO, src), "utf8"));
    expect(read(`${prefix(lang)}privacy-policy.html`)).toContain(policy.body);
  });

  test("the Hebrew policy has the same sections, tables and table rows as the English one", () => {
    const shape = (src) => {
      const blocks = parseBlocks(fs.readFileSync(path.join(REPO, src), "utf8"));
      return blocks.filter((b) => (b.type === "heading" && b.level === 2) || b.type === "table" || b.type === "list").map((b) =>
        b.type === "heading" ? `#${b.id}` : b.type === "table" ? `table ${b.head.length}x${b.rows.length}` : `list ${b.items.length}`
      );
    };
    expect(shape(SOURCES.he)).toEqual(shape(SOURCES.en));
  });

  test.each(["", "he/"])("%schangelog.html holds every version of CHANGELOG.md", (dir) => {
    const md = fs.readFileSync(path.join(REPO, "CHANGELOG.md"), "utf8");
    const { body, versions } = renderChangelog(md);
    expect(versions).toBe((md.match(/^## /gm) || []).length);
    expect(versions).toBeGreaterThan(10);
    expect(read(`${dir}changelog.html`)).toContain(body.replace(/\{\{base\}\}/g, dir ? "../" : ""));
  });

  test("the Hebrew changelog opens with the Hebrew highlights the extension itself shows", () => {
    const data = require("../extension/changelog-data.js");
    const he = JSON.parse(fs.readFileSync(path.join(REPO, "extension/_locales/he/messages.json"), "utf8"));
    const page = doc("he/changelog.html");
    const shown = [...page.querySelectorAll(".local-highlights li")].map((li) => li.textContent);
    const expected = data.filter((v) => v.keys).flatMap((v) => v.keys.map((k) => he[k].message));
    expect(shown).toEqual(expected);
    expect(page.querySelector('[lang="en"][dir="ltr"]')).not.toBeNull(); // the full notes, in English
  });
});

describe("pictures and fonts come from where they live", () => {
  test("site/ holds no picture or font file", () => {
    const own = walk(path.join(REPO, "site")).filter((f) => /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf)$/i.test(f));
    expect(own).toEqual([]);
  });

  test("every copied file is byte for byte its source", () => {
    for (const [to, from] of Object.entries(COPIES)) expect(fs.readFileSync(path.join(OUT, to)).equals(fs.readFileSync(path.join(REPO, from)))).toBe(true);
    for (const [to, from] of Object.entries(COPY_DIRS)) {
      for (const f of fs.readdirSync(path.join(REPO, from))) expect(fs.readFileSync(path.join(OUT, to, f)).equals(fs.readFileSync(path.join(REPO, from, f)))).toBe(true);
    }
  });
});

describe("the landing pages", () => {
  test.each(["index.html", "he/index.html"])("%s links the stores, the Solvaris page and the donation pages", (file) => {
    const hrefs = [...doc(file).querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    expect(hrefs.some((h) => h.startsWith("https://chromewebstore.google.com/detail/"))).toBe(true);
    expect(hrefs.some((h) => h.startsWith("https://addons.mozilla.org/"))).toBe(true);
    expect(hrefs).toContain(SOLVARIS);
    for (const d of DONATE) expect(hrefs).toContain(d);
  });

  test.each(["index.html", "he/index.html"])("%s shows real screenshots", (file) => {
    const shots = [...doc(file).querySelectorAll("main img")].map((i) => i.getAttribute("src")).filter((s) => /screenshot/.test(s));
    expect(shots.length).toBeGreaterThanOrEqual(4);
  });
});

describe("the Markdown renderer", () => {
  test("escapes text, keeps code and the few inline tags the sources use", () => {
    expect(inline("a < b & `x<y>` **bold** *em* <span class=\"badge\">storage</span>")).toBe('a &lt; b &amp; <code>x&lt;y&gt;</code> <strong>bold</strong> <em>em</em> <span class="badge">storage</span>');
  });
  test("shows any other tag as text, quotes and all", () => {
    expect(inline("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(inline('<span class="x" onclick="y">a</span>')).toBe("&lt;span class=&quot;x&quot; onclick=&quot;y&quot;&gt;a</span>");
    expect(inline("<scr<script>ipt>")).not.toMatch(/<script/);
    expect(inline("it's \"quoted\"")).toBe("it&#39;s &quot;quoted&quot;");
  });
  test("a link's address is escaped, and only the HTML lines it knows pass in a block", () => {
    expect(inline('[x](https://e.com/?a=1&b="2")')).toBe('<a href="https://e.com/?a=1&amp;b=&quot;2&quot;" target="_blank" rel="noopener">x</a>');
    expect(() => renderChangelog("intro\n---\n<img src=x onerror=alert(1)>\n")).toThrow(/does not know/);
    expect(() => renderChangelog('intro\n---\n<a id="v1-0-0" onclick="x"></a>\n')).toThrow(/does not know/);
    expect(renderChangelog('intro\n---\n<a id="v1-0-0"></a>\n<br clear="right">\n').body).toBe('<a id="v1-0-0"></a>\n<br clear="right">');
  });
  test("links a repository file to GitHub and opens other sites in a new tab", () => {
    expect(inline("[log](extension/changelog.html)")).toBe('<a href="https://github.com/DrummingBird1/ps-store-enhancer/blob/main/extension/changelog.html" target="_blank" rel="noopener">log</a>');
    expect(inline("[top](#v4-0-0)")).toBe('<a href="#v4-0-0">top</a>');
  });
});
