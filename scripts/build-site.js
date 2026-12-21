#!/usr/bin/env node
/*
 * Builds the GitHub Pages site into build/site/ (or the folder given as the first argument).
 *
 *   node scripts/build-site.js [out-dir]
 *
 * Sources:
 *   site/                 the hand-written pages, styles and scripts (English at the root, Hebrew in site/he/)
 *   site/partials/<lang>/ the header and footer every page shares, put in with <!-- include: name -->
 *   docs/PRIVACY.md       the privacy policy  -> privacy-policy.html     (Hebrew: docs/PRIVACY.he.md -> he/privacy-policy.html)
 *   CHANGELOG.md          the version history -> changelog.html          (and he/changelog.html, with the entries in English)
 *   store-assets/, extension/fonts/  the pictures and fonts, copied in here so the site keeps no second copy in git
 *
 * The output is plain static files: no analytics, no trackers, nothing loaded from another server.
 * The stores link to privacy-policy.html, so that name must not change.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "site");
const SITE_URL = "https://drummingbird1.github.io/ps-store-enhancer/";
const REPO_URL = "https://github.com/DrummingBird1/ps-store-enhancer";
const LANGS = ["en", "he"];
const PREFIX = { en: "", he: "he/" };

/* Files the site shows, copied from where they already live (site path -> repository path). */
const COPIES = {
  "assets/icon.png": "store-assets/icon.png",
  "assets/og-image.png": "store-assets/promo/en/marquee-tile-1400x560.png",
  "assets/og-image-he.png": "store-assets/promo/he/marquee-tile-1400x560.png",
  "assets/screenshot-verdict.png": "store-assets/screenshots/en/1-buy-or-wait.png",
  "assets/screenshot-target.png": "store-assets/screenshots/en/2-price-target.png",
  "assets/screenshot-list.png": "store-assets/screenshots/en/3-full-list.png",
  "assets/screenshot-badges.png": "store-assets/screenshots/en/4-search-badges.png",
  "assets/screenshot-verdict-he.png": "store-assets/screenshots/he/1-buy-or-wait.png",
  "assets/he/screenshot-verdict.png": "store-assets/screenshots/he/1-buy-or-wait.png",
  "assets/he/screenshot-target.png": "store-assets/screenshots/he/2-price-target.png",
  "assets/he/screenshot-list.png": "store-assets/screenshots/he/3-full-list.png",
  "assets/he/screenshot-badges.png": "store-assets/screenshots/he/4-search-badges.png"
};
const COPY_DIRS = { fonts: "extension/fonts", "assets/badges": "store-assets/badges" };

/* ── a small Markdown renderer: just what docs/PRIVACY*.md and CHANGELOG.md use ──
 * Everything taken from a source is escaped first (& < > " '), and only then is markup added. The sources' own HTML is
 * not filtered: the few shapes they use are recognised in the escaped text (inline) or matched whole (blocks) and
 * rebuilt from their parts, and anything else is shown as text (inline) or stops the build (blocks). */
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const escapeText = escapeHtml;

/** The inline tags the sources may use, as they read once escaped, and the markup each one becomes. */
const INLINE_TAGS = [
  [escapeHtml('<span class="badge">'), '<span class="badge">'],
  [escapeHtml("</span>"), "</span>"]
];

