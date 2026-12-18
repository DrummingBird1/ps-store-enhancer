/**
 * PS Store Enhancer — Content Script
 *
 * Injects the price-insight, cross-platform and trophy cards, review-score badges, owned/wishlist
 * buttons, search filters and live search suggestions on store.playstation.com. All data comes
 * from the service worker (see .github/MESSAGING.md); this file only renders it.
 */
(() => {
  "use strict";

  const { escapeHtml, sanitizeUrl, buildStoreSearchUrl } = PSEHelpers;

  // What the page looks like is PSEStore's job (store-adapter.js); these only say what to wait for.
  const SEL = {
    titleFallbacks: ['[data-qa="mfe-game-title#name"]', 'h1[class*="psw-t-title"]', "main h1"],
    buyBox: ['[data-qa="mfeCtaMain"]'],
    grid: ['[data-qa="search-results-grid"]', "ul.psw-grid-list", "main"]
  };

  // The skeleton each card places while it loads, removed if its feature fails.
  const FEATURE_SKELETON = {
    priceInsight: ".pse-skeleton.pse-price-insight",
    crossPlatform: ".pse-skeleton.pse-xplatform",
    trophies: ".pse-skeleton.pse-trophy-box"
  };

  const BADGE_COLORS = { green: "#6dc849", yellow: "#f5c518", red: "#ff4040" };

  /* Inline icons for the injected cards: one stroke style (.pse-ico in styles.css), no emoji. */
  const ICON_PATHS = {
    compare: "M7 7h11l-3-3M17 17H6l3 3",
    pulse: "M3 12h4l2-6 4 12 2-6h6",
    trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3",
    check: "M5 12.5l4.2 4.2L19 7",
    x: "M6 6l12 12M18 6L6 18",
    gift: "M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-4-6-3-5 0M12 7c2-4 6-3 5 0",
    calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
    image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01",
    star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
    plus: "M12 5v14M5 12h14",
    coin: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v8M9.6 10c0-.9 1-1.5 2.4-1.5s2.4.6 2.4 1.5-1 1.4-2.4 1.7-2.4.8-2.4 1.8 1 1.6 2.4 1.6 2.4-.6 2.4-1.5",
    target: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    gem: "M6 4h12l3 5-9 11L3 9zM3 9h18M9 4l-1 5 4 11M15 4l1 5-4 11",
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"
  };
  const ic = (name) => `<svg class="pse-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON_PATHS[name]}"/></svg>`;

  /* A small monogram badge per store (no logos, no emoji). White letters: every colour here, and the
     fallback lightness for stores not listed, keeps at least 4.5:1 against white (tests/cards-contrast.test.js). */
  const STORE_COLORS = {
    "Steam": "#3b5a9a", "Epic Games Store": "#4a4f5c", "GOG": "#7b4fb0", "Humble Store": "#b3502f",
    "Origin / EA App": "#c4402f", "Ubisoft Store": "#2d76bc", "GreenManGaming": "#2b8348", "Fanatical": "#c93a3a"
  };
  function storeBadge(name) {
    const color = STORE_COLORS[name] || `hsl(${[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 38% 34%)`;
    const words = name.split(/[\s/]+/).filter(Boolean);
    const caps = (words[0] || "").match(/[A-Z]/g) || [];
    const letters = (words.length > 1 ? words.map((w) => w[0]).join("") : caps.length > 1 ? caps.join("") : (words[0] || "?").slice(0, 2)).slice(0, 2).toUpperCase();
    return `<span class="pse-xp-badge" style="--c:${color}" aria-hidden="true">${escapeHtml(letters)}</span>`;
  }
  const DEFAULT_ORDER = ["priceInsight", "crossPlatform", "trophies"];
  const RTL_LANGS = ["he", "ar"];

  const DEFAULTS = {
    hideAddons: false, hideDlc: false, hideOwned: false,
    pspricesRegion: "", displayCurrency: "USD", theme: "auto",
    enableMetacritic: true, enablePriceHistory: true, enableTrophies: true, tileBadges: true, pcPrices: true,
    enableCrossPlatform: true, enableWishlist: true, enableSearchAutocomplete: true,
    enableSearchShortcut: true, enableTrophyRarity: false,
    cardsCollapsed: false, cardOrder: DEFAULT_ORDER, cardsHidden: [], regionAutoSet: false,
    currencyAutoSet: false
  };

  let settings = { ...DEFAULTS };
  let collapsedMap = {};
  let lastProcessedUrl = "";
  let psRecorded = Promise.resolve(); // resolves once this page's PS price has been written
  let pageToken = 0; // bumps on every page (re)process so late async results can be dropped
  let quietToken = -1; // the pageToken of a re-injection pass, which must not announce again
  let urlDebounceTimer = null;
  let gridObserver = null;
  let gridFilterTimer = null;
  let sparklineIdCounter = 0;
  let trophyDbPromise = null;

  function activeDir() {
    try {
      const lang = PSEi18n?.getActiveLang ? PSEi18n.getActiveLang() : "en";
      return RTL_LANGS.some((rl) => lang.startsWith(rl)) ? "rtl" : "ltr";
    } catch {
      return "ltr";
    }
  }

  /* ──── messaging with a short in-page cache (rapid re-renders don't re-ask the worker) ──── */
  const msgCache = new Map();
  function ask(type, payload = {}, ttl = 0) {
    const key = ttl ? type + JSON.stringify(payload) : null;
    if (key) {
      const hit = msgCache.get(key);
      if (hit && Date.now() - hit.t < ttl) return hit.p;
    }
    const p = Promise.resolve()
      .then(() => chrome.runtime.sendMessage({ type, ...payload }))
      .catch(() => undefined);
    if (key) msgCache.set(key, { t: Date.now(), p });
    return p;
  }

  /* ──── feature isolation: a broken lookup switches off only its own feature ──── */
  const featureHealth = new Map(); // feature -> { ok, error?, at }
  function diagLog(event, details) {
    ask("DIAG_LOG", { source: "content", event, details });
  }
  function reportFeatureFailure(feature, err) {
    const message = String((err && err.message) || err || "unknown").slice(0, 160);
    featureHealth.set(feature, { ok: false, error: message, at: Date.now() });
    const skeleton = FEATURE_SKELETON[feature];
    if (skeleton) document.querySelectorAll(skeleton).forEach((n) => n.remove());
    diagLog("feature-failed", { feature, message, region: PSEStore.regionFromPath(location.pathname) });
  }
  /** Run one feature; whatever it throws stays inside it and is written to the diagnostics log. */
  function isolate(feature, fn) {
    return Promise.resolve()
      .then(fn)
      .then((v) => {
        if (!featureHealth.has(feature)) featureHealth.set(feature, { ok: true, at: Date.now() });
        return v;
      })
      .catch((err) => reportFeatureFailure(feature, err));
  }

  /* ──── the few things kept in storage.local (which only the worker can read) ──── */
  let pageState = { collapsed: {}, tourPending: false, changelogUnseen: null, rate: {} };
  async function loadPageState() {
    const r = await ask("GET_PAGE_STATE");
    if (r && r.collapsed) pageState = r;
    collapsedMap = pageState.collapsed || {};
  }

  // The worker says so when the owned list or the wishlist changed (in Settings, or on another tab)
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "PSE_DATA_CHANGED") return false;
    msgCache.clear();
    if (isSearchOrBrowsePage(location.href)) isolate("searchFilters", applySearchFilters);
    return false;
  });

  // "Check this page" (popup / settings) asks the page to run every lookup and report which worked.
  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (!msg || msg.type !== "PSE_CHECK_PAGE") return false;
    try {
      const result = PSEStore.selfCheck(document, location, pageData());
      result.features = [...featureHealth].map(([feature, h]) => ({ feature, ok: h.ok, error: h.error || null }));
      respond({ ok: true, result });
    } catch (err) {
      respond({ ok: false, error: String((err && err.message) || err) });
    }
    return false;
  });

  // "Add games from this page" (popup): the games of the list that is open, as the page shows them
  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (!msg || msg.type !== "PSE_PAGE_GAMES") return false;
    const hint = PSEHelpers.currencyFromStorePath(location.pathname);
    const game = isProductPage(location.href) ? pageGame() : null;
    const tiles = game ? [] : PSEStore.readTiles(document, { hint }).filter((x) => {
      const kind = PSEStore.classifyTile(x);
      return x.name && !kind.dlc && !kind.addon;
    });
    respond({
      ok: true,
      games: game
        ? [{ name: getGameTitle(), ...game, storeUrl: location.origin + location.pathname }]
        : tiles.map((x) => ({ name: x.name, storeUrl: x.href ? new URL(x.href, location.origin).href : null, amount: x.price, currency: x.currency, orig: x.original }))
    });
    return false;
  });

  /* ──── init ──── */
  async function init() {
    await initI18n();
    await Promise.all([loadSettings(), loadPageState()]);
    autoDetectRegion();
    ensureRates();
    observePageChanges();
    processCurrentPage();
    initSearchAutocomplete();
    initChangelogBanner();
  }

  // Re-init i18n when language changes
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "sync" && changes.userLanguage) {
      await initI18n();
      lastProcessedUrl = "";
      processCurrentPage();
    }
  });

  async function loadSettings() {
    try {
      const result = await chrome.storage.sync.get(Object.keys(DEFAULTS));
      settings = { ...DEFAULTS };
      for (const k of Object.keys(DEFAULTS)) if (result[k] !== undefined) settings[k] = result[k];
      const order = Array.isArray(settings.cardOrder) ? settings.cardOrder.filter((k) => DEFAULT_ORDER.includes(k)) : [];
      for (const k of DEFAULT_ORDER) if (!order.includes(k)) order.push(k);
      settings.cardOrder = order;
      // "Compare with PC prices" off: nothing that needs CheapShark is shown
      if (!settings.pcPrices) settings.enableMetacritic = settings.enableCrossPlatform = settings.enableSearchAutocomplete = false;
      if (!Array.isArray(settings.cardsHidden)) settings.cardsHidden = [];
    } catch {
      settings = { ...DEFAULTS };
    }
  }

  /* ──── Auto-detect PS Store region (and a matching display currency) from the URL ──── */
  // The regions the "more price history" link can open (the list in Settings)
  const LINK_REGIONS = ["IL", "US", "GB", "DE", "FR", "JP", "AU", "CA", "BR", "TR", "SA", "AE"];
  function autoDetectRegion() {
    const region = PSEHelpers.regionFromStorePath(location.pathname);
    const currency = PSEHelpers.currencyFromStorePath(location.pathname);
    if (!region || !currency) return;
    const patch = {};
    if (!settings.regionAutoSet && LINK_REGIONS.includes(region)) {
      patch.pspricesRegion = region;
      patch.regionAutoSet = true;
    }
    // Only ever fill the currency in once, and only if the user never changed it themselves.
    if (!settings.currencyAutoSet && settings.displayCurrency === "USD") {
      patch.displayCurrency = currency;
      patch.currencyAutoSet = true;
    } else if (!settings.currencyAutoSet) {
      patch.currencyAutoSet = true;
    }
    if (Object.keys(patch).length) chrome.storage.sync.set(patch).catch(() => {});
  }

  /* ──── Theme resolution ──── */
  function resolvedTheme() {
    if (settings.theme === "light") return "light";
    if (settings.theme === "dark") return "dark";
    if (settings.theme === "contrast") return "contrast";
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  /** Every injected element carries its theme (set where it is created); this re-stamps the ones already on the page. */
  function restampTheme() {
    const theme = resolvedTheme();
    document.querySelectorAll(".pse-injected[data-pse-theme]").forEach((el) => { el.dataset.pseTheme = theme; });
  }

  /* ──── Currency formatting / conversion cache ──── */
  let exchangeRates = { USD: 1 }; // base USD → others
  async function ensureRates() {
    const cur = settings.displayCurrency || "USD";
    if (cur === "USD" || exchangeRates[cur] != null) return;
    const r = await ask("GET_RATES", { target: cur });
    if (r?.ok && r.rates) exchangeRates = { ...exchangeRates, ...r.rates };
  }
  // Numbers and dates follow the language of the messages actually shown (PSEi18n.getActiveLang: the chosen
  // language, or the shipped one closest to the browser's, else English), not the browser's raw language: an
  // English UI in a Hebrew browser must not get Hebrew month names or RTL marks around prices, and a Swedish
  // browser (English messages) must not get a Swedish countdown inside an English sentence.
  function uiLocale() {
    try {
      return PSEi18n.getActiveLang().replace("_", "-");
    } catch {
      return undefined;
    }
  }
  function formatPrice(usd) {
    const cur = settings.displayCurrency || "USD";
    return PSEHelpers.formatMoney(usd, cur, exchangeRates[cur], uiLocale());
  }
  function formatMonth(ms) {
    try {
      return new Date(ms).toLocaleDateString(uiLocale(), { year: "numeric", month: "short" });
    } catch {
      return "";
    }
  }

  /* ──── Screen-reader announcements ──── */
  function announce(text) {
    if (quietToken === pageToken) return; // a re-injection pass: the first pass already said it
    let live = document.getElementById("pse-live");
    if (!live) {
      live = document.createElement("div");
      live.id = "pse-live";
      live.className = "pse-injected pse-sr-only";
      live.setAttribute("aria-live", "polite");
      live.setAttribute("role", "status");
      document.body.appendChild(live);
    }
    live.textContent = "";
    setTimeout(() => (live.textContent = text), 50);
  }

  /* ──── SPA watcher: URL checks (plus the injected-blocks watcher below, which only ever looks at `isConnected`) ──── */
  function observePageChanges() {
    let currentUrl = location.href;
    const check = () => {
      if (location.href === currentUrl) return;
      currentUrl = location.href;
      lastProcessedUrl = "";
      clearTimeout(urlDebounceTimer);
      urlDebounceTimer = setTimeout(processCurrentPage, 900);
    };
    if (window.navigation && typeof window.navigation.addEventListener === "function") {
      window.navigation.addEventListener("navigatesuccess", check);
    }
    window.addEventListener("popstate", check);
    window.addEventListener("hashchange", check);
    setInterval(check, 1000); // one string comparison per second — the safety net for pushState

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync") {
        loadSettings().then(() => {
          // The popup / Settings theme switch applies to the cards already on this tab, not only to new ones
          if (changes.theme) restampTheme();
          if (isSearchOrBrowsePage(location.href)) isolate("searchFilters", applySearchFilters);
        });
      }
    });
    // "Auto" follows the operating system: a light/dark switch while the page is open re-themes it too
    try {
      const scheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)");
      if (scheme && scheme.addEventListener) scheme.addEventListener("change", restampTheme);
    } catch { /* no matchMedia */ }
  }

  /* The store re-renders its own tree some seconds after load (for example when the signed-in state
     arrives) and that removes what was injected into it: the children of one container, the container
     itself, or an ancestor. When any of our blocks is no longer in the document, the blocks that live in the
     store's tree are taken out (what is left of them) and built again (data comes from the worker's cache),
     a few times per page at most. The body-level notices (tour, What's-new banner, review nudge) are not
     the store's to remove and that pass never touches them, nor repeats their first-view side effects. */
  const OUR_BLOCKS = ".pse-injected.pse-card, .pse-injected.pse-wishlist-btn-wrap, .pse-injected.pse-owned-btn-wrap, .pse-injected.pse-mc-link";
  // Everything a product-page pass puts into the store's own tree, and so everything the store can remove.
  const PAGE_BOUND = `${OUR_BLOCKS}, .pse-injected.pse-skeleton, .pse-injected.pse-scores, .pse-injected.pse-inline-notice`;
  const PAGE_FEATURES = ["reviewScores", ...DEFAULT_ORDER, "ownedButton", "wishlistButton"];
  const REINJECT_CHECK_MS = 200; // the page may mutate constantly: look at our blocks at most this often
  const REINJECT_DELAY_MS = 400; // let the store finish its re-render before building again
  const REINJECT_BUDGET = 3;
  let reinjectsLeft = REINJECT_BUDGET;
  let reinjectUrl = "";
  let injectedWatcher = null;
  let placed = []; // the buttons and scores of this pass: unlike a card, they do not put themselves back

  function stopWatchingInjected() {
    if (injectedWatcher) { injectedWatcher.stop(); injectedWatcher = null; }
  }

  function watchInjected(token) {
    stopWatchingInjected();
    const blocks = [...document.querySelectorAll(OUR_BLOCKS)];
    const gone = () => {
      // The address already changed (the store's own navigation took our blocks along): the new page's pass owns it
      if (token !== pageToken || lastProcessedUrl !== location.href) return;
      if (reinjectsLeft-- <= 0) return;
      diagLog("store-removed-injected", { left: reinjectsLeft });
      setTimeout(() => reinjectPage(token), REINJECT_DELAY_MS);
    };
    // The store may also have drawn its page again while the cards were loading
    if (!blocks.length || placed.some((el) => !el.isConnected)) { gone(); return; }
    // Page-wide, but the callback only arms a timer; the check itself is `isConnected` on a handful of nodes.
    let timer = null;
    const mo = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (token !== pageToken) { stopWatchingInjected(); return; }
        if (blocks.every((el) => el.isConnected)) return;
        stopWatchingInjected();
        gone();
      }, REINJECT_CHECK_MS);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    injectedWatcher = { stop: () => { mo.disconnect(); clearTimeout(timer); } };
  }

  /** Build the store-tree blocks again after the store removed some or all of them. */
  function reinjectPage(token) {
    // Another page (or a language change) took over while we waited: its own pass owns the page now
    if (token !== pageToken || lastProcessedUrl !== location.href || !isProductPage(location.href)) return;
    pageToken++;
    quietToken = pageToken;
    stopWatchingInjected();
    for (const f of PAGE_FEATURES) featureHealth.delete(f); // these run again; the others keep their report
    document.querySelectorAll(PAGE_BOUND).forEach((el) => el.remove());
    runProductPass(pageToken, true);
  }

  /* ──── page processor ──── */
  function processCurrentPage() {
    const url = location.href;
    if (url === lastProcessedUrl) return;
    lastProcessedUrl = url;
    if (url !== reinjectUrl) { reinjectUrl = url; reinjectsLeft = REINJECT_BUDGET; }
    pageToken++;
    stopWatchingInjected();
    sentGridPrices.clear();
    featureHealth.clear(); // "Check this page" reports this page's features, not an earlier page's
    removeInjectedElements();
    if (gridObserver) { gridObserver.disconnect(); gridObserver = null; }

    if (isProductPage(url)) runProductPass(pageToken, false);

    if (isSearchOrBrowsePage(url)) {
      setTimeout(() => isolate("searchFilters", applySearchFilters), 1200);
      observeGrid();
    }
  }

  /** One product-page pass. `again` is a re-injection: the price was recorded and the tour / review nudge ran on the first pass. */
  function runProductPass(token, again) {
    waitForElement(SEL.titleFallbacks, 10000).then(async () => {
      if (token !== pageToken) return;
      const gameName = getGameTitle();
      if (!gameName) return;
      if (!again) psRecorded = isolate("recordPsPrice", () => recordPsPrice(gameName));
      const jobs = [];
      placed = [];
      const anyCard = settings.cardOrder.some((key) => !settings.cardsHidden.includes(key) && CARD_DEFS[key] && CARD_DEFS[key].enabled());
      document.documentElement.classList.toggle("pse-plain", !anyCard);
      if (settings.enableMetacritic) jobs.push(isolate("reviewScores", () => injectReviewScores(gameName)));
      // Skeletons are placed synchronously in the user's chosen order, then filled in parallel.
      for (const key of settings.cardOrder) {
        if (settings.cardsHidden.includes(key)) continue;
        const def = CARD_DEFS[key];
        if (def && def.enabled()) jobs.push(isolate(key, () => def.run(gameName)));
      }
      jobs.push(isolate("ownedButton", () => injectOwnedButton(gameName)));
      if (settings.enableWishlist) jobs.push(isolate("wishlistButton", () => injectWishlistButton(gameName)));
      await Promise.all(jobs);
      if (token !== pageToken) return;
      watchInjected(token);
      if (again) {
        // A tour that is open points at the cards the store just removed: highlight the new ones
        try { PSEExtras.refreshTour(); } catch { /* no tour */ }
        return;
      }
      isolate("tour", maybeShowTour);
      isolate("rateNudge", maybeRateNudge);
    }).catch(() => {
      try { diagLog("title-not-found", { page: "product", region: PSEStore.regionFromPath(location.pathname) }); } catch { /* page already gone */ }
    });
  }

  /* ──── DOM helpers ──── */
  function isProductPage(url) { return PSEStore.isProductPath(url); }
  function isSearchOrBrowsePage(url) { return PSEStore.isListingPath(url); }
  function removeInjectedElements() { document.querySelectorAll(".pse-injected").forEach((el) => el.remove()); }

  function findElement(list) {
    for (const s of list) { const el = document.querySelector(s); if (el) return el; }
    return null;
  }

  function getGameTitle() {
    const t = PSEStore.readTitle(document);
    return t ? t.value : null;
  }

  function waitForElement(sels, timeout = 8000) {
    return new Promise((resolve, reject) => {
      for (const s of sels) { const el = document.querySelector(s); if (el) return resolve(el); }
      const obs = new MutationObserver(() => {
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { obs.disconnect(); clearTimeout(timer); return resolve(el); }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      const timer = setTimeout(() => { obs.disconnect(); reject(new Error("timeout")); }, timeout);
    });
  }

  // Validate the anchor is still in the DOM before inserting
  function insertAfterAnchor(element) {
    // The buy box, never an edition upsell (the old "ctaWithPrice" selector matched those first).
    const found = PSEStore.findAnchor(document);
    const cta = found ? found.el : null;
    const title = findElement(SEL.titleFallbacks);
    const allCards = document.querySelectorAll(".pse-injected:not(.pse-mc-link):not(.pse-owned-btn-wrap):not(.pse-sr-only):not(.pse-tour):not(.pse-wn-banner):not(.pse-rate-nudge):not(.pse-ac-dropdown)");
    const lastCard = allCards.length > 0 ? allCards[allCards.length - 1] : null;
    for (const anchor of [lastCard, cta, title]) {
      if (anchor && document.contains(anchor) && anchor.parentElement) {
        anchor.parentElement.insertBefore(element, anchor.nextSibling);
        return;
      }
    }
  }

  function createSkeleton(className) {
    const el = document.createElement("div");
    el.className = `pse-injected pse-skeleton ${className}`;
    el.dir = activeDir();
    el.dataset.pseTheme = resolvedTheme();
    el.setAttribute("aria-busy", "true");
    el.innerHTML = `
      <div class="pse-skel-line" style="width:60%"></div>
      <div class="pse-skel-line" style="width:100%;height:40px"></div>
      <div class="pse-skel-line" style="width:80%"></div>
    `;
    return el;
  }

  function placeSkeleton(className) {
    const sk = createSkeleton(className);
    insertAfterAnchor(sk);
    return sk;
  }

  /** Replace the skeleton with the finished element (or add it if the page re-rendered). */
  function fillSlot(slot, el) {
    if (slot.isConnected) slot.replaceWith(el);
    else insertAfterAnchor(el);
  }

  /* ──── collapsible cards ──── */
  function isCollapsed(key) {
    return Object.hasOwn(collapsedMap, key) ? !!collapsedMap[key] : !!settings.cardsCollapsed;
  }

  function buildCard({ key, cls, icon, title, tag, summary, body }) {
    const collapsed = isCollapsed(key);
    const el = document.createElement("section");
    el.className = `pse-injected pse-card ${cls}`;
    el.dir = activeDir();
    el.dataset.pseTheme = resolvedTheme();
    el.dataset.pseCard = key;
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", title);
    el.innerHTML = `
      <button type="button" class="pse-card-head" aria-expanded="${!collapsed}">
        <span class="pse-card-icon" aria-hidden="true">${icon}</span>
        <span class="pse-card-title">${escapeHtml(title)}</span>
        ${tag ? `<span class="pse-cache-tag pse-usd-tag">${escapeHtml(tag)}</span>` : ""}
        <span class="pse-card-chevron" aria-hidden="true"></span>
      </button>
      <div class="pse-card-summary"${collapsed ? "" : " hidden"}>${escapeHtml(summary || "")}</div>
      <div class="pse-card-body"${collapsed ? " hidden" : ""}>${body}</div>`;
    el.querySelector(".pse-card-head").addEventListener("click", () => {
      const nowCollapsed = !isCollapsed(key);
      collapsedMap = { ...collapsedMap, [key]: nowCollapsed };
      ask("SET_PAGE_STATE", { collapsed: collapsedMap });
      el.querySelector(".pse-card-head").setAttribute("aria-expanded", String(!nowCollapsed));
      el.querySelector(".pse-card-summary").hidden = !nowCollapsed;
      el.querySelector(".pse-card-body").hidden = nowCollapsed;
    });
    return el;
  }

  /* Lightweight inline notice (used when an API fetch fails) */
  function showInlineNotice(className, text) {
    const el = document.createElement("div");
    el.className = `pse-injected pse-inline-notice ${className}`;
    el.dir = activeDir();
    el.dataset.pseTheme = resolvedTheme();
    el.textContent = text;
    insertAfterAnchor(el);
  }

  /* ═══════════════════════════════════════════════
   * Review scores — Metacritic (PC) and Steam user rating, both from CheapShark
   * ═══════════════════════════════════════════════ */
  function scoreBadge({ href, logo, value, color, title }) {
    const link = document.createElement("a");
    link.href = sanitizeUrl(href);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "pse-injected pse-mc-link";
    link.title = title;
    const wrap = document.createElement("span");
    wrap.className = "pse-metacritic-badge";
    const l = document.createElement("span");
    l.className = "pse-mc-logo";
    l.textContent = logo;
    const v = document.createElement("span");
    v.className = "pse-mc-score";
    v.style.background = color;
    v.textContent = value;
    wrap.append(l, v);
    link.appendChild(wrap);
    return link;
  }

  /** "▼ 20% vs 30 days ago"; the unchanged text has no percentage, only the days. */
  function trendText({ direction, pct, spanDays }) {
    if (direction === "flat") return t("insightTrendFlat", String(spanDays));
    return t(direction === "down" ? "insightTrendDown" : "insightTrendUp", Math.abs(pct).toFixed(1), String(spanDays));
  }

  async function injectReviewScores(gameName) {
    if (document.querySelector(".pse-scores")) return;
    const token = pageToken;
    // The row takes its place before the scores are known, so that nothing moves when they arrive
    const row = document.createElement("div");
    row.className = "pse-injected pse-scores";
    row.dir = activeDir();
    row.dataset.pseTheme = resolvedTheme();
    insertAfterAnchor(row);
    const resp = await ask("FETCH_REVIEW_SCORES", { gameName, game: pageGame() }, 60000);
    if (token !== pageToken || !resp?.success || !resp.data?.found) { row.remove(); return; }
    const { metacritic, steam } = resp.data;
    const badges = [];
    if (metacritic) {
      const s = metacritic.score;
      badges.push(scoreBadge({
        href: metacritic.url, logo: "MC", value: String(s),
        color: s >= 75 ? BADGE_COLORS.green : s >= 50 ? BADGE_COLORS.yellow : BADGE_COLORS.red,
        title: t("metacriticTitle", String(s))
      }));
    }
    if (steam) {
      const p = steam.percent;
      badges.push(scoreBadge({
        href: steam.url || "", logo: "Steam", value: `${p}%`,
        color: p >= 70 ? BADGE_COLORS.green : p >= 40 ? BADGE_COLORS.yellow : BADGE_COLORS.red,
        title: t("steamRatingTitle", String(p), steam.count.toLocaleString(uiLocale()))
      }));
    }
    if (!badges.length) { row.remove(); return; }
    row.append(...badges);
    placed.push(row);
  }

  /* ═══════════════════════════════════════════════
   * Price insight — REAL data only: the all-time low, today's cheapest, and the trend of prices
   * this browser actually recorded (no synthesized history)
   * ═══════════════════════════════════════════════ */
  /** The PlayStation Store prices this browser recorded for the game, in the page's own currency. */
  async function loadPsHistory(gameName) {
    await psRecorded; // today's price is written before the history is read back
    const live = readPsPrice(); // what the page really charges; the address decides only when no price is shown
    const currency = (live && live.currency) || PSEHelpers.currencyFromStorePath(location.pathname);
    if (!currency) return null;
    const r = await ask("PS_PRICE_HISTORY", { gameName, currency, game: pageGame() });
    return r && r.ok ? { currency, stats: r.stats, points: r.points || [], offline: !!r.offline, verdict: r.verdict || null, editionLows: r.editionLows || {} } : null;
  }

  async function psToUsd(amount, currency) {
    if (currency === "USD") return amount;
    const r = await ask("GET_RATES", { target: currency }, 60000);
    const rate = r && r.ok && r.rates ? r.rates[currency] : null;
    return rate ? amount / rate : null;
  }

  const VERDICTS = {
    owned: ["acOwnedBadge", ""], target: ["verdictTarget", "good"], low: ["verdictLow", "good"], near: ["verdictNear", "good"],
    sale: ["verdictSale", "warn"], wait: ["verdictWait", "warn"], nosale: ["verdictNoSale", ""], unknown: ["verdictUnknown", ""]
  };

  /** One line at the top of the card, and a "Why?" that opens the numbers behind it. */
  function renderVerdict(ps) {
    const v = ps && ps.verdict;
    if (!v || !VERDICTS[v.code]) return { html: "", summary: "" };
    const fmt = (n, cur = ps.currency) => PSEHelpers.formatMoney(n, cur, 1, uiLocale());
    const dayText = (day) => new Date(day * 86400000).toLocaleDateString(uiLocale(), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
    const line = {
      now: (r) => t("whyNow", fmt(r.value)),
      target: (r) => PSETargetEditor.describe({ t, money: fmt }, r.target),
      low: (r) => t("whyLow", fmt(r.value), dayText(r.day)),
      sales: (r) => t("whySales", String(r.value)),
      days: (r) => t("whyDays", String(r.days), String(r.span))
    };
    const [key, tone] = VERDICTS[v.code];
    const text = t(key);
    return {
      summary: text,
      html: `<div class="pse-verdict${tone ? ` pse-verdict-${tone}` : ""}" data-verdict="${v.code}">
        <strong class="pse-verdict-text">${escapeHtml(text)}</strong>
        <details class="pse-verdict-why"><summary>${escapeHtml(t("verdictWhy"))}</summary>
          <ul>${v.reasons.filter((r) => line[r.code]).map((r) => `<li>${escapeHtml(line[r.code](r))}</li>`).join("")}</ul>
          <p>${escapeHtml(t("whyNote"))}</p>
        </details>
      </div>`
    };
  }

  /** What each edition on the page costs, and the lowest price recorded for it. */
  function renderEditions(ps) {
    const list = ps ? pageEditions(ps.currency) : [];
    if (list.length < 2) return "";
    const fmt = (n) => PSEHelpers.formatMoney(n, ps.currency, 1, uiLocale());
    const rows = list.slice().sort((a, b) => a.price - b.price).map((e) => {
      const low = ps.editionLows[e.productId];
      return `<li><span class="pse-ed-name">${escapeHtml(e.edition || e.name)}</span><span class="pse-ed-price">${escapeHtml(fmt(e.price))}${low ? `<small>${escapeHtml(t("editionLow", fmt(low)))}</small>` : ""}</span></li>`;
    });
    return `<div class="pse-ph-heading">${escapeHtml(t("editionsTitle"))}</div><ul class="pse-editions">${rows.join("")}</ul>`;
  }

  /** The PlayStation part of the Price Insight card: only real recorded prices, and it says when there are too few. */
  async function renderPsHistory(ps, d) {
    if (!ps) return { html: "", summary: "" };
    const heading = `<div class="pse-ph-heading">${escapeHtml(t("psHistLabel"))}</div>`;
    const { currency, stats, points } = ps;
    if (ps.offline) {
      return { html: `<div class="pse-ps-hist">${heading}<p class="pse-card-note">${escapeHtml(t("historyOffline"))}</p></div>`, summary: "" };
    }
    if (!stats || !stats.enough) {
      return { html: `<div class="pse-ps-hist">${heading}<p class="pse-card-note">${escapeHtml(t("psNotEnough"))}</p></div>`, summary: "" };
    }
    const fmt = (n) => PSEHelpers.formatMoney(n, currency, 1, uiLocale());
    const dayText = (day) => new Date(day * 86400000).toLocaleDateString(uiLocale(), { month: "short", day: "numeric", timeZone: "UTC" });
    // Calendar day in the user's own time zone (snapshot days are UTC day numbers)
    const localToday = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
    const { low, last } = stats;
    const parts = [heading];
    parts.push(`<div class="pse-ph-cheapest">
          <span class="pse-ph-cheapest-label">${escapeHtml(t("psLowest"))} <small>(${escapeHtml(dayText(low.day))})</small></span>
          <span class="pse-ph-cheapest-value">${escapeHtml(fmt(low.price))}</span>
        </div>`);
    parts.push(`<div class="pse-insight-row">
          <span class="pse-insight-label">${escapeHtml(t("psNow"))}</span>
          <span class="pse-insight-value">${escapeHtml(fmt(last.price))}</span>
        </div>`);
    const notes = [];
    if (last.orig && last.pct) notes.push(t("psSaleLine", fmt(last.orig), String(last.pct)));
    if (last.ends && last.ends >= localToday) {
      // "(in 14 days)", "(tomorrow)", "(today)": localised by Intl, so it needs no string of its own
      let when = "";
      try { when = new Intl.RelativeTimeFormat(uiLocale(), { numeric: "auto" }).format(last.ends - localToday, "day"); } catch { /* unsupported locale: the date alone */ }
      notes.push(`${t("psSaleEnds", dayText(last.ends))}${when ? ` (${when})` : ""}`);
    }
    if (last.plus) notes.push(t("psPlusPrice", fmt(last.plus)));
    const live = readPsPrice();
    if (live && live.lowest30) notes.push(t("psStoreLow30", fmt(live.lowest30)));
    // CheapShark's price may be for another edition (d.edition): then a PS-vs-PC gap would compare different things.
    if (d && d.found && d.cheapest != null && !d.edition) {
      const usd = await psToUsd(last.price, currency);
      if (usd != null && Math.abs(usd - d.cheapest) >= 0.5) {
        notes.push(t(usd > d.cheapest ? "psGapAbove" : "psGapBelow", formatPrice(Math.abs(usd - d.cheapest))));
      }
    }
    for (const n of notes) parts.push(`<p class="pse-card-note">${escapeHtml(n)}</p>`);
    if (stats.trend) {
      parts.push(`<div class="pse-trend pse-trend-${stats.trend.direction}">${escapeHtml(trendText(stats.trend))}</div>`);
    }
    if (points.length >= 4 && stats.spanDays >= 7) {
      // At most 60 dots: with up to 400 recorded days the dots would overlap. Keep the first, the last and the lowest.
      let shown = points;
      if (points.length > 60) {
        const step = (points.length - 1) / 59;
        const idx = new Set(Array.from({ length: 60 }, (_, i) => Math.round(i * step)));
        idx.add(points.indexOf(points.reduce((m, pt) => (pt[1] < m[1] ? pt : m), points[0])));
        shown = points.filter((_, i) => idx.has(i));
      }
      const series = shown.map(([day, price]) => ({ month: dayText(day), price }));
      parts.push(buildSparklineSVG(series, fmt));
    }
    parts.push(`<p class="pse-card-note">${escapeHtml(t("insightRecordedSince", formatMonth(stats.firstDay * 86400000)))}</p>`);
    return { html: `<div class="pse-ps-hist">${parts.join("")}</div>`, summary: `${t("psLowest")} ${fmt(low.price)}` };
  }

  async function injectPriceInsight(gameName) {
    const token = pageToken;
    const slot = placeSkeleton("pse-price-insight");
    await ensureRates();
    const [resp, ps] = await Promise.all([ask("FETCH_PRICE_INSIGHT", { gameName, game: pageGame() }, 60000), loadPsHistory(gameName)]);
    if (token !== pageToken) return;
    const pcOk = !!(resp && resp.success);
    if (!pcOk && !(ps && (ps.verdict || (ps.stats && ps.stats.enough)))) {
      slot.remove();
      showInlineNotice("pse-price-insight", t("errorApiDown"));
      return;
    }
    const d = pcOk ? resp.data : { found: false, failed: true };
    const psSection = await renderPsHistory(ps, d);
    if (token !== pageToken) return;
    const region = settings.pspricesRegion || PSEHelpers.regionFromStorePath(location.pathname) || "US";
    const pspUrl = `https://psprices.com/search/?q=${encodeURIComponent(gameName)}&platform=PS5&region=${region}`;
    const link = `<a href="${escapeHtml(sanitizeUrl(pspUrl))}" target="_blank" rel="noopener noreferrer" class="pse-ph-link">${escapeHtml(t("viewFullHistory"))}${ic("link")}</a>`;

    const pcOff = settings.pcPrices === false; // nothing was asked, so nothing is said about PC prices
    let body = "";
    let summary = "";
    if (pcOff) body = link;
    else if (!d.found) {
      body = `<p class="pse-card-note">${escapeHtml(d.failed ? t("errorApiDown") : t("noPcData"))}</p>${link}`;
      summary = d.failed ? t("errorApiDown") : t("noPcData");
    } else {
      const parts = [];
      if (d.cheapestEver) {
        const when = d.cheapestEver.date ? formatMonth(d.cheapestEver.date) : "";
        parts.push(`<div class="pse-ph-cheapest">
          <span class="pse-ph-cheapest-label">${escapeHtml(t("cheapestEver"))}${when ? ` <small>(${escapeHtml(when)})</small>` : ""}</span>
          <span class="pse-ph-cheapest-value">${escapeHtml(formatPrice(d.cheapestEver.price))}</span>
        </div>`);
      }
      if (d.cheapest != null) {
        const chips = d.low === "at"
          ? `<span class="pse-chip pse-chip-good">${escapeHtml(t("insightAtLow"))}</span>`
          : d.low === "near"
            ? `<span class="pse-chip pse-chip-warn">${escapeHtml(t("insightNearLow"))}</span>`
            : "";
        parts.push(`<div class="pse-insight-row">
          <span class="pse-insight-label">${escapeHtml(t("insightCheapestNow"))}${d.cheapestStore ? ` · ${escapeHtml(d.cheapestStore)}` : ""}</span>
          <span class="pse-insight-value">${escapeHtml(formatPrice(d.cheapest))}</span>
        </div>${chips ? `<div class="pse-chip-row">${chips}</div>` : ""}`);
      }
      if (d.trend) {
        parts.push(`<div class="pse-trend pse-trend-${d.trend.direction}">${escapeHtml(trendText(d.trend))}</div>`);
      }
      const pts = d.points || [];
      if (pts.length >= 4 && pts[pts.length - 1][0] - pts[0][0] >= 7) {
        const series = pts.map(([day, price]) => ({
          month: new Date(day * 86400000).toLocaleDateString(uiLocale(), { month: "short", day: "numeric" }),
          price
        }));
        parts.push(buildSparklineSVG(series));
        parts.push(`<p class="pse-card-note">${escapeHtml(t("insightRecordedSince", formatMonth(pts[0][0] * 86400000)))}</p>`);
      }
      if (d.edition) {
        parts.push(`<p class="pse-card-note">${ic("gift")}<span>${escapeHtml(t("crossPlatformEditionNote", d.edition))}</span></p>`);
      }
      body = parts.join("") + link;
      summary = [
        d.cheapestEver ? `${t("cheapestEver")} ${formatPrice(d.cheapestEver.price)}` : "",
        d.cheapest != null ? `${t("insightCheapestNow")} ${formatPrice(d.cheapest)}` : ""
      ].filter(Boolean).join(" · ");
    }

    const verdict = renderVerdict(ps);
    if (psSection.html) {
      body = verdict.html + psSection.html + renderEditions(ps) + (pcOff ? "" : `<div class="pse-ph-heading">${escapeHtml(t("insightPcLabel"))}</div>`) + body;
      summary = [verdict.summary, psSection.summary, summary].filter(Boolean).join(" · ");
    }
    const card = buildCard({
      key: "priceInsight", cls: "pse-price-insight",
      icon: ic("pulse"),
      title: t("priceHistory"), tag: pcOff ? "PS" : psSection.html ? "PS + PC" : t("insightPcLabel"), summary, body
    });
    fillSlot(slot, card);
    announce(t("priceHistory"));
  }

  // Unique gradient ID per sparkline
  function buildSparklineSVG(points, fmt = formatPrice) {
    sparklineIdCounter++;
    const gradId = `pse-spark-grad-${sparklineIdCounter}`;
    const W = 320, H = 80, PAD = 8;
    const prices = points.map((p) => p.price);
    const minP = Math.min(...prices), maxP = Math.max(...prices);
    const range = maxP - minP || 1;

    const coords = points.map((p, i) => ({
      x: PAD + (i / (points.length - 1)) * (W - PAD * 2),
      y: PAD + (1 - (p.price - minP) / range) * (H - PAD * 2),
      price: p.price, month: p.month
    }));

    const pathD = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
    const areaD = pathD + ` L ${coords[coords.length - 1].x.toFixed(1)} ${H} L ${coords[0].x.toFixed(1)} ${H} Z`;
    const lowest = coords.reduce((m, c) => (c.price <= m.price ? c : m), coords[0]);
    const labels = [points[0], points[Math.floor(points.length / 2)], points[points.length - 1]];
    const lCoords = [coords[0], coords[Math.floor(coords.length / 2)], coords[coords.length - 1]];

    return `<div class="pse-sparkline-wrap">
      <svg viewBox="0 0 ${W} ${H + 18}" class="pse-sparkline-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(t("priceHistory"))}">
        <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--pse-accent-light)" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="var(--pse-accent-light)" stop-opacity="0.02"/>
        </linearGradient></defs>
        <path d="${areaD}" fill="url(#${gradId})" />
        <path d="${pathD}" class="pse-spark-line" />
        ${coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3" class="pse-spark-dot"><title>${escapeHtml(fmt(c.price))} — ${escapeHtml(c.month)}</title></circle>`).join("")}
        <circle cx="${lowest.x.toFixed(1)}" cy="${lowest.y.toFixed(1)}" r="4.5" class="pse-spark-low"><title>${escapeHtml(fmt(lowest.price))}</title></circle>
        ${lCoords.map((c, i) => `<text x="${c.x.toFixed(1)}" y="${H + 14}" class="pse-spark-label" text-anchor="middle">${escapeHtml(labels[i].month)}</text>`).join("")}
      </svg>
    </div>`;
  }

  /* ═══════════════════════════════════════════════
   * Cross-platform prices — the exact game's own CheapShark deals
   * ═══════════════════════════════════════════════ */
  async function injectCrossPlatform(gameName) {
    const token = pageToken;
    const slot = placeSkeleton("pse-xplatform");
    await ensureRates();
    const resp = await ask("FETCH_CROSS_PLATFORM", { gameName, game: pageGame() }, 60000);
    if (token !== pageToken) return;
    if (!resp?.success) {
      slot.remove();
      showInlineNotice("pse-xplatform", t("errorApiDown"));
      return;
    }
    const d = resp.data;
    if (!d.found || !d.deals.length) {
      slot.remove();
      // The price-insight card already explains "no PC listing"; avoid saying it twice.
      if (!CARD_DEFS.priceInsight.enabled() || settings.cardsHidden.includes("priceInsight")) {
        showInlineNotice("pse-xplatform", t("noPcData"));
      }
      return;
    }

    const cur = settings.displayCurrency || "USD";
    const tagText = cur === "USD" ? "USD" : `${cur} (≈USD)`;

    const rowsHTML = d.deals.map((deal, i) => {
      const savings = deal.savings > 0 ? `<span class="pse-xp-savings">-${deal.savings}%</span>` : "";
      const original = deal.normalPrice > deal.price ? `<span class="pse-xp-original">${escapeHtml(formatPrice(deal.normalPrice))}</span>` : "";
      const editionTag = d.edition
        ? `<span class="pse-xp-edition" title="${escapeHtml(t("crossPlatformEditionNote", d.edition))}">${escapeHtml(d.edition)}</span>`
        : "";
      return `<a href="${escapeHtml(sanitizeUrl(deal.dealLink))}" target="_blank" rel="noopener noreferrer" class="pse-xp-row${i === 0 ? " pse-xp-best" : ""}">
        <span class="pse-xp-store">${storeBadge(deal.store)}<span>${escapeHtml(deal.store)}</span>${editionTag}</span>
        <span class="pse-xp-price-group">${savings}${original}<span class="pse-xp-current">${escapeHtml(formatPrice(deal.price))}</span></span>
      </a>`;
    }).join("");

    // When the sale was held in previous years. Not part of the verdict and not a prediction.
    let saleHTML = "";
    const sale = PSEHelpers.upcomingSales(new Date(), 1)[0];
    if (sale && (sale.underway || sale.daysUntil <= 90)) {
      const dateText = new Date(2000, sale.month - 1, sale.day).toLocaleDateString(uiLocale(), { month: "short", day: "numeric" });
      const text = sale.underway ? t("saleNow", sale.name) : t("saleSoon", sale.name, dateText);
      saleHTML = `<p class="pse-card-note pse-sale-note">${ic("calendar")}<span>${escapeHtml(text)}</span></p>`;
    }

    const body = `
      <div class="pse-xp-list">${rowsHTML}</div>
      <p class="pse-xp-note">${escapeHtml(t("crossPlatformSource"))}${cur === "USD" ? ` · ${escapeHtml(t("crossPlatformUSD"))}` : ""}</p>
      ${saleHTML}
      <button type="button" class="pse-share-btn">${ic("image")}<span>${escapeHtml(t("shareDealBtn"))}</span></button>`;

    const best = d.deals[0];
    const card = buildCard({
      key: "crossPlatform", cls: "pse-xplatform", icon: ic("compare"),
      title: t("crossPlatformTitle"), tag: tagText,
      summary: `${best.store} ${formatPrice(best.price)}`, body
    });
    card.querySelector(".pse-share-btn").addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const insight = (await ask("FETCH_PRICE_INSIGHT", { gameName, game: pageGame() }, 60000))?.data;
        const blob = await PSEExtras.drawDealImage({
          title: d.title || gameName,
          deals: d.deals,
          formatPrice,
          cheapestEver: insight && insight.cheapestEver ? insight.cheapestEver.price : null,
          labels: { lowestEver: t("cheapestEver"), footer: t("shareDealFooter") },
          dir: activeDir()
        });
        if (blob) PSEExtras.downloadBlob(blob, `ps-store-enhancer-${PSEMatch.titleKey(gameName) || "deal"}.png`);
      } catch {
        /* canvas unavailable: nothing to share */
      }
      btn.disabled = false;
    });
    fillSlot(slot, card);
    announce(t("crossPlatformTitle"));
  }

  /* ═══════════════════════════════════════════════
   * Trophy / completionist info
   * ═══════════════════════════════════════════════ */
  function loadTrophyDb() {
    if (!trophyDbPromise) {
      trophyDbPromise = fetch(chrome.runtime.getURL("data/trophies.json"))
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!j || !j.games) return null;
          const index = new Map();
          for (const [k, v] of Object.entries(j.games)) index.set(PSEMatch.baseKey(k), { ...v, name: k });
          return index;
        })
        .catch(() => null);
    }
    return trophyDbPromise;
  }

  async function injectTrophyInfo(gameName) {
    const token = pageToken;
    const slot = placeSkeleton("pse-trophy-box");
    const [psnResp, index] = await Promise.all([ask("FETCH_PSN_TROPHY", { gameName }, 60000), loadTrophyDb()]);
    if (token !== pageToken) return;
    const psnTrophy = psnResp?.success ? psnResp.data : null;
    const local = index ? index.get(PSEMatch.baseKey(gameName)) || null : null;

    // If we have neither PSN data nor a database entry, don't fabricate trophy info
    if (!psnTrophy && !local) { slot.remove(); return; }

    const hasPlatinum = psnTrophy ? psnTrophy.hasPlatinum : local.hasPlatinum;
    const difficulty = local?.difficulty ?? null;
    const hours = local?.hours ?? null;
    const playthroughs = local?.playthroughs ?? null;
    // Dark ink (.pse-diff-badge in styles.css) on all four: 9.0, 11.6 and 5.5:1 on the three colours, 8.5:1 on the grey
    const diffColor = difficulty == null ? "#a3aec6"
      : difficulty <= 3 ? BADGE_COLORS.green
      : difficulty <= 6 ? BADGE_COLORS.yellow
      : BADGE_COLORS.red;
    const platIcon = hasPlatinum ? ic("trophy") : ic("x");

    // Extras that need other data (all best-effort, all cached by the worker)
    const [ownedResp, insightResp, rarityResp] = await Promise.all([
      local ? ask("GET_MERGED_OWNED", {}, 30000) : null,
      local && hours ? ask("FETCH_PRICE_INSIGHT", { gameName, game: pageGame() }, 60000) : null,
      settings.enableTrophyRarity && psnTrophy ? ask("FETCH_TROPHY_RARITY", { gameName }, 60000) : null
    ]);
    if (token !== pageToken) return;

    const score = local ? PSEHelpers.completionistScore(difficulty, hours) : null;
    const scoreHTML = score ? `
      <div class="pse-trophy-stat">
        <div class="pse-trophy-stat-label">${escapeHtml(t("completionistScoreLabel"))}</div>
        <div class="pse-trophy-stat-value"><span class="pse-diff-badge pse-tier-${score.tier}" title="${score.score}/100">${escapeHtml(t("tier_" + score.tier))}</span></div>
      </div>` : "";

    let progressHTML = "";
    if (psnTrophy) {
      const pct = Math.max(0, Math.min(100, Number(psnTrophy.progress) || 0));
      const earnedPlat = psnTrophy.earnedPlatinum ? `<span class="pse-yes">${ic("check")}</span>` : "";
      progressHTML = `
        <div class="pse-trophy-stat" style="grid-column:1/-1">
          <div class="pse-trophy-stat-label">${escapeHtml(t("psnProgress"))} ${earnedPlat}</div>
          <div class="pse-trophy-progress-bar">
            <div class="pse-trophy-progress-fill" style="width:${pct}%"></div>
            <span class="pse-trophy-progress-text">${Number(psnTrophy.earnedTrophies) || 0}/${Number(psnTrophy.totalTrophies) || 0} (${pct}%)</span>
          </div>
        </div>`;
    }

    const lines = [];
    const pc = insightResp?.data?.cheapest;
    const perHour = pc != null ? PSEHelpers.pricePerHour(pc, hours) : null;
    if (perHour != null) lines.push(`${ic("coin")}<span>${escapeHtml(t("pricePerHourLine", formatPrice(perHour)))}</span>`);
    if (local && ownedResp?.list?.length) {
      const similar = PSEHelpers.similarOwned(PSEMatch.baseKey(gameName), difficulty, ownedResp.list, Object.fromEntries([...index.entries()].map(([k, v]) => [k, v])), (s) => PSEMatch.baseKey(s), 3);
      if (similar.length) lines.push(`${ic("target")}<span>${escapeHtml(t("similarOwnedLine", similar.map((s) => s.name).join(", ")))}</span>`);
    }
    const rar = rarityResp?.success ? rarityResp.data : null;
    if (rar && rar.rarestRemaining) {
      const nm = rar.rarestRemaining.name ? `${rar.rarestRemaining.name} ` : "";
      lines.push(`${ic("gem")}<span>${escapeHtml(t("rarestRemainingLine", `${nm}(${rar.rarestRemaining.rate}%)`.trim()))}</span>`);
    }
    const linesHTML = lines.length ? `<ul class="pse-trophy-notes">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>` : "";

    const diffValueHTML = `<span class="pse-diff-badge" style="background:${diffColor}">${difficulty != null ? `${difficulty}/10` : "—"}</span>`;
    const body = `
      <div class="pse-trophy-grid">
        <div class="pse-trophy-stat">
          <div class="pse-trophy-stat-label">${escapeHtml(t("platinum"))}</div>
          <div class="pse-trophy-stat-value ${hasPlatinum ? "pse-yes" : "pse-no"}">${platIcon}<span>${hasPlatinum ? escapeHtml(t("yes")) : escapeHtml(t("no"))}</span></div>
        </div>
        <div class="pse-trophy-stat">
          <div class="pse-trophy-stat-label">${escapeHtml(t("difficulty"))}</div>
          <div class="pse-trophy-stat-value">${diffValueHTML}</div>
        </div>
        <div class="pse-trophy-stat">
          <div class="pse-trophy-stat-label">${escapeHtml(t("estimatedTime"))}</div>
          <div class="pse-trophy-stat-value">${hours ? `${escapeHtml(hours)} ${escapeHtml(t("hours"))}` : "—"}</div>
        </div>
        <div class="pse-trophy-stat">
          <div class="pse-trophy-stat-label">${escapeHtml(t("playthroughs"))}</div>
          <div class="pse-trophy-stat-value">${playthroughs ? escapeHtml(playthroughs) : "—"}</div>
        </div>
        ${scoreHTML}
        ${progressHTML}
      </div>
      ${linesHTML}
      <a href="https://psnprofiles.com/search/games?q=${encodeURIComponent(gameName)}" target="_blank" rel="noopener noreferrer" class="pse-trophy-link">${escapeHtml(t("trophyGuide"))}</a>
      <a href="https://howlongtobeat.com/?q=${encodeURIComponent(gameName)}" target="_blank" rel="noopener noreferrer" class="pse-trophy-link" style="margin-top:6px">${escapeHtml(t("hltbLink"))}</a>`;

    const card = buildCard({
      key: "trophies", cls: "pse-trophy-box", icon: ic("trophy"),
      title: t("completionistInfo"), tag: psnTrophy ? "PSN" : "",
      summary: `${t("platinum")} ${hasPlatinum ? "✓" : "✕"}${difficulty != null ? ` · ${difficulty}/10` : ""}${hours ? ` · ${hours} ${t("hours")}` : ""}`,
      body
    });
    fillSlot(slot, card);
    announce(t("completionistInfo"));
  }

  const CARD_DEFS = {
    priceInsight: { enabled: () => settings.enablePriceHistory, run: injectPriceInsight },
    crossPlatform: { enabled: () => settings.enableCrossPlatform, run: injectCrossPlatform },
    trophies: { enabled: () => settings.enableTrophies, run: injectTrophyInfo }
  };

  /* ═══════════════════════════════════════════════
   * "Mark as owned" and wishlist buttons (placed immediately, enabled once state is known)
   * ═══════════════════════════════════════════════ */
  async function injectOwnedButton(gameName) {
    const token = pageToken;
    const wrap = document.createElement("div");
    wrap.className = "pse-injected pse-owned-btn-wrap";
    wrap.dir = activeDir();
    wrap.dataset.pseTheme = resolvedTheme();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pse-owned-btn";
    btn.disabled = true;
    btn.textContent = "…";
    wrap.appendChild(btn);
    insertAfterAnchor(wrap);
    placed.push(wrap);

    if (PSEStore.OWNED_FROM_PAGE && (pageData() || {}).ownedTitles === "some") await ask("PAGE_SAYS_OWNED", { gameName });
    const resp = await ask("IS_GAME_OWNED", { gameName });
    if (token !== pageToken) return;
    let isOwned = resp?.owned || false;
    const paint = () => {
      btn.className = "pse-owned-btn" + (isOwned ? " pse-owned-active" : "");
      btn.innerHTML = isOwned ? `${ic("check")}<span>${escapeHtml(t("iOwnThis"))}</span>` : `${ic("plus")}<span>${escapeHtml(t("markOwned"))}</span>`;
      btn.title = isOwned ? t("gameRemoved", gameName) : t("gameAdded", gameName);
      btn.disabled = false;
    };
    paint();
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      await ask(isOwned ? "REMOVE_MANUAL_OWNED" : "ADD_MANUAL_OWNED", { gameName });
      isOwned = !isOwned;
      msgCache.clear();
      paint();
    });
  }

  async function injectWishlistButton(gameName) {
    const token = pageToken;
    const wrap = document.createElement("div");
    wrap.className = "pse-injected pse-wishlist-btn-wrap";
    wrap.dir = activeDir();
    wrap.dataset.pseTheme = resolvedTheme();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pse-wishlist-btn";
    btn.disabled = true;
    btn.textContent = "…";
    wrap.appendChild(btn);
    insertAfterAnchor(wrap);
    placed.push(wrap);

    const r = await ask("IS_IN_WISHLIST", { gameName, game: pageGame() });
    if (token !== pageToken) return;
    let inList = r?.inWishlist || false;
    let state = r || {};
    const panel = document.createElement("div");
    panel.className = "pse-target";
    wrap.appendChild(panel);
    const paint = () => {
      btn.className = "pse-wishlist-btn" + (inList ? " pse-wishlist-active" : "");
      btn.innerHTML = `${ic("star")}<span>${escapeHtml(inList ? t("wishlistInBtn") : t("wishlistAddBtn"))}</span>`;
      btn.disabled = false;
      paintTarget();
    };

    const note = (text) => {
      const p = document.createElement("p");
      p.className = "pse-target-note";
      p.setAttribute("role", "status");
      p.textContent = text;
      panel.appendChild(p);
    };

    /** Under the star: the target as it is now and a button that opens the form. */
    const paintTarget = () => {
      panel.replaceChildren();
      const price = readPsPrice();
      if (!inList || (!price && !(state.targets || []).length)) return null;
      const target = (state.targets || []).find((x) => x.platform === "ps") || null;
      const money = (n, cur) => PSEHelpers.formatMoney(n, cur, 1, uiLocale());
      const open = document.createElement("button");
      open.type = "button";
      open.className = "pse-target-open";
      open.textContent = target ? PSETargetEditor.describe({ t, money }, target) : t("targetSet");
      open.setAttribute("aria-expanded", "false");
      panel.appendChild(open);
      open.addEventListener("click", () => {
        panel.replaceChildren();
        const back = () => paintTarget()?.focus();
        const form = PSETargetEditor.create({
          doc: document, t, target, hasPlus: !!state.hasPlus,
          currency: price ? price.currency : target.currency,
          price: price ? price.amount : null,
          region: PSEStore.regionFromPath(location.pathname),
          onClose: back,
          onSave: async (next) => {
            const others = (state.targets || []).filter((x) => x.platform !== "ps");
            const res = await ask("SET_WISHLIST_TARGET", { gameName, game: pageGame(), targets: next ? [...others, next] : others });
            if (!res?.ok) return;
            state = { ...state, targets: next ? [...others, next] : others, hasPlus: next ? next.includePlus : state.hasPlus };
            msgCache.clear();
            back();
            if (res.met != null) note(t("targetAlreadyMet", money(res.met, next.currency)));
            if (res.askDaily) {
              const box = PSETargetEditor.askDaily({
                doc: document, t,
                onAnswer: async (on) => { await ask("SET_DAILY_CHECK", { on }); back(); }
              });
              panel.appendChild(box);
              box.focus();
            }
          }
        });
        panel.appendChild(form);
        form.querySelector("input:checked")?.focus();
      });
      return open;
    };
    paint();
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      if (inList) await ask("REMOVE_WISHLIST", { gameName, game: pageGame() });
      else {
        const seen = readPsPrice();
        await ask("ADD_WISHLIST", { gameName, game: pageGame(), storeUrl: location.origin + location.pathname, psPrice: seen ? { amount: seen.amount, currency: seen.currency } : undefined });
      }
      inList = !inList;
      state = { ...state, targets: [] };
      msgCache.clear();
      paint();
    });
  }

  /* ═══════════════════════════════════════════════
   * PS Store price shown on the page (best effort — recorded locally as a snapshot)
   * ═══════════════════════════════════════════════ */
  /** What this page itself costs (see PSEStore.readPrice): amount, currency, original, % off, sale end… */
  /** The page's own data (ids, English name, editions), parsed once per address; null when it has none. */
  let pageDataFor = { path: null, data: null };
  function pageData() {
    const path = location.pathname;
    if (pageDataFor.path !== path) {
      const r = PSEPageData.fromDocument(document, { path });
      pageDataFor = { path, data: r.data };
      if (r.reason && r.reason !== "missing") diagLog("page-data", { reason: r.reason, damaged: r.damaged });
    }
    return pageDataFor.data;
  }

  /** Which game and edition this page is about, for the worker. After an in-page navigation only the address is left. */
  function pageGame() {
    const path = location.pathname;
    const id = (path.match(/\/(?:concept|product)\/([^/?#]+)/i) || [])[1] || "";
    const d = pageData();
    const fromConcept = /\/concept\//i.test(path);
    return {
      region: PSEHelpers.regionFromStorePath(path),
      locale: (path.match(/^\/([a-z-]+)\//i) || [])[1] || null,
      conceptId: d ? d.conceptId : fromConcept ? id : null,
      productId: d ? d.productId : fromConcept ? null : id,
      englishName: d ? d.englishName : null,
      productIds: d ? d.editions.map((e) => e.productId) : [],
      fromConcept
    };
  }

  /** When this edition comes out and whether it is a pre-order, from the page's own data; null when it does not say. */
  function pageRelease() {
    const d = pageData();
    return d && Number.isInteger(d.release) ? { day: d.release, preOrder: d.preOrder === true } : null;
  }

  function readPsPrice() {
    const seen = PSEStore.readPrice(document, {
      hint: PSEHelpers.currencyFromStorePath(location.pathname),
      region: PSEStore.regionFromPath(location.pathname),
      title: getGameTitle()
    });
    const own = (pageData() || {}).main;
    if (!own || own.price == null) return seen;
    if (!seen) return { amount: own.price, currency: own.currency, original: own.orig, pct: own.orig ? Math.round((1 - own.price / own.orig) * 100) : null, ends: own.ends, endsText: "", lowest30: null, plusAmount: own.plus, source: "page-json", mismatch: false };
    // What the user sees wins; the page's data only fills in details of that same price
    if (seen.amount !== own.price || seen.currency !== own.currency) return seen;
    return { ...seen, original: seen.original ?? own.orig, ends: seen.ends ?? own.ends, plusAmount: seen.plusAmount ?? own.plus };
  }

  /** The page's editions of the game itself (not add-ons), with a price in the page's currency. */
  const pageEditions = (currency) => ((pageData() || {}).editions || []).filter((e) => e.price != null && e.price > 0 && e.currency === currency && (!e.kind || e.kind === "game"));

  async function recordPsPrice(gameName) {
    const token = pageToken;
    let p = readPsPrice();
    if (!p) {
      // The buy box renders after the first paint on some pages; wait for it, then read again.
      try { await waitForElement(SEL.buyBox, 6000); } catch { /* nothing to wait for */ }
      if (token !== pageToken) return;
      p = readPsPrice();
    }
    if (!p) {
      diagLog("price-not-found", { region: PSEStore.regionFromPath(location.pathname) });
      return;
    }
    if (p.mismatch) diagLog("price-differs-from-json-ld", { amount: p.amount, currency: p.currency });
    await ask("RECORD_PS_PRICE", {
      gameName, game: pageGame(), storeUrl: location.origin + location.pathname, amount: p.amount, currency: p.currency, source: p.source,
      orig: p.original, pct: p.pct, ends: p.ends, plus: p.plusAmount,
      release: pageRelease(),
      editions: pageEditions(p.currency).map((e) => ({ productId: e.productId, name: e.name, englishName: e.englishName, amount: e.price, orig: e.orig, ends: e.ends, plus: e.plus }))
    });
  }

  /* ═══════════════════════════════════════════════
   * First-run tour and one-time review nudge
   * ═══════════════════════════════════════════════ */
  async function maybeShowTour() {
    if (!pageState.tourPending) return;
    PSEExtras.showTour({
      t, dir: activeDir, theme: resolvedTheme,
      onDone: () => { pageState.tourPending = false; ask("SET_PAGE_STATE", { tourPending: false }); }
    });
  }

  function maybeRateNudge() {
    PSEExtras.maybeRateNudge({
      t, dir: activeDir, theme: resolvedTheme,
      reviewUrl: PSEHelpers.reviewUrl(chrome.runtime.getURL(""), chrome.runtime.id),
      storage: {
        get: async () => ({ pse_rate: ((await ask("GET_PAGE_STATE")) || {}).rate }),
        set: (o) => ask("SET_PAGE_STATE", { rate: o.pse_rate })
      }
    });
  }

  /* ═══════════════════════════════════════════════
   * Search filters (decided per tile by PSEStore: the store's own type label and the clean title)
   * ═══════════════════════════════════════════════ */
  async function applySearchFilters() {
    const token = pageToken;
    const tiles = PSEStore.readTiles(document, { hint: PSEHelpers.currencyFromStorePath(location.pathname) });

    // Owned games compared by normalized identity (curly quotes, ™, editions, … all agree)
    let ownedKeys = new Set();
    if (settings.hideOwned) {
      const resp = await ask("GET_MERGED_OWNED", {}, 30000);
      if (token !== pageToken) return;
      if (resp?.list) ownedKeys = new Set(resp.list.map((g) => PSEMatch.baseKey(g)).filter(Boolean));
    }

    const opts = {
      hideAddons: settings.hideAddons, hideDlc: settings.hideDlc, hideOwned: settings.hideOwned,
      ownedKeys, baseKey: PSEMatch.baseKey
    };
    // Hide the grid cell (li), not the tile inside it, so the next tiles move up instead of leaving a gap.
    logUnknownTypes(tiles);
    for (const tile of tiles) tile.unit.classList.toggle("pse-hidden-addon", !!PSEStore.shouldHideTile(tile, opts));
    recordGridPrices(tiles);
    if (settings.tileBadges) await paintTileBadges(tiles, token);
  }

  const BADGES = { target: "badgeTarget", owned: "acOwnedBadge", low: "badgeLow", wish: "acWishlistBadge" };
  /** At most one badge per tile, over its picture, so nothing on the page moves. */
  async function paintTileBadges(tiles, token) {
    const items = tiles.map((x) => ({ gameName: x.name, id: x.id, amount: x.price, currency: x.currency, orig: x.original, pct: x.pct }));
    const codes = [];
    for (let i = 0; i < items.length; i += 100) {
      const r = await ask("TILE_BADGES", { items: items.slice(i, i + 100), region: PSEStore.regionFromPath(location.pathname), locale: (location.pathname.match(/^\/([a-z-]+)\//i) || [])[1] || null }, 5000);
      if (token !== pageToken || !r || !r.ok) return;
      codes.push(...r.badges);
    }
    tiles.forEach((tile, i) => {
      const old = tile.el.querySelector(":scope > .pse-tile-badge");
      if ((old ? old.dataset.code : undefined) === (codes[i] || undefined)) return;
      if (old) old.remove();
      if (!codes[i]) return;
      const b = document.createElement("span");
      b.className = `pse-injected pse-tile-badge pse-tile-${codes[i]}`;
      b.dataset.code = codes[i];
      b.dataset.pseTheme = resolvedTheme();
      b.dir = activeDir();
      b.textContent = t(BADGES[codes[i]]);
      tile.el.classList.add("pse-tile-host");
      tile.el.appendChild(b);
    });
  }

  /** A type label we have no meaning for is left visible; the log says which, once per page load. */
  const unknownTypes = new Set();
  function logUnknownTypes(tiles) {
    for (const tile of tiles) {
      const label = PSEStore.classifyTile(tile).unknown;
      if (!label || unknownTypes.has(label) || unknownTypes.size >= 5) continue;
      unknownTypes.add(label);
      diagLog("unknown-product-type", { label: label.slice(0, 40), region: PSEStore.regionFromPath(location.pathname) });
    }
  }

  /** Prices already sent for this page view, so infinite scroll does not re-send the same tiles. */
  const sentGridPrices = new Set();
  function recordGridPrices(tiles) {
    if (!settings.enablePriceHistory) return;
    const items = [];
    for (const t of tiles) {
      if (t.price == null || !t.currency || !t.name) continue;
      const kind = PSEStore.classifyTile(t);
      if (kind.addon || kind.dlc) continue;
      const mark = `${t.id || t.name}|${t.price}`;
      if (sentGridPrices.has(mark)) continue;
      sentGridPrices.add(mark);
      items.push({ gameName: t.name, id: t.id, amount: t.price, currency: t.currency, orig: t.original, pct: t.pct });
    }
    // The worker only adds points to games whose history already exists or that are on the wishlist.
    for (let i = 0; i < items.length; i += 50) {
      ask("RECORD_PS_PRICES", { items: items.slice(i, i + 50), region: PSEStore.regionFromPath(location.pathname), locale: (location.pathname.match(/^\/([a-z-]+)\//i) || [])[1] || null });
    }
  }

  // Debounce grid observer (500ms + idle callback to reduce CPU)
  function observeGrid() {
    if (gridObserver) { gridObserver.disconnect(); gridObserver = null; }
    const grid = findElement(SEL.grid);
    if (!grid) return;
    const run = () => isolate("searchFilters", applySearchFilters);
    const schedule = () => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 800 });
      else run();
    };
    gridObserver = new MutationObserver(() => {
      clearTimeout(gridFilterTimer);
      gridFilterTimer = setTimeout(schedule, 500);
    });
    gridObserver.observe(grid, { childList: true, subtree: true });
  }

  /* ═══════════════════════════════════════════════
   * Live search autocomplete (+ "/" shortcut)
   * ═══════════════════════════════════════════════ */
  let acDebounce = null;
  let acDropdown = null;
  let acActiveInput = null;
  let acSelectedIndex = -1;
  let acLastQuery = "";
  let acToken = 0;

  function initSearchAutocomplete() {
    document.addEventListener("input", onSearchInput, true);
    document.addEventListener("keydown", onSearchKeydown, true);
    document.addEventListener("keydown", onShortcut, true);
    document.addEventListener("click", (e) => {
      if (acDropdown && e.target !== acActiveInput && !acDropdown.contains(e.target)) closeAutocomplete();
    });
    window.addEventListener("blur", closeAutocomplete);
    window.addEventListener("scroll", closeAutocomplete, true);
    window.addEventListener("resize", closeAutocomplete);
  }

  const UNSAFE_INPUT_TYPES = new Set(["password", "email", "tel", "number", "hidden", "cc-number"]);
  function isSearchInput(el) {
    if (!el || el.tagName !== "INPUT" || UNSAFE_INPUT_TYPES.has(el.type)) return false;
    if (el.type === "search") return true;
    const label = `${el.getAttribute("aria-label") || ""} ${el.placeholder || ""} ${el.getAttribute("data-qa") || ""}`.toLowerCase();
    return /search|חיפוש|بحث/.test(label);
  }

  /** "/" focuses the store's search box from anywhere on the page (never while typing). */
  function onShortcut(e) {
    if (!settings.enableSearchShortcut || e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const tgt = e.target;
    if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
    const input = Array.from(document.querySelectorAll("input")).find(isSearchInput);
    if (!input) return;
    e.preventDefault();
    input.focus();
    if (typeof input.select === "function") input.select();
  }

  function onSearchInput(e) {
    if (!settings.enableSearchAutocomplete || !isSearchInput(e.target)) return;
    const el = e.target;
    acActiveInput = el;
    const query = el.value.trim();
    clearTimeout(acDebounce);
    if (query.length < 2) { closeAutocomplete(); return; }
    acDebounce = setTimeout(() => runAutocomplete(el, query), 300);
  }

  function onSearchKeydown(e) {
    if (!acDropdown) return;
    const rows = Array.from(acDropdown.querySelectorAll(".pse-ac-row"));
    if (!rows.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); acSelectedIndex = Math.min(acSelectedIndex + 1, rows.length - 1); highlightAcRows(rows); }
    else if (e.key === "ArrowUp") { e.preventDefault(); acSelectedIndex = Math.max(acSelectedIndex - 1, 0); highlightAcRows(rows); }
    else if (e.key === "Enter" && acSelectedIndex >= 0) { rows[acSelectedIndex].click(); }
    else if (e.key === "Escape") { closeAutocomplete(); }
  }

  function highlightAcRows(rows) {
    rows.forEach((r, i) => {
      const active = i === acSelectedIndex;
      r.classList.toggle("pse-ac-active", active);
      r.setAttribute("aria-selected", String(active));
    });
    if (acSelectedIndex >= 0) rows[acSelectedIndex].scrollIntoView({ block: "nearest" });
  }

  async function runAutocomplete(inputEl, query) {
    acLastQuery = query;
    const token = ++acToken;
    const [resp, ownedResp, wlResp] = await Promise.all([
      ask("FETCH_SEARCH_SUGGESTIONS", { query }),
      ask("GET_MERGED_OWNED", {}, 30000),
      ask("GET_WISHLIST", {}, 30000)
    ]);
    const results = resp?.success ? resp.data || [] : [];
    if (token !== acToken || acLastQuery !== query || !document.contains(inputEl)) return;
    const owned = new Set((ownedResp?.list || []).map((g) => PSEMatch.baseKey(g)));
    const wished = new Set((wlResp?.list || []).map((g) => PSEMatch.baseKey(g.name)));
    renderAutocomplete(inputEl, results, owned, wished);
  }

  function renderAutocomplete(inputEl, results, owned, wished) {
    closeAutocomplete();
    if (!results.length) return;
    acSelectedIndex = -1;

    const rect = inputEl.getBoundingClientRect();
    const dd = document.createElement("div");
    dd.className = "pse-injected pse-ac-dropdown";
    dd.dir = activeDir();
    dd.dataset.pseTheme = resolvedTheme();
    dd.setAttribute("role", "listbox");
    dd.setAttribute("aria-label", t("autocompleteBadge"));
    dd.style.position = "fixed";
    dd.style.top = `${rect.bottom + 4}px`;
    dd.style.left = `${rect.left}px`;
    dd.style.width = `${Math.max(rect.width, 300)}px`;

    const header = document.createElement("div");
    header.className = "pse-ac-header";
    header.textContent = t("autocompleteBadge");
    dd.appendChild(header);

    const list = document.createElement("div");
    list.className = "pse-ac-list";

    for (const g of results) {
      const row = document.createElement("a");
      row.className = "pse-ac-row";
      row.setAttribute("role", "option");
      row.href = buildStoreSearchUrl(location.pathname, g.title);

      if (g.thumb) {
        const img = document.createElement("img");
        img.className = "pse-ac-thumb";
        img.src = sanitizeUrl(g.thumb);
        img.alt = "";
        img.loading = "lazy";
        row.appendChild(img);
      }

      const info = document.createElement("div");
      info.className = "pse-ac-info";
      const titleEl = document.createElement("span");
      titleEl.className = "pse-ac-title";
      titleEl.textContent = g.title;
      info.appendChild(titleEl);
      if (g.cheapest != null) {
        // The sentence follows the dropdown's direction; only the formatted price is an isolated left-to-right run
        // (forcing the whole line left-to-right scrambled the Hebrew and Arabic words around the number).
        const priceEl = document.createElement("span");
        priceEl.className = "pse-ac-price";
        const amount = document.createElement("bdi");
        amount.dir = "ltr";
        amount.textContent = formatPrice(g.cheapest);
        priceEl.append(`${t("autocompletePcFrom")} `, amount);
        info.appendChild(priceEl);
      }
      row.appendChild(info);

      const key = PSEMatch.baseKey(g.title);
      const flag = owned.has(key) ? ["✓", t("acOwnedBadge")] : wished.has(key) ? ["★", t("acWishlistBadge")] : null;
      if (flag) {
        const f = document.createElement("span");
        f.className = "pse-ac-flag";
        f.textContent = flag[0];
        f.title = flag[1];
        f.setAttribute("aria-label", flag[1]);
        row.appendChild(f);
      }
      list.appendChild(row);
    }
    dd.appendChild(list);

    document.body.appendChild(dd);
    acDropdown = dd;
  }

  function closeAutocomplete() {
    if (acDropdown) { acDropdown.remove(); acDropdown = null; }
    acSelectedIndex = -1;
  }

  /* ═══════════════════════════════════════════════
   * "What's new" banner after an update
   * ═══════════════════════════════════════════════ */
  let whatsNewShown = false;
  async function initChangelogBanner() {
    if (whatsNewShown) return;
    if (!pageState.changelogUnseen) return;
    whatsNewShown = true;
    showChangelogBanner(pageState.changelogUnseen);
  }

  function showChangelogBanner(version) {
    const banner = document.createElement("div");
    banner.className = "pse-injected pse-wn-banner";
    banner.dir = activeDir();
    banner.dataset.pseTheme = resolvedTheme();

    const text = document.createElement("span");
    text.className = "pse-wn-text";
    text.textContent = t("whatsNewBannerText", version);
    banner.appendChild(text);

    const actions = document.createElement("div");
    actions.className = "pse-wn-actions";

    // Not a link: the browser refuses to open the extension's own pages from a web page, so the worker opens it
    const link = document.createElement("button");
    link.type = "button";
    link.className = "pse-wn-link";
    link.textContent = t("viewChangelog");
    link.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "OPEN_CHANGELOG" }).catch(() => {});
      dismissChangelogBanner(banner);
    });
    actions.appendChild(link);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "pse-wn-close";
    close.textContent = "✕";
    close.setAttribute("aria-label", t("whatsNewDismiss"));
    close.addEventListener("click", () => dismissChangelogBanner(banner));
    actions.appendChild(close);

    banner.appendChild(actions);
    document.body.appendChild(banner);
  }

  function dismissChangelogBanner(banner) {
    banner.remove();
    chrome.runtime.sendMessage({ type: "CHANGELOG_SEEN" }).catch(() => {});
  }

  init();
})();
