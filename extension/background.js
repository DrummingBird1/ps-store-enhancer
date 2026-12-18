/**
 * PS Store Enhancer — Background Service Worker
 *
 * Message API reference: .github/MESSAGING.md (a unit test keeps it in sync with HANDLERS below).
 */
// Load order matters: match/helpers/cache/diag first (pure or storage-only), then the modules
// that use them.
// (Chrome service worker. A Firefox-style event page lists the same files in its manifest instead.)
if (typeof importScripts === "function") {
  importScripts("match.js", "helpers.js", "data/product-types.js", "store-adapter.js", "cache.js", "diag.js", "net.js", "cheapshark.js", "psn.js", "store/page-data.js", "data/db.js", "data/migrations.js", "data/history.js", "alerts/engine.js", "data/verdict.js", "data/library.js", "data/plans.js", "data/backup.js");
}

// webRequest listeners only work for the worker's own requests when they exist from the moment the
// worker starts, so this runs at the top level (it does nothing until the optional permission is granted).
PSN.installRedirectObserver();
PSN.installNoOriginRule();

// Finished before any message or alarm is handled: storage locked, old tokens moved, an interrupted connect undone.
const started = PSN.start()
  .catch((e) => console.error("[PSE/bg] start-up failed:", e))
  .then(moveHistory);

/** Prices recorded before 4.0 go into the database. If that fails they stay where they are, and the next start tries again. */
async function moveHistory() {
  try {
    const r = await PSEMigrations.run({ storage: chrome.storage.local, sync: chrome.storage.sync, db: PSEDb, upgradeWish });
    if (r.ran && (r.points || r.skipped)) PSEDiag.log("history", "moved", { games: r.games, points: r.points, skipped: r.skipped });
  } catch (e) {
    PSEDiag.log("history", "move-failed", { message: e && e.message });
  }
}

const PSE_DEFAULTS_SYNC = {
  hideAddons: false, hideDlc: false, hideOwned: false,
  pspricesRegion: "", displayCurrency: "USD",
  theme: "auto",
  enableMetacritic: true, enablePriceHistory: true,
  enableTrophies: true, enableCrossPlatform: true,
  enableWishlist: true, enableSearchAutocomplete: true,
  enableSearchShortcut: true, enableTrophyRarity: false,
  digestMode: "instant", cardsCollapsed: false,
  tileBadges: true, pcPrices: true, dailyCheck: false, hasPlus: false, // both are the user's to say
  cardOrder: ["priceInsight", "crossPlatform", "trophies"], cardsHidden: []
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ──── Serialized storage writers (read-modify-write must not interleave) ──── */
function makeLock() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => {});
    return run;
  };
}
const withWishlistLock = makeLock();
const withSnapshotLock = makeLock();
const withOwnedLock = makeLock();
// One that needs several takes them in this order: wishlist, owned, snapshot.

/** Goes up when the user erases everything. Work that began before that must not write its results afterwards. */
let epoch = 0;

/* ──── Action icon badge ────
 * Precedence: wishlist deals ready to buy (green count) > unseen changelog (red dot) > clear.
 * Recomputed after anything that could change either signal. */
async function updateBadge() {
  try {
    const d = await chrome.storage.local.get(["wishlist", "pse_changelog_unseen"]);
    const readyCount = (d.wishlist || []).filter((i) => PSEAlerts.isReady(i)).length;
    if (readyCount > 0) {
      chrome.action.setBadgeText({ text: readyCount > 99 ? "99+" : String(readyCount) });
      chrome.action.setBadgeBackgroundColor({ color: "#6dc849" });
    } else if (d.pse_changelog_unseen) {
      chrome.action.setBadgeText({ text: "●" });
      chrome.action.setBadgeBackgroundColor({ color: "#ff4040" });
    } else {
      chrome.action.setBadgeText({ text: "" });
    }
  } catch {}
}

/** Opens the what's-new page of a version. When no window is open yet (an update applied in the background),
 *  the version is kept and the page opens at the next browser start instead. */
async function openWhatsNew(version) {
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`changelog.html?v=${encodeURIComponent(version)}#whats-new`) });
    await chrome.storage.local.remove("pse_whatsnew_tab");
  } catch (e) {
    console.warn("[PSE/bg] could not open the what's-new page now, will at the next start:", e);
    await chrome.storage.local.set({ pse_whatsnew_tab: version });
  }
}
chrome.runtime.onStartup.addListener(async () => {
  updateBadge();
  const d = await chrome.storage.local.get("pse_whatsnew_tab");
  if (d.pse_whatsnew_tab === chrome.runtime.getManifest().version) await openWhatsNew(d.pse_whatsnew_tab);
  else if (d.pse_whatsnew_tab) await chrome.storage.local.remove("pse_whatsnew_tab");
});

/* ──── alarms: checked on every start, because the browser may drop them; an existing one keeps its schedule ──── */
const ALARMS = {
  "pse-cache-purge": 360,
  "pse-psn-sync": 120,
  "pse-wishlist-check": 24 * 60,
  "pse-wishlist-digest": 7 * 24 * 60
};
const withAlarmLock = makeLock();
/** When each job last ran. Firefox forgets alarms when it closes: without this, a daily job would start its wait anew each time. */
const noteAlarmRun = (name) =>
  withAlarmLock(async () => {
    const { pse_alarm_runs: runs = {} } = await chrome.storage.local.get(["pse_alarm_runs"]);
    await chrome.storage.local.set({ pse_alarm_runs: { ...runs, [name]: Date.now() } });
  });
const ensureAlarms = () =>
  withAlarmLock(async () => {
    const { pse_alarm_runs: runs = {} } = await chrome.storage.local.get(["pse_alarm_runs"]);
    const now = Date.now();
    const next = { ...runs };
    for (const [name, periodInMinutes] of Object.entries(ALARMS)) {
      if (!(next[name] > 0 && next[name] <= now)) next[name] = now;
      if (await chrome.alarms.get(name)) continue;
      await chrome.alarms.create(name, { when: Math.max(now + 60000, next[name] + periodInMinutes * 60000), periodInMinutes });
    }
    if (Object.keys(ALARMS).some((name) => next[name] !== runs[name])) await chrome.storage.local.set({ pse_alarm_runs: next });
  });
ensureAlarms().catch((e) => console.warn("[PSE/bg] alarms:", e));

/* ──── tell open store pages when what they show has changed (they cannot see storage.local themselves) ──── */
const PAGE_KEYS = ["manual_owned", "psn_owned", "page_owned", "not_owned", "wishlist"];
const changedKeys = new Set();
let changedTimer = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const k of PAGE_KEYS) if (k in changes) changedKeys.add(k);
  if (!changedKeys.size || changedTimer) return;
  changedTimer = setTimeout(async () => {
    changedTimer = null;
    const keys = [...changedKeys];
    changedKeys.clear();
    try {
      for (const tab of await chrome.tabs.query({ url: "https://store.playstation.com/*" })) {
        Promise.resolve(chrome.tabs.sendMessage(tab.id, { type: "PSE_DATA_CHANGED", keys })).catch(() => {});
      }
    } catch { /* no store tab, or no access to the site */ }
  }, 300);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.pcPrices) return;
  try {
    chrome.contextMenus.update("pse-find-on-cheapshark", { visible: changes.pcPrices.newValue !== false }, () => void chrome.runtime.lastError);
  } catch { /* not there yet */ }
});

/* ──── lifecycle ──── */
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install" || details.reason === "update") {
    // Only what is missing is filled in: an install can find the settings of another computer in sync storage
    const current = await chrome.storage.sync.get(Object.keys(PSE_DEFAULTS_SYNC));
    const missing = Object.fromEntries(Object.entries(PSE_DEFAULTS_SYNC).filter(([k]) => current[k] === undefined));
    if (Object.keys(missing).length) await chrome.storage.sync.set(missing);
  }
  if (details.reason === "install") {
    await chrome.storage.local.set({ pse_tour_pending: true });
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  } else if (details.reason === "update") {
    // Every update, a patch too, opens the in-package "What's new" page and leaves a summary in the popup.
    // A reload in development keeps the same version and opens nothing.
    const next = chrome.runtime.getManifest().version;
    if (details.previousVersion && details.previousVersion !== next) {
      await chrome.storage.local.set({ pse_changelog_unseen: next });
      await openWhatsNew(next);
    }
  }
  updateBadge();
  // Register right-click context menu (idempotent). It opens CheapShark, so it goes away with the PC comparison switch
  const visible = await pcAllowed();
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "pse-find-on-cheapshark",
        title: chrome.i18n.getMessage("ctxMenuFind") || "Find on PS Store Enhancer",
        contexts: ["selection"],
        visible,
        documentUrlPatterns: ["https://store.playstation.com/*"]
      });
    });
  } catch (e) { console.warn("[PSE/bg] contextMenu setup failed:", e); }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  await started;
  await noteAlarmRun(alarm.name).catch(() => {});
  if (alarm.name === "pse-cache-purge") {
    await PSECache.purgeExpired();
    await pruneHistory();
  }
  if (alarm.name === "pse-psn-sync") {
    const s = await PSN.getStatus();
    if (s.connected && s.needsSync) await PSN.fetchLibrary();
  }
  if (alarm.name === "pse-wishlist-check") {
    await notifyReleases();
    await checkWishlistPrices();
  }
  if (alarm.name === "pse-wishlist-digest") await sendWishlistDigest();
});

/** Above the database's limit, forget games nobody follows. The wishlist and owned games are never touched. */
async function pruneHistory() {
  try {
    const { wishlist = [] } = await chrome.storage.local.get(["wishlist"]);
    const owned = await PSN.getMergedOwned();
    await withSnapshotLock(() => PSEHistory.prune([...wishlist.map((w) => w.name), ...owned], wishlist.map((w) => w.conceptId)));
  } catch (e) {
    PSEDiag.log("history", "prune-failed", { message: e && e.message });
  }
}