/** Repository-relative links (README.md, extension/changelog.html) point at the file on GitHub. */
function linkTarget(url) {
  if (/^(?:https?:|mailto:|#)/i.test(url)) return url;
  return `${REPO_URL}/blob/main/${url.replace(/^\.?\//, "")}`;
}

function inline(src) {
  const kept = [];
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  let s = src.replace(/`([^`]+)`/g, (_m, code) => keep(`<code>${escapeText(code)}</code>`));
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, (_m, c) => keep(escapeText(c)));
  s = escapeText(s);
  for (const [escaped, tag] of INLINE_TAGS) s = s.split(escaped).join(keep(tag));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
    const href = linkTarget(unescapeHtml(url));
    const external = /^https?:/i.test(href);
    return `<a href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`;
  });
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)]);
}

const splitRow = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/**
 * Parses Markdown into blocks. Each block may carry a directive from the HTML comment just above it:
 *   <!-- table: label | class -->   <!-- list: checks -->   <!-- p: class -->
 */
function parseBlocks(md) {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let directive = null;
  let i = 0;
  const push = (b) => { if (directive) b.directive = directive; directive = null; blocks.push(b); };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^<!--\s*(table|list|p):\s*(.*?)\s*-->$/.exec(line.trim()))) { directive = { kind: m[1], value: m[2] }; i++; continue; }
    if (line.trim().startsWith("<!--") && line.trim().endsWith("-->")) { i++; continue; } // a comment: not shown
    if ((m = /^(#{1,3})\s+(.*?)(?:\s+\{#([\w-]+)\})?\s*$/.exec(line))) { push({ type: "heading", level: m[1].length, text: m[2], id: m[3] || null }); i++; continue; }
    if (/^-{3,}\s*$/.test(line)) { push({ type: "hr" }); i++; continue; }
    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      push({ type: "table", head: splitRow(rows[0]), rows: rows.slice(2).map(splitRow) });
      continue;
    }
    if (/^[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && (/^[-*] /.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (/^[-*] /.test(lines[i])) items.push(lines[i].slice(2).trim());
        else items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      push({ type: "list", items });
      continue;
    }
    if (line.startsWith("<")) {
      const html = [];
      while (i < lines.length && lines[i].trim() && lines[i].startsWith("<")) html.push(lines[i++]);
      push({ type: "html", html: html.join("\n") });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|[-*] |\||<|-{3,}\s*$)/.test(lines[i])) para.push(lines[i++].trim());
    push({ type: "p", text: para.join(" ") });
  }
  return blocks;
}

const CHECK_ICON = '<span class="icon-tile is-good"><svg class="i" aria-hidden="true"><use href="#i-check"/></svg></span>';

function renderBlock(b, opts = {}) {
  const d = b.directive;
  switch (b.type) {
    case "heading": {
      const id = b.id || (opts.autoIds ? slug(b.text) : null);
      return `<h${b.level}${id ? ` id="${id}"` : ""}>${inline(b.text)}</h${b.level}>`;
    }
    case "hr": return "<hr>";
    case "p": return `<p${d && d.kind === "p" ? ` class="${escapeHtml(d.value)}"` : ""}>${inline(b.text)}</p>`;
    case "list": {
      if (d && d.kind === "list" && d.value === "checks") {
        return `<ul class="no-list">\n${b.items.map((t) => `  <li>${CHECK_ICON}<span>${inline(t)}</span></li>`).join("\n")}\n</ul>`;
      }
      return `<ul>\n${b.items.map((t) => `  <li>${inline(t)}</li>`).join("\n")}\n</ul>`;
    }
    case "table": {
      const [label, cls] = d && d.kind === "table" ? d.value.split("|").map((s) => s.trim()) : ["Table", ""];
      const head = `  <thead><tr>${b.head.map((h) => `<th scope="col">${inline(h)}</th>`).join("")}</tr></thead>`;
      const rows = b.rows.map((r) => `  <tr>${r.map((c, j) => (j === 0 ? `<th scope="row">${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join("")}</tr>`);
      return `<div class="table-wrap glass" role="region" aria-label="${escapeHtml(label)}" tabindex="0">\n<table${cls ? ` class="${escapeHtml(cls)}"` : ""}>\n${head}\n  <tbody>\n${rows.join("\n")}\n  </tbody>\n</table>\n</div>`;
    }
    case "html": return b.html.split("\n").map(htmlLine).join("\n");
    default: throw new Error(`unknown block ${b.type}`);
  }
}

/** Width and height of a PNG, from its header. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 12, 16) !== "IHDR") throw new Error(`${file} is not a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function slug(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

function unescapeHtml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/**
 * The HTML lines CHANGELOG.md uses, each matched whole and rebuilt with its values escaped: a version anchor, a version
 * badge (copied to assets/badges/, given its real height so the page does not jump, loaded lazily) and the line break
 * that ends a version. Any other HTML in a source stops the build, so nothing is passed through unchecked.
 */
function htmlLine(line) {
  let m;
  if ((m = /^<a id="(v[\d-]+)"><\/a>$/.exec(line))) return `<a id="${escapeHtml(m[1])}"></a>`;
  if ((m = /^<img src="store-assets\/badges\/(v[\d-]+\.png)" width="(\d+)" align="right" alt="([^"<>]*)">$/.exec(line))) {
    const [file, width, alt] = [m[1], Number(m[2]), m[3]];
    const [w, h] = pngSize(path.join(ROOT, "store-assets", "badges", file));
    return `<img src="{{base}}assets/badges/${escapeHtml(file)}" width="${width}" height="${Math.round((h * width) / w)}" loading="lazy" decoding="async" align="right" alt="${escapeHtml(alt)}">`;
  }
  if (line === '<br clear="right">') return line;
  throw new Error(`HTML the site build does not know, in a Markdown source: ${line}`);
}

