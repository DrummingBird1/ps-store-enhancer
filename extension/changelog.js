// changelog.js — applies the user's theme preference to the changelog page.
// Extracted from an inline <script> because Manifest V3's default CSP
// (script-src 'self') blocks inline scripts in extension pages.
(async () => {
  try {
    const r = await chrome.storage.sync.get(["theme"]);
    const mode = r.theme || "auto";
    const resolved =
      mode === "light" || mode === "dark" || mode === "contrast"
        ? mode
        : window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
    if (resolved === "light") document.body.classList.add("theme-light");
    if (resolved === "contrast") document.body.classList.add("theme-contrast");
  } catch {}
})();

// The "What's new" section at the top: the version that was installed, in the interface language,
// grouped into what is new, what changed and what was fixed. The version comes from the address only
// to pick an entry of the shipped list; no text from the address is ever shown.
(async () => {
  try {
    await initI18n();
    localizePage();
    // Only this section is translated: the language and direction go on it, and the history below stays English, left to right
    const lang = PSEi18n.getActiveLang();
    const section = document.getElementById("whats-new");
    section.lang = lang.replace("_", "-");
    section.dir = /^(he|ar)/.test(lang) ? "rtl" : "ltr";
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
    const list = Array.isArray(self.PSE_CHANGELOG) ? self.PSE_CHANGELOG : [];
    const wanted = new URLSearchParams(location.search).get("v");
    const entry = list.find((e) => e.version === wanted) || list.find((e) => e.version === chrome.runtime.getManifest().version) || list[0];
    if (!entry) return;
    const title = t("whatsNewTitle", entry.version);
    const h2 = document.getElementById("wnTitle");
    h2.textContent = title && title !== "whatsNewTitle" ? title : `What's new in v${entry.version}`;
    if (entry.name) {
      // The release name is English: kept apart so it does not mix with the heading's direction
      const name = document.createElement("bdi");
      name.className = "wn-name";
      name.textContent = entry.name;
      h2.append(" · ", name);
    }
    const box = document.getElementById("wnGroups");
    const order = ["added", "changed", "fixed"];
    const label = { added: "wnAdded", changed: "wnChanged", fixed: "wnFixed" };
    const fallback = { added: "New", changed: "Changed", fixed: "Fixed" };
    const text = (i) => {
      const key = entry.keys && entry.keys[i];
      const got = key ? t(key) : "";
      return got && got !== key ? got : entry.highlights[i];
    };
    const groups = entry.groups || entry.highlights.map(() => "added");
    for (const g of order) {
      const idx = groups.map((x, i) => (x === g ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) continue;
      const h = document.createElement("h3");
      const l = t(label[g]);
      h.textContent = l && l !== label[g] ? l : fallback[g];
      const ul = document.createElement("ul");
      for (const i of idx) { const li = document.createElement("li"); li.textContent = text(i); ul.appendChild(li); }
      box.append(h, ul);
    }
    if (location.hash === "#whats-new") document.getElementById("whats-new").focus({ preventScroll: true });
  } catch (e) { console.warn("[PSE] what's new:", e); }
})();