/* ──── context menu click ──── */
chrome.contextMenus.onClicked.addListener(async (info, _tab) => {
  if (info.menuItemId === "pse-find-on-cheapshark" && info.selectionText && (await pcAllowed())) {
    const q = info.selectionText.trim().substring(0, 100);
    if (q.length < 2) return;
    chrome.tabs.create({ url: `https://www.cheapshark.com/browse?title=${encodeURIComponent(q)}` });
  }
});

/* ──── wishlist notification click → open the game's store page ──── */
// notification-id → store URL map lives in storage.session (survives SW restarts,
// cleared when the browser closes).
async function rememberNotifTarget(notifId, url) {
  if (!url) return;
  try {
    const d = await chrome.storage.session.get(["notif_targets"]);
    const map = d.notif_targets || {};
    map[notifId] = url;
    await chrome.storage.session.set({ notif_targets: map });
  } catch {}
}

function isSafeStoreUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "store.playstation.com";
  } catch { return false; }
}

chrome.notifications.onClicked.addListener(async (notifId) => {
  // price alerts (pse-wl-), pre-order drops (pse-pre-) and release days (pse-rel-) all open the game's page
  if (!/^pse-(wl|pre|rel)-/.test(notifId)) return;
  try {
    const d = await chrome.storage.session.get(["notif_targets"]);
    const map = d.notif_targets || {};
    const url = map[notifId];
    if (url && isSafeStoreUrl(url)) {
      chrome.tabs.create({ url });
    }
    delete map[notifId];
    await chrome.storage.session.set({ notif_targets: map });
  } catch {}
  chrome.notifications.clear(notifId);
});

/* ──── message router ──── */
/** What the content script may ask for. Everything else is for the extension's own pages (see MESSAGING.md). */
const STORE_PAGE_MESSAGES = new Set([
  "FETCH_CROSS_PLATFORM", "FETCH_REVIEW_SCORES", "FETCH_PRICE_INSIGHT", "FETCH_PSN_TROPHY", "FETCH_TROPHY_RARITY",
  "FETCH_SEARCH_SUGGESTIONS", "GET_RATES", "PS_PRICE_HISTORY", "RECORD_PS_PRICE", "RECORD_PS_PRICES", "TILE_BADGES", "SET_WISHLIST_TARGET", "SET_DAILY_CHECK",
  "GET_MERGED_OWNED", "IS_GAME_OWNED", "ADD_MANUAL_OWNED", "REMOVE_MANUAL_OWNED", "PAGE_SAYS_OWNED",
  "ADD_WISHLIST", "REMOVE_WISHLIST", "GET_WISHLIST", "IS_IN_WISHLIST",
  "GET_PAGE_STATE", "SET_PAGE_STATE", "CHANGELOG_SEEN", "OPEN_CHANGELOG", "DIAG_LOG"
]);

/** "page" (popup, Settings…), "store" (our content script on the PlayStation Store) or null. */
function senderKind(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return null;
  const url = String(sender.url || "");
  if (url.startsWith(chrome.runtime.getURL(""))) return "page";
  return sender.tab && isSafeStoreUrl(url) ? "store" : null;
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg?.type || !Object.hasOwn(HANDLERS, msg.type)) return false;
  const handler = HANDLERS[msg.type];
  const kind = senderKind(sender);
  if (!kind || (kind === "store" && !STORE_PAGE_MESSAGES.has(msg.type))) {
    PSEDiag.log("router", "refused", { type: msg.type, from: kind || "unknown" });
    respond({ ok: false, success: false, error: "forbidden" });
    return true;
  }
  started
    .then(() => handler(msg))
    .then(respond)
    .catch((err) => {
      console.error(`[PSE/bg] handler "${msg.type}" failed:`, err);
      PSEDiag.log("router", "handler-failed", { type: msg.type, message: err?.message });
      respond({ success: false, error: err?.message || String(err) });
    });
  return true;
});

/**
 * The name to look a game up by on the PC side. The page's own English name when it has one; a name in another
 * alphabet without one is not looked up at all ("no match"), because a guess would show another game's price.
 */
async function pcName(gameName, game) {
  const ref = PSEHistory.cleanRef(game);
  if (ref && /^en-/.test(ref.locale || "")) return gameName;
  if (ref && ref.englishName) return ref.englishName;
  if (/\p{Script=Latin}/u.test(gameName)) return gameName;
  const key = PSEMatch.titleKey(gameName);
  const known = (await PSEDb.allGames().catch(() => [])).find((g) => g.englishName && Object.values(g.names).some((n) => PSEMatch.titleKey(n) === key));
  return known ? known.englishName : null;
}

/** Look a game up on CheapShark and record today's real price for the local price trend. */
async function bundleFor(pageName, game) {
  if (!(await pcAllowed())) return { found: false, query: pageName };
  const gameName = await pcName(pageName, game);
  if (!gameName) return { found: false, query: pageName };
  const gen = epoch;
  const b = await CheapShark.lookup(gameName);
  if (gen !== epoch) { // everything was erased meanwhile: the answer just cached goes too
    await PSECache.clearAll();
    return { found: false, query: pageName };
  }
  if (b.found && b.cheapest != null) {
    withSnapshotLock(async () => { if (gen === epoch) await PSEHistory.recordPc(gameName, b.cheapest); }).catch((e) => PSEDiag.log("history", "write-failed", { message: e && e.message }));
  }
  return b;
}

/** A PS Store price reported by the page, or undefined when it isn't a sane { amount, currency }. */
function cleanImport(g) {
  if (!g || typeof g !== "object") return null;
  const name = typeof g.name === "string" ? g.name.trim().slice(0, 200) : "";
  const link = PSELibrary.readLink(g.storeUrl);
  if (!name && !link) return null;
  const ids = link ? PSEHistory.cleanRef({ ...g, region: link.region, locale: link.locale, productId: g.productId || link.productId, conceptId: g.conceptId || link.conceptId }) : null;
  return {
    name, ...(link ? { storeUrl: link.storeUrl } : {}), ...(ids ? { conceptId: ids.conceptId, productId: ids.productId, region: ids.region, locale: ids.locale } : {}),
    ...(ids && ids.englishName ? { englishName: ids.englishName } : {}),
    ...(Number(g.amount) > 0 && g.currency ? { amount: Number(g.amount), currency: String(g.currency), orig: Number(g.orig) || null } : {})
  };
}

function validPsPrice(p) {
  const amount = Number(p && p.amount);
  const currency = String((p && p.currency) || "").toUpperCase();
  if (!(amount > 0) || !/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency)) return undefined;
  return { amount, currency, seenAt: Date.now() };
}

/** The "Compare with PC prices" switch. When it is off, nothing is sent to CheapShark. */
const pcAllowed = async () => (await chrome.storage.sync.get(["pcPrices"])).pcPrices !== false;

/** A game's store page address without query string or fragment, or null when it is not a store.playstation.com page. */
function cleanStoreUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "store.playstation.com") return null;
    return `https://store.playstation.com${u.pathname}`;
  } catch {
    return null;
  }
}

const regionOfUrl = (url) => {
  const clean = cleanStoreUrl(url);
  return clean ? PSEHelpers.regionFromStorePath(new URL(clean).pathname) : null;
};

/** A wishlist entry from before 4.0 in today's shape. An address that is not a store page is dropped, the game stays. */
function upgradeWish(item) {
  item.storeUrl = cleanStoreUrl(item.storeUrl);
  return asWish(item);
}

/** An entry as the code expects it. One without store ids still belongs to the country in its saved address. */
function asWish(item) {
  PSEAlerts.upgrade(item);
  const region = item.region ? null : regionOfUrl(item.storeUrl);
  if (region) item.region = region;
  return item;
}

async function readWishlist() {
  const { wishlist } = await chrome.storage.local.get(["wishlist"]);
  return (Array.isArray(wishlist) ? wishlist : []).map(asWish);
}

/** The store ids kept on a wishlist entry. */
const idsOf = (ref) => (ref ? { conceptId: ref.conceptId, productId: ref.productId, region: ref.region } : {});

/** Not known to be about two different countries. Product ids are shared between countries, prices are not. */
const sameCountry = (g, region) => !g.region || !region || g.region === region;

/** Which entry a page of ours means: its ids or, for an entry without any, at least its country. */
const wishRef = (game) => PSEHistory.cleanRef(game) || (game && /^[A-Z]{2}$/.test(String(game.region)) ? { region: game.region } : null);

/**
 * The wishlist entry for a page, in that page's country: the same product or, when one side has no ids (added before
 * 4.0, or a page that could not be read), the same name. An entry from another country is another entry.
 */
function findWish(all, name, ref) {
  const list = all.filter((g) => sameCountry(g, ref && ref.region));
  const named = (g) => PSEMatch.sameGame(g.name, name || "") || !!(ref && ref.englishName && g.englishName && PSEMatch.titleKey(g.englishName) === PSEMatch.titleKey(ref.englishName));
  if (ref && ref.productId) {
    const exact = list.find((g) => g.productId === ref.productId);
    if (exact) return exact;
    return list.find((g) => !g.productId && named(g));
  }
  return list.find((g) => g.name === name && !g.productId) || list.find((g) => g.name === name) || list.find(named);
}

/**
 * The entry a price belongs to. Stricter than findWish: same country, same edition, and only when it can be one entry.
 * When the country is not known on one side, at least the currency has to fit.
 */