/** The privacy policy: a title, a "Last updated" line, then one <section> per ## heading. */
function renderPolicy(md) {
  const blocks = parseBlocks(md);
  const h1 = blocks.shift();
  if (!h1 || h1.type !== "heading" || h1.level !== 1) throw new Error("the privacy policy must start with a # title");
  const sub = blocks.shift();
  if (!sub || sub.type !== "p") throw new Error('the privacy policy needs its "Last updated" line under the title');
  const sections = [];
  for (const b of blocks) {
    if (b.type === "heading" && b.level === 2) {
      if (!b.id) throw new Error(`the policy heading "${b.text}" has no {#id}: the anchors are linked from outside`);
      sections.push({ id: b.id, title: b.text, blocks: [] });
    } else if (!sections.length) throw new Error("the policy has text before its first ## section");
    else sections[sections.length - 1].blocks.push(b);
  }
  return {
    title: h1.text,
    subtitle: sub.text,
    toc: sections.map((s) => `  <li><a class="chip" href="#${s.id}">${inline(s.title)}</a></li>`).join("\n"),
    body: sections.map((s) => `<section id="${s.id}">\n<h2>${inline(s.title)}</h2>\n${s.blocks.map((b) => renderBlock(b)).join("\n")}\n</section>`).join("\n\n")
  };
}

/** The changelog: everything under the first --- line (the intro above it is for readers of the file). */
function renderChangelog(md) {
  const text = md.replace(/\r\n?/g, "\n");
  const cut = text.indexOf("\n---\n");
  const blocks = parseBlocks(cut >= 0 ? text.slice(cut + 5) : text);
  // a version heading takes the id of its version (v2-4-0), unless an <a id> just above it already has that id
  const ids = new Set();
  for (const b of blocks) if (b.type === "html") for (const m of b.html.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
  for (const b of blocks) {
    if (b.type !== "heading" || b.id) continue;
    const m = /^v(\d+(?:\.\d+)*)/.exec(b.text);
    const id = m ? `v${m[1].replace(/\./g, "-")}` : slug(b.text);
    if (!ids.has(id)) { b.id = id; ids.add(id); } else b.id = "";
  }
  const versions = blocks.filter((b) => b.type === "heading" && b.level === 2).length;
  return { versions, body: blocks.map((b) => renderBlock(b)).join("\n") };
}

/**
 * The Hebrew changelog page opens with the short highlights the extension itself shows in Hebrew
 * (extension/changelog-data.js keys, worded in extension/_locales/he/messages.json); the full notes are in English.
 */
function localHighlights(lang) {
  const data = require(path.join(ROOT, "extension", "changelog-data.js"));
  const messages = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", lang, "messages.json"), "utf8"));
  return data.filter((v) => v.keys && v.keys.length).map((v) => {
    const items = v.keys.map((k) => {
      if (!messages[k]) throw new Error(`changelog highlight ${k} has no ${lang} message`);
      if (/\$\w+\$/.test(messages[k].message)) throw new Error(`changelog highlight ${k} has a placeholder`);
      return `  <li>${escapeText(messages[k].message)}</li>`;
    });
    return `<h2 id="v${v.version.replace(/\./g, "-")}-${lang}">v${v.version}${v.name ? ` — ${escapeText(v.name)}` : ""}</h2>\n<ul>\n${items.join("\n")}\n</ul>`;
  }).join("\n");
}

/* ── pages ── */
function fill(template, vars, where) {
  return template.replace(/\{\{([\w.-]+)\}\}/g, (m, key) => {
    if (!(key in vars)) throw new Error(`${where}: {{${key}}} has no value`);
    return vars[key];
  });
}

function partials(lang) {
  const dir = path.join(SRC, "partials", lang);
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), fs.readFileSync(path.join(dir, f), "utf8")]));
}

