/**
 * "What's new" after an update (every update, patches too):
 *  - the popup shows a short, translated summary with a button to the what's-new page; once dismissed,
 *    the permanent "What's new" link in the footer stays;
 *  - the what's-new page (changelog.html#whats-new) shows the installed version in the interface
 *    language, grouped into new, changed and fixed, with a link to the full history;
 *  - the popup, Settings and the what's-new page all carry the Solvaris page and the three donation links.
 * The worker side (an update from 3.x opens the tab once, a same-version reload opens nothing) is in
 * v4-security.test.js and sw.test.js.
 */
const fs = require("fs");
const path = require("path");
const { loadExtensionPage, closePages, until } = require("./support/page-env");

afterEach(closePages);

const EXT = path.join(__dirname, "..", "extension");
const he = JSON.parse(fs.readFileSync(path.join(EXT, "_locales", "he", "messages.json"), "utf8"));
const VERSION = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;

const LINKS = [
  "https://solvaris-website.pages.dev/projects/ps-store-enhancer/",
  "https://ko-fi.com/solvaris1",
  "https://buymeacoffee.com/solvaris",
  "https://www.patreon.com/c/Solvaris"
];

async function popup(opts = {}) {
  const page = loadExtensionPage("popup.html", { respond: { PSN_STATUS: () => ({ connected: false }) }, ...opts });
  await until(() => page.$("psnText").textContent !== "...", "the popup to finish starting");
  return page;
}

describe("the popup after an update", () => {
  test("shows the summary of the new version, translated, with a button to the what's-new page", async () => {
    const page = await popup({ sync: { userLanguage: "he" }, local: { pse_changelog_unseen: VERSION } });
    await until(() => page.$("whatsNewCard").style.display === "block", "the summary to show");
    const items = [...page.doc.querySelectorAll("#whatsNewList li")].map((li) => li.textContent);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeLessThanOrEqual(5);
    expect(items[0]).toBe(he.chl_4_0_1.message);
    expect(page.$("whatsNewTitleText").textContent).toContain(VERSION);

    const open = page.$("whatsNewOpen");
    expect(open.tagName).toBe("BUTTON");
    expect(open.textContent).toBe(he.whatsNewOpen.message);
    open.click();
    await until(() => page.calls.tabs.length > 0, "the what's-new page to open");
    expect(page.calls.tabs).toEqual([{ url: "chrome-extension://testextensionid/changelog.html#whats-new" }]);
  });

  test("dismissing hides the summary, marks it seen and moves the focus to the footer's 'What's new', which stays", async () => {
    const page = await popup({ local: { pse_changelog_unseen: VERSION } });
    await until(() => page.$("whatsNewCard").style.display === "block", "the summary to show");
    page.$("whatsNewClose").focus();
    page.$("whatsNewClose").click();
    expect(page.$("whatsNewCard").style.display).toBe("none");
    await until(() => page.calls.sent.some((m) => m && m.type === "CHANGELOG_SEEN"), "CHANGELOG_SEEN to be sent");
    expect(page.doc.activeElement).toBe(page.$("openChangelog"));
  });

  test("opening the what's-new page from the summary also marks it seen", async () => {
    const page = await popup({ local: { pse_changelog_unseen: VERSION } });
    await until(() => page.$("whatsNewCard").style.display === "block", "the summary to show");
    page.$("whatsNewOpen").click();
    await until(() => page.calls.sent.some((m) => m && m.type === "CHANGELOG_SEEN"), "CHANGELOG_SEEN to be sent");
    expect(page.$("whatsNewCard").style.display).toBe("none");
  });

  test("with nothing new, there is no summary", async () => {
    const page = await popup();
    expect(page.$("whatsNewCard").style.display).toBe("none");
  });
});