function wishForPrice(all, name, ref, { currency = null, region = null } = {}) {
  const from = (ref && ref.region) || region;
  const list = all.filter((g) => sameCountry(g, from) && ((g.region && from) || !currency || !g.psPrice || g.psPrice.currency === currency));
  const exact = ref && ref.productId && list.find((g) => g.productId === ref.productId);
  if (exact) return exact;
  const key = PSEMatch.titleKey(name || "");
  const same = list.filter((g) => {
    if (g.productId && ref && ref.productId) return false;
    return PSEMatch.titleKey(g.name) === key;
  });
  return same.length === 1 ? same[0] : null;
}

const HANDLERS = {
  FETCH_CROSS_PLATFORM: async (m) => {
    if (!m.gameName) return { success: false, error: "No game name" };
    const b = await bundleFor(m.gameName, m.game);
    if (!b.found) return { success: true, data: { found: false } };
    return { success: true, fromCache: !!b.fromCache, data: { found: true, title: b.title, edition: b.edition, deals: b.deals } };
  },
  FETCH_REVIEW_SCORES: async (m) => {
    if (!m.gameName) return { success: false };
    const b = await bundleFor(m.gameName, m.game);
    if (!b.found) return { success: true, data: { found: false } };
    return { success: true, fromCache: !!b.fromCache, data: { found: true, title: b.title, ...b.ratings } };
  },
  FETCH_PRICE_INSIGHT: async (m) => {
    if (!m.gameName) return { success: false };
    const b = await bundleFor(m.gameName, m.game);
    if (!b.found) return { success: true, data: { found: false } };
    await withSnapshotLock(async () => {}); // let the price bundleFor just recorded land first
    const points = await PSEHistory.pcPoints(b.query || m.gameName).catch(() => []);
    return {
      success: true,
      fromCache: !!b.fromCache,
      data: {
        found: true,
        title: b.title,
        edition: b.edition,
        cheapest: b.cheapest,
        cheapestStore: b.cheapestStore,
        cheapestEver: b.cheapestEver,
        low: PSEHelpers.lowStatus(b.cheapest, b.cheapestEver && b.cheapestEver.price),
        trend: PSEHelpers.trendFromSnapshots(points, Date.now(), 30),
        points
      }
    };
  },
  FETCH_PSN_TROPHY: (m) => handlePsnTrophy(m.gameName),
  FETCH_TROPHY_RARITY: (m) => handleTrophyRarity(m.gameName),
  FETCH_SEARCH_SUGGESTIONS: (m) => handleSearchSuggestions(m.query),
  OPEN_CHANGELOG: async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL("changelog.html") });
    return { ok: true };
  },
  CHANGELOG_SEEN: async () => {
    await chrome.storage.local.remove("pse_changelog_unseen");
    updateBadge();
    return { ok: true };
  },
  /* The content script cannot read storage.local: these are the few small things it keeps there. */
  GET_PAGE_STATE: async () => {
    const d = await chrome.storage.local.get(["pse_collapsed", "pse_tour_pending", "pse_changelog_unseen", "pse_rate"]);
    return { collapsed: d.pse_collapsed || {}, tourPending: !!d.pse_tour_pending, changelogUnseen: d.pse_changelog_unseen || null, rate: d.pse_rate || {} };
  },
  SET_PAGE_STATE: async (m) => {
    const set = {};
    if (m.collapsed && typeof m.collapsed === "object") {
      set.pse_collapsed = Object.fromEntries(PSE_DEFAULTS_SYNC.cardOrder.filter((k) => k in m.collapsed).map((k) => [k, !!m.collapsed[k]]));
    }
    if (m.rate && typeof m.rate === "object") {
      set.pse_rate = { views: Number(m.rate.views) || 0, first: Number(m.rate.first) || 0, done: !!m.rate.done };
    }
    if (Object.keys(set).length) await chrome.storage.local.set(set);
    if (m.tourPending === false) await chrome.storage.local.remove("pse_tour_pending");
    return { ok: true };
  },
  GET_MERGED_OWNED: () => PSN.getMergedOwned().then((list) => ({ list })),
  PURGE_CACHE: () => PSECache.purgeExpired().then(() => ({ ok: true })),
  CLEAR_CACHE: () => PSECache.clearAll().then((n) => ({ ok: true, removed: n })),
  CACHE_STATS: () => PSECache.getStats(),
  PSN_AUTHENTICATE: (m) => PSN.authenticate(m.npsso, { stay: m.stay === true }),
  PSN_AUTO_DETECT: () => PSN.detect(),
  PSN_CONNECT_DETECTED: (m) => PSN.connectDetected({ stay: m.stay === true }),
  PSN_FETCH_LIBRARY: () => PSN.fetchLibrary(),
  PSN_STATUS: () => PSN.getStatus(),
  PSN_DISCONNECT: () => withOwnedLock(() => PSN.disconnect()),
  ADD_MANUAL_OWNED: (m) =>
    withOwnedLock(async () => {
      const d = await chrome.storage.local.get(["manual_owned", "not_owned"]);
      const list = d.manual_owned || [];
      const names = (Array.isArray(m.gameNames) ? m.gameNames : [m.gameName]).map((n) => String(n || "").trim().slice(0, 200)).filter(Boolean).slice(0, 2000);
      if (!names.length) return { ok: false };
      const have = new Set(list.map((g) => PSEMatch.titleKey(g)));
      const added = names.filter((n) => { const k = PSEMatch.titleKey(n); return k && !have.has(k) && have.add(k); });
      list.push(...added);
      list.sort((a, b) => a.localeCompare(b));
      const notOwned = (d.not_owned || []).filter((g) => !names.some((n) => PSEMatch.sameGame(g, n)));
      await chrome.storage.local.set({ manual_owned: list, ...(notOwned.length !== (d.not_owned || []).length ? { not_owned: notOwned } : {}) });
      return { ok: true, list, added };
    }),
  /** Also works for a game that a sync or the store reported: it stays off the list when that repeats. */
  REMOVE_MANUAL_OWNED: (m) =>
    withOwnedLock(async () => {
      const d = await chrome.storage.local.get(["manual_owned", "psn_owned", "page_owned", "not_owned"]);
      const name = String(m.gameName || "");
      const same = (g) => PSEMatch.sameGame(g, name);
      const list = (d.manual_owned || []).filter((g) => !same(g));
      const set = { manual_owned: list };
      const reported = [...(d.psn_owned || []), ...(d.page_owned || [])].filter(same);
      if (reported.length) set.not_owned = [...new Set([...(d.not_owned || []), ...reported])];
      await PSN.noteRemoved(reported);
      await chrome.storage.local.set(set);
      return { ok: true, list };
    }),
  /** The store's own page says this signed-in visitor has the game. See OWNED_FROM_PAGE in store-adapter.js. */
  PAGE_SAYS_OWNED: (m) =>
    withOwnedLock(async () => {
      const name = String(m.gameName || "").trim().slice(0, 200);
      if (!name) return { ok: false };
      const list = (await chrome.storage.local.get(["page_owned"])).page_owned || [];
      if (!list.some((g) => PSEMatch.titleKey(g) === PSEMatch.titleKey(name))) {
        await chrome.storage.local.set({ page_owned: [...list, name].slice(-5000) });
      }
      return { ok: true };
    }),
  IS_GAME_OWNED: async (m) => {
    const merged = await PSN.getMergedOwned();
    return { owned: merged.some((g) => PSEMatch.sameGame(g, m.gameName || "")) };
  },

  /* ──── Wishlist ──── */
  ADD_WISHLIST: async (m) => {
    const name = (m.gameName || "").trim();
    if (!name) return { ok: false };
    const gen = epoch;
    const ref = PSEHistory.cleanRef(m.game);
    const known = await readWishlist();
    if (findWish(known, name, ref)) return { ok: false, error: "wishlistAlreadyAdded", list: known };
    // Asked before the list is read for writing: nothing waits for the network, and nothing old is written back after it
    let current = null;
    try {
      const b = await bundleFor(name, m.game);
      if (b.found) current = { price: b.cheapest, savings: b.deals[0] ? b.deals[0].savings : null, store: b.cheapestStore };
    } catch {}
    return withWishlistLock(async () => {
      if (gen !== epoch) return { ok: false };
      const list = await readWishlist();
      if (findWish(list, name, ref)) return { ok: false, error: "wishlistAlreadyAdded", list };
      list.push({
        name,
        ...idsOf(ref),
        ...(ref && ref.englishName ? { englishName: ref.englishName } : {}),
        storeUrl: cleanStoreUrl(m.storeUrl),
        addedAt: Date.now(),
        targets: PSEAlerts.targetsOf(m),
        note: "",
        psPrice: validPsPrice(m.psPrice),
        lastCheckedPrice: current ? current.price : null,
        lastSavings: current ? current.savings : null,
        lastCheapestStore: current ? current.store : null,
        lastCheckedAt: Date.now(),
        armed: {}
      });
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return { ok: true, list, currentPrice: current ? current.price : null };
    });
  },
  REMOVE_WISHLIST: (m) =>
    withWishlistLock(async () => {
      const all = await readWishlist();
      const gone = findWish(all, m.gameName, wishRef(m.game));
      const list = all.filter((g) => g !== gone);
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return { ok: true, list };
    }),

  /* ──── The full list (dashboard.html) ──── */
  OPEN_DASHBOARD: async (m) => {
    if (Array.isArray(m.games)) await chrome.storage.session.set({ pse_import: m.games.slice(0, PSELibrary.MAX_ITEMS).map(cleanImport).filter(Boolean) });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${m.games ? "#add" : ""}`) });
    return { ok: true };
  },
  GET_LIBRARY: async () => {
    const [wishlist, local, sync] = await Promise.all([
      readWishlist(), chrome.storage.local.get(["psn_owned", "page_owned", "manual_owned"]), chrome.storage.sync.get(["hasPlus", "dailyCheck"])
    ]);
    const { games, points } = await PSEDb.exportAll().catch(() => ({ games: [], points: [] }));
    const series = PSELibrary.summarise(points);
    const now = Date.now();
    const gameOf = new Map(games.map((g) => [g.id, g]));
    const nameOf = new Map(wishlist.map((w) => [PSEMatch.titleKey(w.name), w.name]));
    const history = [...series.values()].map((x) => {
      const g = gameOf.get(x.gameId) || {};
      const names = Object.values(g.names || {});
      return { ...x, name: nameOf.get(g.titleKey) || names[names.length - 1] || g.englishName || g.titleKey || x.gameId.replace(/^[cn]:/, ""), region: /^[A-Z]{2}\|/.test(x.series) ? x.series.slice(0, 2) : null };
    });
    const wishes = wishlist.map((w) => {
      const currency = w.psPrice ? w.psPrice.currency : null;
      const ids = [w.region && w.productId && `${w.region}|${w.productId}`, w.region && w.conceptId && `${w.region}|concept-${w.conceptId}`, currency && `old|ps_${currency}_${PSEMatch.titleKey(w.name)}`];
      const own = ids.map((id) => series.get(id)).find((x) => x && (!currency || x.currency === currency));
      return { ...w, series: own ? own.series : null, low: own && own.days > 1 ? own.low : null, ready: PSEAlerts.isReady(w, now), sale: PSEAlerts.onSale(w, now), check: PSEAlerts.checkStatus(w, now) };
    });
    const merged = new Set(await PSN.getMergedOwned());
    const manual = new Set((local.manual_owned || []).map((n) => PSEMatch.titleKey(n)));
    const plans = await chrome.storage.local.get(["purchases", "budget"]);
    return {
      ok: true, wishlist: wishes, history, owned: [...merged].map((name) => ({ name, manual: manual.has(PSEMatch.titleKey(name)) })), hasPlus: !!sync.hasPlus, dailyCheck: !!sync.dailyCheck,
      purchases: plans.purchases || [], budget: plans.budget || null
    };
  },
  /* ──── Purchases, priorities, groups and the budget (dashboard.html) ──── */
  /**
   * A game bought: kept with its price. `fromWishlist` takes the entry off the wishlist (UNDO_REMOVE brings it back);
   * `markOwned` adds it to the owned games.
   */
  ADD_PURCHASE: (m) =>
    withWishlistLock(() => withOwnedLock(async () => {
      const p = PSEPlans.cleanPurchase(m.purchase);
      if (!p) return { ok: false, error: "purchaseInvalid" };
      const list = m.fromWishlist ? await readWishlist() : null;
      const item = list && findWish(list, m.fromWishlist.name, wishRef(m.fromWishlist));
      // An entry already gone (removed in another tab) does not lose the purchase: it is kept, nothing is taken off.
      // A second click on the same form cannot get here: the form's button is off while it sends.
      const d = await chrome.storage.local.get(["purchases", "manual_owned"]);
      const purchases = [...(Array.isArray(d.purchases) ? d.purchases : []), p].slice(-PSEPlans.MAX_PURCHASES);
      const set = { purchases };
      let removed = false;
      if (m.markOwned) {
        const owned = Array.isArray(d.manual_owned) ? d.manual_owned : [];
        if (!owned.some((n) => PSEMatch.sameGame(n, p.name))) set.manual_owned = [...owned, p.name].sort((a, b) => a.localeCompare(b));
      }
      if (item) {
        set.wishlist = list.filter((w) => w !== item);
        removed = true;
      }
      // Undo takes back all of it: the entry returns, the purchase and the owned game it added go
      await chrome.storage.session.set({ pse_undo: { wishlist: item ? [{ at: list.indexOf(item), item }] : [], purchase: p.id, owned: set.manual_owned ? p.name : null } });
      await chrome.storage.local.set(set);
      updateBadge();
      return { ok: true, purchase: p, removed };
    })),
  REMOVE_PURCHASE: (m) =>
    withWishlistLock(async () => {
      const list = (await chrome.storage.local.get(["purchases"])).purchases || [];
      const next = list.filter((p) => p.id !== m.id);
      await chrome.storage.local.set({ purchases: next });
      return { ok: true, removed: list.length - next.length };
    }),
  /** `priority` and `groups` of one wishlist entry; only the fields that are in the message change. */
  SET_WISH_META: (m) =>
    withWishlistLock(async () => {
      const list = await readWishlist();
      const item = findWish(list, m.gameName, wishRef(m.game));
      if (!item) return { ok: false };
      if ("priority" in m) {
        const p = PSEPlans.cleanPriority(m.priority);
        if (p) item.priority = p;
        else delete item.priority;
      }
      if ("groups" in m) {
        const g = PSEPlans.cleanGroups(m.groups);
        if (g.length) item.groups = g;
        else delete item.groups;
      }
      await chrome.storage.local.set({ wishlist: list });
      return { ok: true, priority: item.priority || null, groups: item.groups || [] };
    }),
  SET_BUDGET: async (m) => {
    const budget = m.budget == null ? null : PSEPlans.cleanBudget(m.budget);
    if (m.budget != null && !budget) return { ok: false };
    // Under the same lock as an import, so an import running now cannot write back a budget removed here
    await withWishlistLock(async () => {
      if (budget) await chrome.storage.local.set({ budget });
      else await chrome.storage.local.remove("budget");
    });
    return { ok: true, budget };
  },
  GET_SERIES: async (m) => ({ ok: true, points: (await PSEDb.rowsOf(String(m.series || ""))).filter((x) => !x.uncertain).sort((a, b) => a.day - b.day).map(PSEDb.toPoint) }),
  TAKE_IMPORT: async () => {
    const { pse_import: games } = await chrome.storage.session.get(["pse_import"]);
    await chrome.storage.session.remove(["pse_import"]);
    return { ok: true, games: games || [] };
  },
  /** Links that came without a name: the game's own page says it. At most 20 pages for one click. */
  NAME_LINKS: async (m) => {
    const out = [];
    let refused = 0;
    for (const g of (Array.isArray(m.games) ? m.games : []).slice(0, PAGES_PER_DAY)) {
      const link = PSELibrary.readLink(g && g.storeUrl);
      if (!link || refused >= 3) continue;
      await sleep(400);
      try {
        const resp = await PSENet.fetch(link.storeUrl, { credentials: "omit", redirect: "follow" });
        if (!resp.ok) { refused++; continue; }
        refused = 0;
        const html = await resp.text();
        const { data } = PSEPageData.fromHtml(html, { path: new URL(link.storeUrl).pathname });
        const ld = data && data.name ? null : PSEStore.readJsonLdFromHtml(html);
        const name = (data && data.name) || (ld && ld.name);
        if (!name) continue;
        const main = data && data.main;
        out.push({ ...link, name, ...(data ? { productId: data.productId || link.productId, conceptId: data.conceptId, englishName: data.englishName } : {}), ...(main && main.price != null ? { amount: main.price, currency: main.currency, orig: main.orig } : {}) });
      } catch (e) {
        refused++;
        PSEDiag.log("wishlist", "link-failed", { message: e && e.message });
      }
    }
    return { ok: true, games: out };
  },
  ADD_WISHES: (m) =>
    withWishlistLock(async () => {
      const list = await readWishlist();
      // Per country: the same product id is sold in several, and so is the same name
      const idKey = (w) => `${w.region || ""}|${w.productId}`;
      const nameKey = (w) => `${w.region || ""}|${PSEMatch.titleKey(w.name)}`;
      const products = new Set(list.filter((w) => w.productId).map(idKey));
      const titles = new Map();
      const anywhere = new Map(); // by name alone, for names that came without a country
      const index = (w) => { titles.set(nameKey(w), w); anywhere.set(PSEMatch.titleKey(w.name), w); };
      list.forEach(index);
      let added = 0;
      let known = 0;
      for (const raw of (Array.isArray(m.games) ? m.games : []).slice(0, PSELibrary.MAX_ITEMS)) {
        const g = cleanImport(raw);
        if (!g || !g.name) continue;
        const same = titles.get(nameKey(g)) || titles.get(nameKey({ name: g.name })) || (g.region ? null : anywhere.get(PSEMatch.titleKey(g.name)));
        if ((g.productId && products.has(idKey(g))) || (same && !(g.productId && same.productId && g.productId !== same.productId))) { known++; continue; }
        const price = validPsPrice({ amount: g.amount, currency: g.currency });
        const item = {
          name: g.name, ...idsOf(PSEHistory.cleanRef(g)), ...(g.englishName ? { englishName: g.englishName } : {}), storeUrl: g.storeUrl || null,
          addedAt: Date.now(), targets: [], note: "", psPrice: price && { ...price, orig: g.orig > price.amount ? g.orig : null },
          lastCheckedPrice: null, lastSavings: null, lastCheapestStore: null, lastCheckedAt: null, armed: {}
        };
        list.push(item);
        index(item);
        if (g.productId) products.add(idKey(item));
        added++;
      }
      await chrome.storage.local.set({ wishlist: list });
      return { ok: true, added, known };
    }),
  /** Removes many at once and keeps them in memory, so UNDO_REMOVE can bring back exactly what was there. */
  REMOVE_MANY: async (m) => {
    const games = Array.isArray(m.games) ? m.games : [];
    let removed = 0;
    if (m.from === "wishlist") {
      await withWishlistLock(async () => {
        const list = await readWishlist();
        const gone = new Set();
        for (const g of games) {
          const item = list.find((w) => !gone.has(w) && (g.region || null) === (w.region || null) && (g.productId ? w.productId === g.productId : !w.productId && w.name === g.name));
          if (item) gone.add(item);
        }
        removed = gone.size;
        await chrome.storage.session.set({ pse_undo: { wishlist: [...gone].map((w) => ({ at: list.indexOf(w), item: w })) } });
        await chrome.storage.local.set({ wishlist: list.filter((w) => !gone.has(w)) });
      });
    } else if (m.from === "owned") {
      await withOwnedLock(async () => {
        const keys = new Set(games.map((g) => PSEMatch.titleKey(g.name)));
        const is = (n) => keys.has(PSEMatch.titleKey(n));
        const d = await chrome.storage.local.get(["manual_owned", "psn_owned", "page_owned", "not_owned"]);
        const manual = (d.manual_owned || []).filter(is);
        const reported = [...new Set([...(d.psn_owned || []), ...(d.page_owned || [])].filter(is))];
        removed = keys.size;
        await chrome.storage.session.set({ pse_undo: { manual, reported } });
        await PSN.noteRemoved(reported);
        await chrome.storage.local.set({ manual_owned: (d.manual_owned || []).filter((n) => !is(n)), not_owned: [...new Set([...(d.not_owned || []), ...reported])] });
      });
    }
    updateBadge();
    return { ok: true, removed };
  },
  UNDO_REMOVE: async () => {
    const { pse_undo: u } = await chrome.storage.session.get(["pse_undo"]);
    if (!u) return { ok: false };
    await chrome.storage.session.remove(["pse_undo"]);
    if (u.wishlist) {
      await withWishlistLock(() => withOwnedLock(async () => {
        if (u.purchase) {
          const d = await chrome.storage.local.get(["purchases", "manual_owned"]);
          await chrome.storage.local.set({
            purchases: (d.purchases || []).filter((x) => x.id !== u.purchase),
            ...(u.owned ? { manual_owned: (d.manual_owned || []).filter((n) => n !== u.owned) } : {})
          });
        }
        const list = await readWishlist();
        for (const { at, item } of u.wishlist.slice().sort((a, b) => a.at - b.at)) {
          if (!list.some((w) => (w.region || null) === (item.region || null) && (item.productId ? w.productId === item.productId : w.name === item.name))) list.splice(Math.min(at, list.length), 0, item);
        }
        await chrome.storage.local.set({ wishlist: list });
      }));
    } else {
      await withOwnedLock(async () => {
        const d = await chrome.storage.local.get(["manual_owned", "not_owned"]);
        const back = new Set(u.reported);
        await chrome.storage.local.set({
          manual_owned: [...new Set([...(d.manual_owned || []), ...u.manual])].sort((a, b) => a.localeCompare(b)),
          not_owned: (d.not_owned || []).filter((n) => !back.has(n))
        });
      });
    }
    updateBadge();
    return { ok: true };
  },
  GET_WISHLIST: async () => ({ list: await readWishlist() }),
  /** `targets` replaces all of them; `targetPrice` / `targetPercent` change only that PC target; `note` only the note. */
  SET_WISHLIST_TARGET: (m) =>
    withWishlistLock(async () => {
      const list = await readWishlist();
      const item = findWish(list, m.gameName, wishRef(m.game));
      if (!item) return { ok: false };
      if ("note" in m) item.note = String(m.note || "").slice(0, 200);
      const out = { ok: true, list };
      const before = JSON.stringify(item.targets);
      if (Array.isArray(m.targets)) item.targets = PSEAlerts.cleanTargets(m.targets);
      for (const [field, kind] of [["targetPrice", "price"], ["targetPercent", "percent"]]) {
        if (!(field in m)) continue;
        const rest = item.targets.filter((t) => !(t.platform === "pc" && t.kind === kind));
        item.targets = PSEAlerts.cleanTargets([...rest, { platform: "pc", kind, value: m[field] }]);
      }
      if (JSON.stringify(item.targets) !== before) {
        // a new target starts the price alerts afresh; the pre-order low already told stays told
        item.armed = item.armed && item.armed.preorder ? { preorder: item.armed.preorder } : {};
        item.digestPending = false;
        const ps = item.targets.filter((t) => t.platform === "ps");
        if (ps.length) {
          // Met already: the user is looking at it, so it is said on the page and not sent as an alert
          const seen = await seenPrices(item);
          const r = item.psPrice ? PSEAlerts.evaluate({ targets: ps, reading: readingOf(item.psPrice, item.region), seen, armed: null }) : null;
          if (r && r.hit) {
            item.armed.ps = r.armed;
            out.met = r.hit.price;
          }
          const s = await chrome.storage.sync.get(["dailyCheck", "hasPlus"]);
          const includePlus = ps.some((t) => t.includePlus);
          if (includePlus !== !!s.hasPlus) await chrome.storage.sync.set({ hasPlus: includePlus });
          const asked = (await chrome.storage.local.get(["pse_daily_asked"])).pse_daily_asked;
          out.askDaily = !asked && !s.dailyCheck;
        }
      }
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return out;
    }),
  SET_DAILY_CHECK: async (m) => {
    await chrome.storage.local.set({ pse_daily_asked: true });
    await chrome.storage.sync.set({ dailyCheck: m.on === true });
    return { ok: true };
  },
  IS_IN_WISHLIST: async (m) => {
    const item = findWish(await readWishlist(), m.gameName, PSEHistory.cleanRef(m.game));
    if (!item) return { inWishlist: false };
    const { hasPlus } = await chrome.storage.sync.get(["hasPlus"]);
    return { inWishlist: true, targets: item.targets, region: item.region || null, hasPlus: !!hasPlus };
  },
  CHECK_WISHLIST_NOW: async () => { await checkWishlistPrices({ byUser: true }); return { ok: true }; },
  RECORD_PS_PRICE: (m) => handleRecordPsPrice(m),
  RECORD_PS_PRICES: (m) => handleRecordPsPrices(m),
  /* ──── Backup file ──── */
  EXPORT_BACKUP: async () => {
    const d = await chrome.storage.local.get(["wishlist", "manual_owned", "page_owned", "not_owned", "purchases", "budget"]);
    const notMine = new Set((d.not_owned || []).map((n) => PSEMatch.titleKey(n)));
    const settings = await chrome.storage.sync.get([...Object.keys(PSE_DEFAULTS_SYNC), "userLanguage"]);
    const { games, points } = await withSnapshotLock(() => PSEDb.exportAll());
    return {
      ok: true,
      backup: PSEBackup.build({
        version: chrome.runtime.getManifest().version, settings, wishlist: d.wishlist || [], owned: [...new Set([...(d.manual_owned || []), ...(d.page_owned || [])])].filter((n) => !notMine.has(PSEMatch.titleKey(n))),
        purchases: d.purchases || [], budget: d.budget || null, games, points
      })
    };
  },
  /** Without `apply` only says what the file would add. */
  IMPORT_BACKUP: async (m) => {
    const data = PSEBackup.read(m.backup, { defaults: PSE_DEFAULTS_SYNC, cleanRef: PSEHistory.cleanRef, idsOf, cleanStoreUrl, validPsPrice });
    if (!data) return { ok: false };
    const plan = await withWishlistLock(() => withOwnedLock(async () => {
      const d = await chrome.storage.local.get(["manual_owned", "purchases", "budget"]);
      data.wishlist.forEach(asWish); // the country of an entry without ids is in its address
      const pointKeys = new Set((await PSEDb.exportAll()).points.map((p) => `${p.series}\n${p.day}`));
      const next = PSEBackup.plan(data, { wishlist: await readWishlist(), owned: d.manual_owned || [], purchases: d.purchases || [], budget: d.budget || null, pointKeys });
      if (m.apply) {
        await withSnapshotLock(() => PSEDb.load({ games: next.games, points: next.points }));
        await chrome.storage.local.set({ wishlist: next.wishlist, manual_owned: next.owned, purchases: next.purchases, ...(next.budget ? { budget: next.budget } : {}) });
        if (m.settings) await chrome.storage.sync.set(data.settings);
      }
      return next;
    }));
    if (m.apply) updateBadge();
    return { ok: true, counts: plan.counts };
  },
  PS_PRICE_HISTORY: async (m) => {
    const currency = String(m.currency || "").toUpperCase();
    if (!m.gameName || !/^[A-Z]{3}$/.test(currency)) return { ok: false };
    await withSnapshotLock(async () => {}); // let a price recorded just now land first
    try {
      const points = await PSEHistory.psPoints({ name: m.gameName, ref: PSEHistory.cleanRef(m.game), currency });
      return { ok: true, currency, points, stats: PSEHelpers.psHistoryStats(points, Date.now()), ...(await judge(m, points, currency)) };
    } catch (e) {
      // The database does not open. What was recorded before 4.0 is still there to read; say that nothing is recorded now.
      PSEDiag.log("history", "read-failed", { message: e && e.message });
      const d = await chrome.storage.local.get(["pse_snapshots", PSEMigrations.BACKUP]);
      const old = d.pse_snapshots || (d[PSEMigrations.BACKUP] || {}).snapshots || {};
      const entry = old[`ps_${currency}_${PSEMatch.titleKey(m.gameName)}`];
      return { ok: true, offline: true, currency, points: (entry && entry.p) || [], stats: null };
    }
  },

  /** One short badge per tile of a list, from what is stored here; nothing is fetched. */
  TILE_BADGES: async (m) => {
    const items = (Array.isArray(m.items) ? m.items : []).slice(0, 100);
    const [list, owned, known] = await Promise.all([readWishlist(), PSN.getMergedOwned(), PSEHistory.followed()]);
    const ownedKeys = new Set(owned.map((g) => PSEMatch.baseKey(g)).filter(Boolean));
    const today = PSEHelpers.dayNumber(Date.now());
    const badges = [];
    for (const it of items) {
      const name = String((it && it.gameName) || "");
      const ref = PSEHistory.cleanRef({ productId: it && it.id, region: m.region, locale: m.locale });
      const amount = Number(it && it.amount);
      const currency = String((it && it.currency) || "").toUpperCase();
      const item = name ? wishForPrice(list, name, ref, { currency, region: m.region }) : null;
      if (item && amount > 0) {
        const reading = { platform: "ps", price: amount, orig: Number(it.orig) || null, pct: Number(it.pct) || null, plus: null, currency, region: ref && ref.region };
        const seen = await seenPrices({ ...item, psPrice: { currency } });
        if (item.targets.some((t) => t.platform === "ps" && PSEAlerts.meets(t, reading, seen) != null)) { badges.push("target"); continue; }
      }
      if (name && ownedKeys.has(PSEMatch.baseKey(name))) { badges.push("owned"); continue; }
      if (amount > 0 && ref && known.products.has(ref.productId)) {
        const points = await PSEHistory.psPoints({ name, ref, currency });
        const v = PSEVerdict.decide({ points, price: amount, orig: it.orig, today });
        if (v && v.code === "low") { badges.push("low"); continue; }
      }
      badges.push(item ? "wish" : null);
    }
    return { ok: true, badges };
  },

  /* ──── Currency conversion (Frankfurter) ──── */
  GET_RATES: async (m) => {
    const target = (m.target || "USD").toUpperCase();
    if (target === "USD") return { ok: true, base: "USD", rates: { USD: 1 }, fromCache: false };
    return getExchangeRates(target);
  },

  /* ──── Diagnostics & privacy ──── */
  DIAG_LOG: async (m) => {
    // From the content script: feature failures and "lookup not found" events. Rate-limited so a
    // broken page cannot flood the log; PSEDiag redacts anything secret-looking.
    if (!allowContentDiag()) return { ok: false };
    await PSEDiag.log("content", String(m.event || "event").slice(0, 40), m.details);
    return { ok: true };
  },
  DIAG_GET: async () => ({ entries: await PSEDiag.get() }),
  DIAG_CLEAR: async () => { await PSEDiag.clear(); return { ok: true }; },
  WIPE_ALL_DATA: async () => {
    epoch++; // a check or a lookup that is running now ends without writing
    // Under every lock, so whoever is in the middle of a write finishes first and is erased with the rest
    const ok = await withWishlistLock(() => withOwnedLock(() => withSnapshotLock(async () => {
      await PSN.disconnect();
      await PSEDiag.flush(); // pending log writes must not resurrect data after the clear
      await PSENet.flush();
      await chrome.storage.local.clear();
      const erased = await PSEDb.clear().catch(() => PSEDb.clear()).then(() => true, (e) => {
        console.error("[PSE/bg] history not erased:", e);
        return false;
      });
      try { await chrome.storage.session.clear(); } catch {}
      await chrome.storage.local.set({ pse_schema: PSEMigrations.SCHEMA, manual_owned: [], psn_owned: [], wishlist: [] });
      return erased;
    })));
    updateBadge();
    return { ok };
  }
};

/* ──── Wishlist price checker ──── */
const money = (amount, currency) => PSEHelpers.formatMoney(amount, currency, 1, chrome.i18n.getUILanguage ? chrome.i18n.getUILanguage() : undefined);

/** Tell the user that a target was met. `hit` is what PSEAlerts.evaluate found. */
async function notifyDeal(item, hit) {
  try {
    const notifId = `pse-wl-${PSEMatch.slugify(item.name)}-${Date.now()}`;
    const { target, price } = hit;
    const now = money(price, target.platform === "pc" ? "USD" : item.psPrice ? item.psPrice.currency : target.currency);
    let message;
    if (target.platform === "pc") {
      message = target.kind === "percent"
        ? chrome.i18n.getMessage("wishlistPercentDropBody", [item.name, String(Math.round(item.lastSavings)), now])
        : chrome.i18n.getMessage("alertPcPrice", [item.name, now, money(target.value, "USD")]);
    } else if (target.kind === "price") {
      message = chrome.i18n.getMessage("alertPrice", [item.name, now, money(target.value, target.currency)]);
    } else {
      message = chrome.i18n.getMessage(target.kind === "low" ? "alertLow" : "alertSale", [item.name, now]);
    }
    await chrome.notifications.create(notifId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: chrome.i18n.getMessage(target.platform === "pc" ? "wishlistPriceDropTitle" : "alertTitle") || "Price drop alert!",
      message: (message || `${item.name}: ${now}`).substring(0, 200)
    });
    await rememberNotifTarget(notifId, item.storeUrl);
    return true;
  } catch (e) {
    console.warn("[PSE] notification failed:", e);
    return false;
  }
}

/** A pre-order's price went down. Once per new low. */
async function notifyPreOrder(item, drop) {
  try {
    const notifId = `pse-pre-${PSEMatch.slugify(item.name)}-${Date.now()}`;
    await chrome.notifications.create(notifId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: chrome.i18n.getMessage("preOrderDropTitle") || "Pre-order price drop",
      message: (chrome.i18n.getMessage("preOrderDropText", [item.name, money(drop.from, drop.currency), money(drop.to, drop.currency)]) || `${item.name}: ${money(drop.to, drop.currency)}`).substring(0, 200)
    });
    await rememberNotifTarget(notifId, item.storeUrl);
    return true;
  } catch (e) {
    console.warn("[PSE] notification failed:", e);
    return false;
  }
}

/** Games of the wishlist that come out today (or came out since the last check): one alert each, once. */
async function notifyReleases(gen = epoch) {
  await withWishlistLock(async () => {
    if (gen !== epoch) return;
    const list = await readWishlist();
    const due = PSEPlans.dueReleases(list);
    if (!due.length) return;
    for (const item of due) {
      try {
        const notifId = `pse-rel-${PSEMatch.slugify(item.name)}-${Date.now()}`;
        await chrome.notifications.create(notifId, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon128.png"),
          title: chrome.i18n.getMessage("releaseOutTitle") || "Out now",
          message: (chrome.i18n.getMessage("releaseOutText", [item.name]) || `${item.name} is out`).substring(0, 200)
        });
        await rememberNotifTarget(notifId, item.storeUrl);
        item.releaseTold = item.release.day;
      } catch (e) {
        console.warn("[PSE] notification failed:", e);
      }
    }
    await chrome.storage.local.set({ wishlist: list });
  });
}

/** Check one entry's targets on one platform against a price that was just read; alerts when there is news. */
async function applyReading(item, reading, seen, mode) {
  const targets = item.targets.filter((t) => t.platform === reading.platform);
  item.armed = item.armed || {};
  const r = PSEAlerts.evaluate({ targets, reading, seen, armed: item.armed[reading.platform] || null });
  let told = false;
  if (r.event) {
    if (mode === "weekly") item.digestPending = true;
    else if (!(await notifyDeal(item, r.hit))) return false; // not told: stay ready to tell at the next reading
    told = true;
    PSEDb.addEvent({ gameId: item.conceptId ? `c:${item.conceptId}` : `n:${PSEMatch.titleKey(item.name)}`, type: "alert", at: Date.now(), platform: reading.platform, price: r.hit.price }).catch(() => {});
  }
  if (r.armed) item.armed[reading.platform] = r.armed;
  else delete item.armed[reading.platform];
  return told;
}

const readingOf = (p, region) => ({
  platform: "ps", price: p.amount, orig: p.orig, pct: p.pct, plus: p.plus, plusKnown: p.plusKnown, currency: p.currency, region: region || null,
  day: PSEHelpers.dayNumber(Date.now()), plusUntil: p.plus ? PSEAlerts.currentUntil({ ends: p.ends, seenAt: p.plusAt || p.seenAt }) : null
});

/** Lowest and highest recorded price of an entry; only looked up when one of its targets needs it. */
async function seenPrices(item) {
  if (!item.targets.some((t) => t.kind === "low") || !item.psPrice) return {};
  try {
    const ref = PSEHistory.cleanRef(item);
    const prices = (await PSEHistory.psPoints({ name: item.name, ref, currency: item.psPrice.currency })).map((p) => p[1]);
    return prices.length ? { low: Math.min(...prices), high: Math.max(...prices) } : {};
  } catch {
    return {};
  }
}

/** The verdict on the page's price, and the lowest recorded price of each edition on the page. */
async function judge(m, points, currency) {
  const name = m.gameName;
  const ref = PSEHistory.cleanRef(m.game);
  const last = points[points.length - 1];
  const today = PSEHelpers.dayNumber(Date.now());
  let verdict = null;
  if (last && last[0] >= today - 1) {
    const owned = (await PSN.getMergedOwned()).some((g) => PSEMatch.sameGame(g, name));
    const item = wishForPrice(await readWishlist(), name, ref, { currency });
    const reading = { platform: "ps", price: last[1], orig: last[2], pct: last[3], plus: last[5], currency, region: ref && ref.region };
    const before = points.slice(0, -1).map((p) => p[1]);
    const seen = before.length ? { low: Math.min(...before), high: Math.max(...before) } : {};
    const hit = item ? PSEAlerts.evaluate({ targets: item.targets.filter((t) => t.platform === "ps"), reading, seen, armed: null }).hit : null;
    verdict = PSEVerdict.decide({ points, price: last[1], orig: last[2], owned, target: hit, today });
  }
  const editionLows = {};
  for (const productId of ref ? ref.productIds : []) {
    const own = await PSEHistory.psPoints({ name: "", ref: { ...ref, productId }, currency });
    if (own.length >= 2) editionLows[productId] = Math.min(...own.map((p) => p[1]));
  }
  return { verdict, editionLows };
}

/**
 * Every PlayStation price, wherever it was read (the open page, a tile in a list, the daily check), comes through here:
 * into the history, onto the wishlist entry, and against that entry's targets.
 * @param {{name:string, ref:object|null, amount:number, currency:string, extras:object, source:string, storeUrl?:string|null}[]} readings
 */
async function observePsPrices(readings, gen = epoch) {
  await withSnapshotLock(async () => {
    if (gen !== epoch) return;
    for (const x of readings) await PSEHistory.recordPs({ ...x });
  }).catch((e) => PSEDiag.log("history", "write-failed", { message: e && e.message })); // the targets can still be checked
  await withWishlistLock(async () => {
    if (gen !== epoch) return;
    const list = await readWishlist();
    const mode = (await chrome.storage.sync.get(["digestMode"])).digestMode || "instant";
    let changed = false;
    for (const { name, ref, amount, currency, extras, storeUrl, release } of readings) {
      const item = wishForPrice(list, name, ref, { currency, region: regionOfUrl(storeUrl) });
      if (!item) continue;
      // Only the game's own page says when it comes out and whether it is a pre-order
      const rel = release ? PSEPlans.cleanRelease(release) : null;
      if (rel) {
        // A game already out when the extension first hears of its date is not announced days late
        if (!item.release && rel.day < PSEPlans.localDay()) item.releaseTold = rel.day;
        item.release = rel;
      }
      // Compared with the price before this reading, which is replaced below
      const drop = PSEPlans.preOrderDrop(item, { amount, currency }, Date.now());
      if (ref && !item.productId) Object.assign(item, idsOf(ref), ref.englishName ? { englishName: ref.englishName } : {});
      if (!item.storeUrl && storeUrl) item.storeUrl = cleanStoreUrl(storeUrl);
      // A tile in a list shows neither the Plus price nor the end of the sale. What the game's page said stays while the
      // rest of the price is the same, but a tile does not make the Plus price any newer (`plusAt`)
      const now = Date.now();
      const was = item.psPrice;
      const same = !extras.plusKnown && was && was.currency === currency && was.amount === amount && PSEAlerts.isCurrent(was, now) ? was : null;
      const plusAt = extras.plusKnown ? now : same ? same.plusAt || same.seenAt : null;
      const ends = extras.ends || (same && same.ends) || null;
      const plus = extras.plusKnown ? extras.plus : same && PSEAlerts.isCurrent({ ends, seenAt: plusAt }, now) ? same.plus : null;
      item.psPrice = { amount, currency, seenAt: now, orig: extras.orig, pct: extras.pct, plus: plus || null, ...(plus ? { plusAt } : {}), ends };
      item.psCheck = { at: Date.now(), ok: true };
      const told = await applyReading(item, readingOf({ ...item.psPrice, plusKnown: extras.plusKnown }, item.region), await seenPrices(item), mode);
      if (drop) {
        const low = { amount: drop.to, currency: drop.currency };
        // One alert per event: a target alert already told of this price, or the weekly digest will
        if (told) item.armed = { ...(item.armed || {}), preorder: low };
        else if (mode === "weekly") Object.assign(item, { digestPending: true, digestPreOrder: true, armed: { ...(item.armed || {}), preorder: low } });
        else if (await notifyPreOrder(item, drop)) item.armed = { ...(item.armed || {}), preorder: low };
      }
      changed = true;
    }
    if (changed) await chrome.storage.local.set({ wishlist: list });
  });
  updateBadge();
}

/**
 * The daily check, and "Check prices now" (`byUser`).
 * PC prices: in the background only for games with a PC target; a click checks the whole list.
 * PlayStation pages: in the background only after the user said yes to the daily check.
 */
async function checkWishlistPrices({ byUser = false } = {}) {
  const gen = epoch;
  const list = await readWishlist();
  if (!list.length) return;
  await checkPcPrices(byUser ? list : list.filter((i) => i.targets.some((t) => t.platform === "pc")), gen);
  // With price insight turned off, a click checks PC prices only; the daily check has its own yes
  const { dailyCheck, enablePriceHistory } = await chrome.storage.sync.get(["dailyCheck", "enablePriceHistory"]);
  if (dailyCheck === true || (byUser && enablePriceHistory !== false)) await checkPsPages(list, gen);
  updateBadge();
}

async function checkPcPrices(items, gen) {
  // The longest not asked about first, kept every ten games: a check that is cut short still got somewhere, and games
  // that are never found, or always fail, do not stand in front of the others every day
  const asked = (i) => Math.max(i.lastCheckedAt || 0, i.pcTriedAt || 0);
  const queue = items.slice().sort((a, b) => asked(a) - asked(b));
  let found = new Map();
  let failures = 0;
  for (const item of queue) {
    if (gen !== epoch) return;
    if (failures >= 3) break; // three in a row: the service is refusing or down, stop asking
    found.set(PSEMatch.titleKey(item.name), null);
    try {
      const b = await bundleFor(item.englishName || item.name);
      failures = 0;
      if (b.found && b.cheapest != null) {
        found.set(PSEMatch.titleKey(item.name), { price: b.cheapest, savings: b.deals[0] ? b.deals[0].savings : null, store: b.cheapestStore });
      }
    } catch (e) {
      failures++;
      PSEDiag.log("wishlist", "check-failed", { message: e && e.message });
    }
    if (found.size >= 10) {
      await savePcPrices(found, gen);
      found = new Map();
    }
    await sleep(150);
  }
  if (found.size) await savePcPrices(found, gen);
}

/** Onto the list as it is now, so edits made during the lookups are never overwritten. */
const savePcPrices = (found, gen) =>
  withWishlistLock(async () => {
    if (gen !== epoch) return;
    const list = await readWishlist();
    const mode = (await chrome.storage.sync.get(["digestMode"])).digestMode || "instant";
    for (const item of list) {
      const r = found.get(PSEMatch.titleKey(item.name));
      if (r === undefined) continue;
      item.pcTriedAt = Date.now();
      if (!r) continue;
      item.lastCheckedPrice = r.price;
      item.lastSavings = r.savings;
      item.lastCheapestStore = r.store;
      item.lastCheckedAt = Date.now();
      await applyReading(item, { platform: "pc", price: r.price, pct: r.savings, currency: "USD" }, {}, mode);
    }
    await chrome.storage.local.set({ wishlist: list });
  });

const PAGES_PER_DAY = 20;
let pagesRun = null;
/** Read the store pages of wishlisted games: at most 20 a day whoever asks, spaced, without cookies. */
function checkPsPages(list, gen) {
  if (pagesRun && pagesRun.gen === gen) return pagesRun.done;
  const run = { gen, done: readWishlistPages(list, gen).finally(() => { if (pagesRun === run) pagesRun = null; }) };
  pagesRun = run;
  return run.done;
}

async function readWishlistPages(list, gen) {
  const today = PSEHelpers.dayNumber(Date.now());
  const state = (await chrome.storage.local.get(["pse_ps_refresh"])).pse_ps_refresh || {};
  let used = state.day === today ? Number(state.used) || 0 : 0;
  const lastTry = (i) => Math.max(Number(i.psCheck && i.psCheck.at) || 0, Number(i.psPrice && i.psPrice.seenAt) || 0);
  const watched = (i) => i.targets.some((t) => t.platform === "ps");
  // Games with a target first, then whichever was not looked at for the longest time: a long list takes turns
  const queue = list
    .filter((i) => i.storeUrl && isSafeStoreUrl(i.storeUrl) && PSEHelpers.dayNumber(lastTry(i)) !== today)
    .sort((a, b) => watched(b) - watched(a) || lastTry(a) - lastTry(b));
  let failures = 0;
  for (const item of queue) {
    if (gen !== epoch) return;
    if (used >= PAGES_PER_DAY || failures >= 3) break; // three in a row: the store is refusing, stop asking
    used++;
    await chrome.storage.local.set({ pse_ps_refresh: { day: today, used } });
    await sleep(400);
    if (gen !== epoch) return;
    let result;
    try {
      result = await readStorePage(item);
    } catch (e) {
      result = { reason: "network", refused: true };
      PSEDiag.log("wishlist", "ps-page-failed", { message: e && e.message });
    }
    if (gen !== epoch) return;
    failures = result.refused ? failures + 1 : 0;
    if (result.reading) await observePsPrices([result.reading], gen);
    else await markUnread(item, result.reason);
  }
}

/** Fetch one entry's store page. The country is part of the address; no cookies are sent. */
async function readStorePage(item) {
  const resp = await PSENet.fetch(item.storeUrl, { credentials: "omit", redirect: "follow" });
  if (!resp.ok) {
    PSEDiag.log("wishlist", "ps-page-http-error", { status: resp.status });
    return { reason: `http-${resp.status}`, refused: true };
  }
  if (resp.url && !isSafeStoreUrl(resp.url)) return { reason: "redirected" };
  const path = new URL(item.storeUrl).pathname;
  const region = PSEHelpers.regionFromStorePath(path);
  if (resp.url && PSEHelpers.regionFromStorePath(new URL(resp.url).pathname) !== region) return { reason: "redirected" };
  const html = await resp.text();
  const { data } = PSEPageData.fromHtml(html, { path });
  if (data) {
    const own = (item.productId && data.editions.find((e) => e.productId === item.productId)) || (item.productId ? null : data.main);
    if (own && own.price != null) {
      const ref = PSEHistory.cleanRef({ ...data, productId: own.productId, englishName: own.englishName, productIds: data.editions.map((e) => e.productId), locale: (path.match(/^\/([a-z-]+)\//i) || [])[1] });
      const extras = psExtras({ orig: own.orig, pct: own.orig ? (1 - own.price / own.orig) * 100 : null, ends: own.ends, plus: own.plus, plusKnown: true }, own.price, own.currency);
      const release = own.release != null ? { day: own.release, preOrder: own.preOrder === true } : null;
      return { reading: { name: item.name, ref, storeUrl: item.storeUrl, amount: own.price, currency: own.currency, extras, source: "daily", release } };
    }
  }
  // The page's data could not be read: its JSON-LD names one price, used only when it names the same game
  const ld = PSEStore.readJsonLdFromHtml(html);
  if (!ld || ld.amount == null) return { reason: "no-price" };
  if (ld.name && PSEStore.normalizeName(ld.name) !== PSEStore.normalizeName(item.name)) return { reason: "other-game" };
  const ref = item.productId ? PSEHistory.cleanRef(item) : null;
  return { reading: { name: item.name, ref, storeUrl: item.storeUrl, amount: ld.amount, currency: ld.currency, extras: psExtras({}, ld.amount, ld.currency), source: "daily-ld" } };
}

/** The last check did not get a price. Shown as exactly that, so it never looks like "no sale". */
const markUnread = (seen, reason) =>
  withWishlistLock(async () => {
    const list = await readWishlist();
    const item = list.find((g) => g.name === seen.name && g.productId === seen.productId && g.region === seen.region);
    if (!item) return;
    item.psCheck = { at: Date.now(), ok: false, reason };
    await chrome.storage.local.set({ wishlist: list });
  });

async function sendWishlistDigest() {
  await withWishlistLock(async () => {
    const list = await readWishlist();
    // a target met and still met, or a pre-order whose price dropped this week
    const ready = list.filter((i) => i.digestPending && (i.digestPreOrder || PSEAlerts.isReady(i)));
    if (!ready.length) return;
    try {
      const names = ready.slice(0, 3).map((i) => i.name).join(", ");
      await chrome.notifications.create(`pse-wl-digest-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: chrome.i18n.getMessage("wishlistDigestTitle") || "Weekly wishlist digest",
        message: (chrome.i18n.getMessage("wishlistDigestBody", [String(ready.length), names]) || `${ready.length}: ${names}`).substring(0, 200)
      });
    } catch (e) { console.warn("[PSE] digest notification failed:", e); }
    for (const i of ready) Object.assign(i, { digestPending: false, digestPreOrder: false });
    await chrome.storage.local.set({ wishlist: list });
  });
}