/** Puts the shared header/footer into a page and fills its {{variables}}. */
function assemble(html, { lang, page, where }) {
  const parts = partials(lang);
  const other = lang === "en" ? "he" : "en";
  const counterpart = fs.existsSync(path.join(SRC, PREFIX[other], page)) || ["privacy-policy.html", "changelog.html"].includes(page) ? page : "index.html";
  const base = lang === "en" ? "" : "../";
  const vars = {
    base,
    home: page === "index.html" ? "" : "index.html",
    brand: page === "index.html" ? "#top" : "index.html",
    switch: (lang === "en" ? "he/" : "../") + counterpart,
    "url.en": SITE_URL + (page === "index.html" ? "" : page),
    "url.he": SITE_URL + "he/" + (page === "index.html" ? "" : counterpart === page ? page : ""),
    "current.privacy": page === "privacy-policy.html" ? ' aria-current="page"' : "",
    "current.changelog": page === "changelog.html" ? ' aria-current="page"' : ""
  };
  let out = html.replace(/<!--\s*include:\s*([\w-]+)\s*-->/g, (_m, name) => {
    if (!(name in parts)) throw new Error(`${where}: no partial site/partials/${lang}/${name}.html`);
    return parts[name];
  });
  return fill(out, vars, where);
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function build(out = path.join(ROOT, "build", "site")) {
  out = path.resolve(out);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  // 1. the hand-written files, except the partials and templates
  const walk = (dir, rel = "") => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (!rel && ["partials", "templates"].includes(entry.name)) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), r);
      else if (r.endsWith(".html")) {
        const lang = r.startsWith("he/") ? "he" : "en";
        const page = r.replace(/^he\//, "");
        fs.mkdirSync(path.dirname(path.join(out, r)), { recursive: true });
        fs.writeFileSync(path.join(out, r), assemble(fs.readFileSync(path.join(dir, entry.name), "utf8"), { lang, page, where: `site/${r}` }));
      } else copyFile(path.join(dir, entry.name), path.join(out, r));
    }
  };
  walk(SRC);

  // the Hebrew landing page loads ../supporters.js, which reads supporters.json next to the page
  if (fs.existsSync(path.join(out, "he", "index.html"))) copyFile(path.join(SRC, "supporters.json"), path.join(out, "he", "supporters.json"));

  // 2. pictures and fonts from where they already live
  for (const [to, from] of Object.entries(COPIES)) copyFile(path.join(ROOT, from), path.join(out, to));
  for (const [to, from] of Object.entries(COPY_DIRS)) {
    for (const f of fs.readdirSync(path.join(ROOT, from))) copyFile(path.join(ROOT, from, f), path.join(out, to, f));
  }

  // 3. the generated pages
  const changelog = renderChangelog(fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"));
  for (const lang of LANGS) {
    const strings = JSON.parse(fs.readFileSync(path.join(SRC, "templates", `strings.${lang}.json`), "utf8"));
    const docTemplate = fs.readFileSync(path.join(SRC, "templates", "doc.html"), "utf8");
    const mdFile = lang === "en" ? "PRIVACY.md" : `PRIVACY.${lang}.md`;
    const policy = renderPolicy(fs.readFileSync(path.join(ROOT, "docs", mdFile), "utf8"));
    const month = (/(?:Last updated|עודכן לאחרונה):\s*([^·]+?)\s*(?:·|$)/.exec(policy.subtitle) || [])[1] || "";
    const pages = {
      "privacy-policy.html": {
        title: strings["privacy.title"], description: strings["privacy.description"],
        heading: inline(policy.title).replace(/^PS Store Enhancer (—|-) /, 'PS Store <span class="nb">Enhancer $1</span> '),
        icon: "i-lock", subtitle: inline(policy.subtitle), tocLabel: strings["toc.label"],
        toc: policy.toc, body: policy.body, bodyClass: "policy-body",
        end: `${strings["privacy.end"]} · ${month}`
      },
      "changelog.html": {
        title: strings["changelog.title"], description: strings["changelog.description"],
        heading: escapeText(strings["changelog.heading"]), icon: "i-list", subtitle: escapeText(strings["changelog.subtitle"].replace("{n}", changelog.versions)),
        tocLabel: "", toc: "",
        body: lang === "en" ? changelog.body : `<section class="local-highlights">\n${localHighlights(lang)}\n</section>\n<h2 id="full-notes">${escapeText(strings["changelog.full"])}</h2>\n<div lang="en" dir="ltr">\n${changelog.body}\n</div>`,
        bodyClass: "policy-body changelog-body", end: strings["changelog.end"]
      }
    };
    for (const [page, p] of Object.entries(pages)) {
      let html = docTemplate
        .replace("{{toc-block}}", p.toc ? `<nav class="toc glass" aria-label="${escapeHtml(p.tocLabel)}">\n<p class="toc-title">${escapeText(strings["toc.title"])}</p>\n<ul class="chips">\n${p.toc}\n</ul>\n</nav>` : "")
        .replace("{{note-block}}", lang !== "en" && page === "changelog.html" ? `<p class="callout">${escapeText(strings["changelog.note"])}</p>` : "");
      const vars = {
        lang, dir: lang === "he" ? "rtl" : "ltr", title: escapeHtml(p.title), description: escapeHtml(p.description),
        canonical: SITE_URL + PREFIX[lang] + page, og: SITE_URL + (lang === "he" ? "assets/og-image-he.png" : "assets/og-image.png"),
        heading: p.heading, icon: p.icon, subtitle: p.subtitle, bodyClass: p.bodyClass, body: p.body, end: p.end
      };
      for (const [k, v] of Object.entries(strings)) vars[`t.${k}`] = escapeText(v);
      // fill this page's own values first (the policy body may itself contain {{base}}), then the shared ones
      html = html.replace(/\{\{(lang|dir|title|description|canonical|og|heading|icon|subtitle|bodyClass|end|t\.[\w.-]+)\}\}/g, (_m, k) => vars[k]);
      html = html.replace("{{body}}", () => vars.body);
      html = assemble(html, { lang, page, where: `${PREFIX[lang]}${page} (generated)` });
      fs.mkdirSync(path.join(out, PREFIX[lang] || "."), { recursive: true });
      fs.writeFileSync(path.join(out, PREFIX[lang], page), html);
    }
  }
  return out;
}

module.exports = { build, renderPolicy, renderChangelog, parseBlocks, inline, COPIES, COPY_DIRS };

if (require.main === module) {
  const out = build(process.argv[2]);
  console.log(`site built in ${path.relative(ROOT, out) || out}`);
}