describe("the what's-new page", () => {
  async function whatsNew(opts = {}) {
    const page = loadExtensionPage("changelog.html", opts);
    await until(() => page.$("wnGroups").children.length > 0, "the what's-new section to fill");
    return page;
  }

  test("shows the installed version, its name, and what is new, changed and fixed, in the interface language", async () => {
    const page = await whatsNew({ sync: { userLanguage: "he" } });
    expect(page.$("wnTitle").textContent).toContain(VERSION);
    expect(page.$("wnTitle").textContent).toContain("Bullseye");
    const heads = [...page.doc.querySelectorAll("#wnGroups h3")].map((h) => h.textContent);
    expect(heads).toEqual([he.wnAdded.message, he.wnChanged.message, he.wnFixed.message]);
    const items = [...page.doc.querySelectorAll("#wnGroups li")].map((li) => li.textContent);
    expect(items).toEqual(expect.arrayContaining([he.chl_4_0_1.message, he.chl_4_0_2.message, he.chl_4_0_3.message, he.chl_4_0_4.message, he.chl_4_0_5.message]));
    // Only the translated section turns right-to-left; the English history below stays English, left to right
    expect(page.$("whats-new").dir).toBe("rtl");
    expect(page.$("whats-new").lang).toBe("he");
    expect(page.doc.documentElement.dir).toBe("ltr");
    expect(page.doc.documentElement.lang).toBe("en");
  });

  test("the address the update opens (?v=<version>) picks that version", async () => {
    const page = await whatsNew({ query: `?v=${VERSION}#whats-new` });
    expect(page.$("wnTitle").textContent).toContain(VERSION);
    expect(page.doc.activeElement).toBe(page.$("whats-new"));
  });

  test("an unknown or hostile ?v= shows the installed version and never the text of the address", async () => {
    const page = await whatsNew({ query: "?v=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E" });
    expect(page.$("wnTitle").textContent).toContain(VERSION);
    expect(page.doc.querySelector("#whats-new img")).toBeNull();
    expect(page.$("whats-new").textContent).not.toContain("onerror");
  });

  test("links to the full history on the same page", async () => {
    const page = await whatsNew();
    const a = page.doc.querySelector('#whats-new a[href="#history"]');
    expect(a).not.toBeNull();
    expect(page.$("history")).not.toBeNull();
  });

  test("the newest entry of the summaries is the version being shipped (a patch must bring its own entry)", () => {
    const vm = require("vm");
    const ctx = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(EXT, "changelog-data.js"), "utf8") + ";self.PSE_CHANGELOG = PSE_CHANGELOG;", ctx);
    const top = ctx.self.PSE_CHANGELOG[0];
    expect(top.version).toBe(VERSION);
    expect(top.highlights.length).toBeGreaterThanOrEqual(3);
    expect(top.highlights.length).toBeLessThanOrEqual(5);
    expect((top.groups || []).length).toBe(top.highlights.length);
    // The page's built-in heading, shown before the script fills it, names the same version
    expect(fs.readFileSync(path.join(EXT, "changelog.html"), "utf8")).toContain(`<h2 id="wnTitle">What's new in v${VERSION}</h2>`);
  });

  test("everything comes from the package: no script or style is loaded from the network", () => {
    const html = fs.readFileSync(path.join(EXT, "changelog.html"), "utf8");
    expect(html).not.toMatch(/<script[^>]+src="https?:/);
    expect(html).not.toMatch(/<link[^>]+href="https?:/);
  });
});

describe("the Solvaris page and the three donation links", () => {
  // Each page is read once its start-up has finished, so nothing is still running when it closes.
  const ready = {
    "popup.html": (p) => p.$("psnText").textContent !== "...",
    "options.html": (p) => p.doc.documentElement.style.getPropertyValue("--nav-h") !== "",
    "changelog.html": (p) => p.$("wnGroups").children.length > 0
  };
  test.each([["popup.html"], ["options.html"], ["changelog.html"]])("%s has all four, as plain links", async (file) => {
    const page = loadExtensionPage(file, { sync: { userLanguage: "en" }, respond: { PSN_STATUS: () => ({ connected: false }) } });
    await until(() => ready[file](page), `${file} to finish starting`);
    const hrefs = [...page.doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    for (const url of LINKS) expect([file, hrefs.includes(url)]).toEqual([file, true]);
    for (const a of page.doc.querySelectorAll("a[href]")) {
      if (!LINKS.includes(a.getAttribute("href"))) continue;
      expect(a.getAttribute("rel")).toContain("noopener"); // no tracking parameters: the address is one of LINKS exactly
    }
  });
});