/* ──── PS Store price seen on the page (recorded by the content script) ──── */
const diagBudget = { windowStart: 0, used: 0 };
function allowContentDiag() {
  const now = Date.now();
  if (now - diagBudget.windowStart > 60000) {
    diagBudget.windowStart = now;
    diagBudget.used = 0;
  }
  return ++diagBudget.used <= 20;
}

/** The optional sale details of a recorded price, each kept only when it is sane. */
function psExtras(m, amount, currency) {
  const today = PSEHelpers.dayNumber(Date.now());
  const orig = Number(m.orig);
  const pct = Number(m.pct);
  const ends = Number(m.ends);
  const plus = Number(m.plus);
  return {
    orig: orig > amount && PSEHelpers.isPlausiblePrice(orig, currency) ? orig : null,
    pct: pct >= 1 && pct <= 100 ? Math.round(pct) : null,
    ends: Number.isInteger(ends) && ends >= today - 1 && ends <= today + 3 * 365 ? ends : null,
    plus: plus > 0 && PSEHelpers.isPlausiblePrice(plus, currency) ? plus : null,
    plusKnown: m.plusKnown === true || plus > 0 // only a game's own page says that there is no Plus price
  };
}

/**
 * Prices read from a listing page (search, category). Only games whose history already exists or that are on the
 * wishlist get a point, so browsing search results does not fill the database with games nobody follows.
 */
async function handleRecordPsPrices(m) {
  const items = Array.isArray(m.items) ? m.items.slice(0, 60) : [];
  if (!items.length) return { ok: true, recorded: 0 };
  const wishlist = await readWishlist();
  const known = await PSEHistory.followed().catch(() => ({ products: new Set(), titles: new Set() }));
  const readings = [];
  for (const it of items) {
    const amount = Number(it && it.amount);
    const currency = String((it && it.currency) || "").toUpperCase();
    if (!it || !it.gameName || !/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency)) continue;
    const ref = PSEHistory.cleanRef({ productId: it.id, region: m.region, locale: m.locale });
    if (!known.titles.has(PSEMatch.titleKey(it.gameName)) && !(ref && known.products.has(ref.productId)) && !wishForPrice(wishlist, it.gameName, ref, { currency, region: m.region })) continue;
    readings.push({ name: it.gameName, ref, amount, currency, extras: psExtras(it, amount, currency), source: "listing" });
  }
  if (readings.length) await observePsPrices(readings);
  return { ok: true, recorded: readings.length };
}

async function handleRecordPsPrice(m) {
  const amount = Number(m.amount);
  const currency = String(m.currency || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency) || !m.gameName) return { ok: false };
  const ref = PSEHistory.cleanRef(m.game);
  if (ref) ref.fromConcept = !!(m.game && m.game.fromConcept);
  const readings = [{ name: m.gameName, ref, amount, currency, extras: psExtras({ ...m, plusKnown: m.source !== "json-ld" && m.source !== "legacy" }, amount, currency), source: String(m.source || "page").slice(0, 20), storeUrl: m.storeUrl, release: m.release || null }];
  // The other editions on the page, each with its own product id, so each gets its own history
  for (const e of ref && Array.isArray(m.editions) ? m.editions.slice(0, 20) : []) {
    const price = Number(e && e.amount);
    const own = PSEHistory.cleanRef({ ...ref, productId: e && e.productId, englishName: e && e.englishName });
    if (!own || !own.productId || own.productId === ref.productId || !e.name || !PSEHelpers.isPlausiblePrice(price, currency)) continue;
    readings.push({ name: String(e.name).slice(0, 200), ref: own, amount: price, currency, extras: psExtras({ ...e, plusKnown: true }, price, currency), source: "edition" });
  }
  await observePsPrices(readings);
  return { ok: true };
}

/* ──── Currency conversion via Frankfurter ──── */
async function getExchangeRates(target) {
  if (!/^[A-Z]{3}$/.test(target)) return { ok: false, error: "bad currency" };
  const ck = `fx_USD_${target}`;
  const cached = await PSECache.get(ck);
  if (cached) return { ok: true, base: "USD", rates: cached, fromCache: true };
  try {
    // v2 also covers currencies the European Central Bank does not publish (RUB, AED, SAR, TWD, …)
    const resp = await PSENet.fetch(`https://api.frankfurter.dev/v2/rates?base=USD&quotes=${target}`);
    if (!resp.ok) throw new Error(`Frankfurter ${resp.status}`);
    const data = await resp.json();
    const row = (Array.isArray(data) ? data : []).find((r) => r && r.base === "USD" && r.quote === target);
    const rate = row ? Number(row.rate) : NaN;
    if (!(rate > 0) || !Number.isFinite(rate)) throw new Error("Missing rate");
    const rates = { USD: 1, [target]: rate };
    await PSECache.set(ck, rates, 24 * 3600000); // 24h TTL
    return { ok: true, base: "USD", rates, fromCache: false };
  } catch (err) {
    PSEDiag.log("frankfurter", "failed", { message: err && err.message });
    return { ok: false, error: err.message };
  }
}

/* ──── PSN trophy data ──── */
async function handlePsnTrophy(gameName) {
  if (!gameName) return { success: false };
  const ck = `psn_trophy_${PSEMatch.titleKey(gameName)}`;
  const cached = await PSECache.get(ck);
  if (cached) return { success: true, data: cached, fromCache: true };

  const gen = PSN.generation();
  const data = await PSN.fetchTrophyInfo(gameName);
  if (data && gen === PSN.generation()) { // not disconnected meanwhile
    await PSECache.set(ck, data, PSECache.TTL.TROPHY);
    return { success: true, data, fromCache: false };
  }
  return { success: false };
}

/* Experimental (setting enableTrophyRarity, off by default). */
async function handleTrophyRarity(gameName) {
  const s = await chrome.storage.sync.get(["enableTrophyRarity"]);
  if (!s.enableTrophyRarity) return { success: false, error: "disabled" };
  const trophy = await handlePsnTrophy(gameName);
  if (!trophy.success || !trophy.data.npCommunicationId) return { success: false };
  const ck = `psn_rarity_${trophy.data.npCommunicationId}`;
  const cached = await PSECache.get(ck);
  if (cached) return { success: true, data: cached, fromCache: true };
  const gen = PSN.generation();
  const data = await PSN.fetchTrophyRarity(trophy.data.npCommunicationId, trophy.data.npServiceName);
  if (!data || gen !== PSN.generation()) return { success: false };
  await PSECache.set(ck, data, 24 * 3600000);
  return { success: true, data };
}

/* ──── Live search-box suggestions ──── */
async function handleSearchSuggestions(query) {
  const q = (query || "").trim();
  if (q.length < 2 || !(await pcAllowed())) return { success: true, data: [] };
  const gen = epoch;
  const ck = `search_suggest_${PSEMatch.titleKey(q)}`;
  const cached = await PSECache.get(ck);
  if (cached) return { success: true, data: cached, fromCache: true };
  try {
    const results = await CheapShark.suggestions(q);
    if (gen !== epoch) return { success: true, data: [] }; // everything was erased meanwhile: keep nothing
    await PSECache.set(ck, results, PSECache.TTL.SEARCH_SUGGEST);
    return { success: true, data: results, fromCache: false };
  } catch (err) {
    return { success: false, error: err.message };
  }
}
