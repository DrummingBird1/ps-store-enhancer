/**
 * PS Store Enhancer — Background Service Worker
 *
 * Message API reference: .github/MESSAGING.md (a unit test keeps it in sync with HANDLERS below).
 */
// Load order matters: match/helpers/cache/diag first (pure or storage-only), then the modules
// that use them.
// (Chrome service worker. A Firefox-style event page lists the same files in its manifest instead.)
if (typeof importScripts === "function") {
  importScripts("match.js", "helpers.js", "data/product-types.js", "store-adapter.js", "cache.js", "diag.js", "net.js", "cheapshark.js", "psn.js", "store/page-data.js", "data/db.js", "data/migrations.js", "data/history.js", "data/backup.js");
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
    const r = await PSEMigrations.run({ storage: chrome.storage.local, sync: chrome.storage.sync, db: PSEDb });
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

/* ──── Action icon badge ────
 * Precedence: wishlist deals ready to buy (green count) > unseen changelog (red dot) > clear.
 * Recomputed after anything that could change either signal. */
async function updateBadge() {
  try {
    const d = await chrome.storage.local.get(["wishlist", "pse_changelog_unseen"]);
    const readyCount = (d.wishlist || []).filter((i) => PSEHelpers.isDealReady(i)).length;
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

chrome.runtime.onStartup.addListener(() => updateBadge());

/* ──── alarms: checked on every start, because the browser may drop them; an existing one keeps its schedule ──── */
const ALARMS = {
  "pse-cache-purge": 360,
  "pse-psn-sync": 120,
  "pse-wishlist-check": 24 * 60,
  "pse-wishlist-digest": 7 * 24 * 60
};
async function ensureAlarms() {
  for (const [name, periodInMinutes] of Object.entries(ALARMS)) {
    const existing = await chrome.alarms.get(name);
    if (!existing) await chrome.alarms.create(name, { periodInMinutes });
  }
}
ensureAlarms().catch((e) => console.warn("[PSE/bg] alarms:", e));

/* ──── tell open store pages when what they show has changed (they cannot see storage.local themselves) ──── */
const PAGE_KEYS = ["manual_owned", "psn_owned", "wishlist"];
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

/* ──── lifecycle ──── */
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await chrome.storage.sync.set(PSE_DEFAULTS_SYNC);
    await chrome.storage.local.set({ manual_owned: [], psn_owned: [], wishlist: [], pse_tour_pending: true });
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  } else if (details.reason === "update") {
    // Backfill any missing defaults without overwriting existing values
    const current = await chrome.storage.sync.get(Object.keys(PSE_DEFAULTS_SYNC));
    const missing = {};
    for (const [k, v] of Object.entries(PSE_DEFAULTS_SYNC)) {
      if (current[k] === undefined) missing[k] = v;
    }
    if (Object.keys(missing).length) await chrome.storage.sync.set(missing);
    // Ensure wishlist storage exists
    const loc = await chrome.storage.local.get(["wishlist"]);
    if (!loc.wishlist) await chrome.storage.local.set({ wishlist: [] });
    // Every update is announced quietly (popup, on-store banner, icon dot). It never opens a tab.
    const next = chrome.runtime.getManifest().version;
    if (details.previousVersion && details.previousVersion !== next) {
      await chrome.storage.local.set({ pse_changelog_unseen: next });
    }
  }
  updateBadge();
  // Register right-click context menu (idempotent)
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "pse-find-on-cheapshark",
        title: chrome.i18n.getMessage("ctxMenuFind") || "Find on PS Store Enhancer",
        contexts: ["selection"],
        documentUrlPatterns: ["https://store.playstation.com/*"]
      });
    });
  } catch (e) { console.warn("[PSE/bg] contextMenu setup failed:", e); }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  await started;
  if (alarm.name === "pse-cache-purge") {
    await PSECache.purgeExpired();
    await pruneHistory();
  }
  if (alarm.name === "pse-psn-sync") {
    const s = await PSN.getStatus();
    if (s.connected && s.needsSync) await PSN.fetchLibrary();
  }
  if (alarm.name === "pse-wishlist-check") await checkWishlistPrices();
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
chrome.contextMenus.onClicked.addListener((info, _tab) => {
  if (info.menuItemId === "pse-find-on-cheapshark" && info.selectionText) {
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
  if (!notifId.startsWith("pse-wl-")) return;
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
  "FETCH_SEARCH_SUGGESTIONS", "GET_RATES", "PS_PRICE_HISTORY", "RECORD_PS_PRICE", "RECORD_PS_PRICES",
  "GET_MERGED_OWNED", "IS_GAME_OWNED", "ADD_MANUAL_OWNED", "REMOVE_MANUAL_OWNED",
  "ADD_WISHLIST", "REMOVE_WISHLIST", "GET_WISHLIST", "IS_IN_WISHLIST",
  "GET_PAGE_STATE", "SET_PAGE_STATE", "CHANGELOG_SEEN", "DIAG_LOG"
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
  const gameName = await pcName(pageName, game);
  if (!gameName) return { found: false, query: pageName };
  const b = await CheapShark.lookup(gameName);
  if (b.found && b.cheapest != null) {
    withSnapshotLock(() => PSEHistory.recordPc(gameName, b.cheapest)).catch((e) => PSEDiag.log("history", "write-failed", { message: e && e.message }));
  }
  return b;
}

/** A PS Store price reported by the page, or undefined when it isn't a sane { amount, currency }. */
function validPsPrice(p) {
  const amount = Number(p && p.amount);
  const currency = String((p && p.currency) || "").toUpperCase();
  if (!(amount > 0) || !/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency)) return undefined;
  return { amount, currency, seenAt: Date.now() };
}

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

/** The store ids kept on a wishlist entry. */
const idsOf = (ref) => (ref ? { conceptId: ref.conceptId, productId: ref.productId, region: ref.region } : {});

/** The wishlist entry for a page: by product id (whatever the language), else by name. */
function findWish(list, name, ref) {
  return (ref && ref.productId && list.find((g) => g.productId === ref.productId)) || list.find((g) => PSEMatch.sameGame(g.name, name || ""));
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
  PSN_AUTHENTICATE: (m) => PSN.authenticate(m.npsso),
  PSN_AUTO_DETECT: () => PSN.detect(),
  PSN_CONNECT_DETECTED: () => PSN.connectDetected(),
  PSN_FETCH_LIBRARY: () => PSN.fetchLibrary(),
  PSN_STATUS: () => PSN.getStatus(),
  PSN_DISCONNECT: () => PSN.disconnect(),
  ADD_MANUAL_OWNED: async (m) => {
    const d = await chrome.storage.local.get(["manual_owned"]);
    const list = d.manual_owned || [];
    const name = (m.gameName || "").trim();
    if (!name) return { ok: false };
    if (!list.some((g) => PSEMatch.sameGame(g, name))) {
      list.push(name);
      list.sort((a, b) => a.localeCompare(b));
      await chrome.storage.local.set({ manual_owned: list });
    }
    return { ok: true, list };
  },
  REMOVE_MANUAL_OWNED: async (m) => {
    const d = await chrome.storage.local.get(["manual_owned"]);
    const list = (d.manual_owned || []).filter((g) => !PSEMatch.sameGame(g, m.gameName || ""));
    await chrome.storage.local.set({ manual_owned: list });
    return { ok: true, list };
  },
  IS_GAME_OWNED: async (m) => {
    const merged = await PSN.getMergedOwned();
    return { owned: merged.some((g) => PSEMatch.sameGame(g, m.gameName || "")) };
  },

  /* ──── Wishlist ──── */
  ADD_WISHLIST: (m) =>
    withWishlistLock(async () => {
      const name = (m.gameName || "").trim();
      if (!name) return { ok: false };
      const d = await chrome.storage.local.get(["wishlist"]);
      const list = d.wishlist || [];
      const ref = PSEHistory.cleanRef(m.game);
      if (findWish(list, name, ref)) {
        return { ok: false, error: "wishlistAlreadyAdded", list };
      }
      let current = null;
      try {
        const b = await bundleFor(name, m.game);
        if (b.found) current = { price: b.cheapest, savings: b.deals[0] ? b.deals[0].savings : null, store: b.cheapestStore };
      } catch {}
      list.push({
        name,
        ...idsOf(ref),
        ...(ref && ref.englishName ? { englishName: ref.englishName } : {}),
        storeUrl: cleanStoreUrl(m.storeUrl),
        addedAt: Date.now(),
        targetPrice: m.targetPrice != null ? Number(m.targetPrice) : null,
        targetPercent: m.targetPercent != null ? Number(m.targetPercent) : null,
        note: "",
        psPrice: validPsPrice(m.psPrice),
        lastCheckedPrice: current ? current.price : null,
        lastSavings: current ? current.savings : null,
        lastCheapestStore: current ? current.store : null,
        lastCheckedAt: Date.now(),
        notified: false
      });
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return { ok: true, list, currentPrice: current ? current.price : null };
    }),
  REMOVE_WISHLIST: (m) =>
    withWishlistLock(async () => {
      const d = await chrome.storage.local.get(["wishlist"]);
      const gone = findWish(d.wishlist || [], m.gameName, PSEHistory.cleanRef(m.game));
      const list = (d.wishlist || []).filter((g) => g !== gone);
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return { ok: true, list };
    }),
  GET_WISHLIST: async () => {
    const d = await chrome.storage.local.get(["wishlist"]);
    return { list: d.wishlist || [] };
  },
  SET_WISHLIST_TARGET: (m) =>
    withWishlistLock(async () => {
      const d = await chrome.storage.local.get(["wishlist"]);
      const list = d.wishlist || [];
      const item = list.find((g) => PSEMatch.sameGame(g.name, m.gameName || ""));
      if (!item) return { ok: false };
      if ("targetPrice" in m) item.targetPrice = m.targetPrice != null ? Number(m.targetPrice) : null;
      if ("targetPercent" in m) item.targetPercent = m.targetPercent != null ? Number(m.targetPercent) : null;
      if ("note" in m) item.note = String(m.note || "").slice(0, 200);
      item.notified = false;
      item.digestPending = false;
      await chrome.storage.local.set({ wishlist: list });
      updateBadge();
      return { ok: true, list };
    }),
  IS_IN_WISHLIST: async (m) => {
    const d = await chrome.storage.local.get(["wishlist"]);
    return { inWishlist: !!findWish(d.wishlist || [], m.gameName, PSEHistory.cleanRef(m.game)) };
  },
  CHECK_WISHLIST_NOW: async () => { await checkWishlistPrices(); return { ok: true }; },
  RECORD_PS_PRICE: (m) => handleRecordPsPrice(m),
  RECORD_PS_PRICES: (m) => handleRecordPsPrices(m),
  /* ──── Backup file ──── */
  EXPORT_BACKUP: async () => {
    const d = await chrome.storage.local.get(["wishlist", "manual_owned"]);
    const settings = await chrome.storage.sync.get([...Object.keys(PSE_DEFAULTS_SYNC), "userLanguage"]);
    const { games, points } = await withSnapshotLock(() => PSEDb.exportAll());
    return {
      ok: true,
      backup: PSEBackup.build({
        version: chrome.runtime.getManifest().version, settings, wishlist: d.wishlist || [], owned: d.manual_owned || [], games, points
      })
    };
  },
  /** Without `apply` only says what the file would add. */
  IMPORT_BACKUP: async (m) => {
    const data = PSEBackup.read(m.backup, { defaults: PSE_DEFAULTS_SYNC, cleanRef: PSEHistory.cleanRef, idsOf, cleanStoreUrl, validPsPrice });
    if (!data) return { ok: false };
    const plan = await withWishlistLock(async () => {
      const d = await chrome.storage.local.get(["wishlist", "manual_owned"]);
      const pointKeys = new Set((await PSEDb.exportAll()).points.map((p) => `${p.series}\n${p.day}`));
      const next = PSEBackup.plan(data, { wishlist: d.wishlist || [], owned: d.manual_owned || [], pointKeys });
      if (m.apply) {
        await withSnapshotLock(() => PSEDb.load({ games: next.games, points: next.points }));
        await chrome.storage.local.set({ wishlist: next.wishlist, manual_owned: next.owned });
        if (m.settings) await chrome.storage.sync.set(data.settings);
      }
      return next;
    });
    if (m.apply) updateBadge();
    return { ok: true, counts: plan.counts };
  },
  PS_PRICE_HISTORY: async (m) => {
    const currency = String(m.currency || "").toUpperCase();
    if (!m.gameName || !/^[A-Z]{3}$/.test(currency)) return { ok: false };
    await withSnapshotLock(async () => {}); // let a price recorded just now land first
    try {
      const points = await PSEHistory.psPoints({ name: m.gameName, ref: PSEHistory.cleanRef(m.game), currency });
      return { ok: true, currency, points, stats: PSEHelpers.psHistoryStats(points, Date.now()) };
    } catch (e) {
      // The database does not open. What was recorded before 4.0 is still there to read; say that nothing is recorded now.
      PSEDiag.log("history", "read-failed", { message: e && e.message });
      const d = await chrome.storage.local.get(["pse_snapshots", PSEMigrations.BACKUP]);
      const old = d.pse_snapshots || (d[PSEMigrations.BACKUP] || {}).snapshots || {};
      const entry = old[`ps_${currency}_${PSEMatch.titleKey(m.gameName)}`];
      return { ok: true, offline: true, currency, points: (entry && entry.p) || [], stats: null };
    }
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
    await PSN.disconnect();
    await PSEDiag.flush(); // pending log writes must not resurrect data after the clear
    await PSENet.flush();
    await chrome.storage.local.clear();
    // After any price that is being written right now, so nothing lands in the empty database
    await withSnapshotLock(() => PSEDb.clear()).catch((e) => console.error("[PSE/bg] history not erased:", e));
    await chrome.storage.local.set({ pse_schema: PSEMigrations.SCHEMA });
    try { await chrome.storage.session.clear(); } catch {}
    await chrome.storage.local.set({ manual_owned: [], psn_owned: [], wishlist: [] });
    updateBadge();
    return { ok: true };
  }
};

/* ──── Wishlist price checker ──── */
async function notifyDeal(item, prevPrice) {
  try {
    const notifId = `pse-wl-${PSEMatch.slugify(item.name)}-${Date.now()}`;
    const price = item.lastCheckedPrice;
    const usedPercent = item.targetPercent != null && item.lastSavings != null && item.lastSavings >= item.targetPercent;
    const oldShow = prevPrice != null && prevPrice > price ? prevPrice : item.targetPrice != null ? item.targetPrice : price;
    const message = usedPercent
      ? chrome.i18n.getMessage("wishlistPercentDropBody", [item.name, String(Math.round(item.lastSavings)), `$${price.toFixed(2)}`])
      : chrome.i18n.getMessage("wishlistPriceDropBody", [item.name, `$${price.toFixed(2)}`, `$${oldShow.toFixed(2)}`]);
    await chrome.notifications.create(notifId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: chrome.i18n.getMessage("wishlistPriceDropTitle") || "Price drop alert!",
      message: (message || `${item.name} is now $${price.toFixed(2)}`).substring(0, 200)
    });
    await rememberNotifTarget(notifId, item.storeUrl);
    return true;
  } catch (e) {
    console.warn("[PSE] notification failed:", e);
    return false;
  }
}

async function checkWishlistPrices() {
  const snapshot = (await chrome.storage.local.get(["wishlist"])).wishlist || [];
  if (!snapshot.length) return;

  // 1) Network phase — no storage writes, so edits made meanwhile are never overwritten.
  const found = new Map();
  for (const item of snapshot) {
    try {
      const b = await bundleFor(item.englishName || item.name);
      if (b.found && b.cheapest != null) {
        found.set(PSEMatch.titleKey(item.name), {
          price: b.cheapest,
          savings: b.deals[0] ? b.deals[0].savings : null,
          store: b.cheapestStore
        });
      }
    } catch (e) {
      PSEDiag.log("wishlist", "check-failed", { message: e && e.message });
    }
    await sleep(150);
  }

  // 1b) Once a day, read the saved store page of each wishlisted game and record its PS price.
  await refreshWishlistPsPrices(snapshot);

  // 2) Merge phase — re-read the CURRENT list and apply results by name.
  await withWishlistLock(async () => {
    const list = (await chrome.storage.local.get(["wishlist"])).wishlist || [];
    const mode = (await chrome.storage.sync.get(["digestMode"])).digestMode || "instant";
    for (const item of list) {
      const r = found.get(PSEMatch.titleKey(item.name));
      if (!r) continue;
      const prevPrice = item.lastCheckedPrice;
      item.lastCheckedPrice = r.price;
      item.lastSavings = r.savings;
      item.lastCheapestStore = r.store;
      item.lastCheckedAt = Date.now();
      const ready = PSEHelpers.isDealReady(item);
      if (ready && !item.notified) {
        if (mode === "weekly") {
          item.digestPending = true;
          item.notified = true;
        } else if (await notifyDeal(item, prevPrice)) {
          item.notified = true;
        }
      } else if (!ready) {
        item.notified = false; // re-arm
        item.digestPending = false;
      }
    }
    await chrome.storage.local.set({ wishlist: list });
  });
  updateBadge();
}

/**
 * The wishlist already stores each game's store URL. Fetch that page (no cookies, the region is in the
 * URL) and read the JSON-LD price, at most 20 pages per daily run, 400 ms apart. A page that names a
 * different game (redirect, wrong region) is ignored.
 */
async function refreshWishlistPsPrices(items) {
  try {
    const s = await chrome.storage.sync.get(["enablePriceHistory"]);
    if (s.enablePriceHistory === false) return;
  } catch {
    return;
  }
  // Once a day however often the check runs ("Check now" included); a cursor makes long lists take turns.
  const state = (await chrome.storage.local.get(["pse_ps_refresh"])).pse_ps_refresh || {};
  if (Date.now() - (Number(state.at) || 0) < 20 * 3600000) return;
  const candidates = items.filter((i) => i.storeUrl && isSafeStoreUrl(i.storeUrl));
  if (!candidates.length) return;
  const start = (Number(state.cursor) || 0) % candidates.length;
  const batch = Array.from({ length: Math.min(20, candidates.length) }, (_, k) => candidates[(start + k) % candidates.length]);
  await chrome.storage.local.set({ pse_ps_refresh: { at: Date.now(), cursor: (start + batch.length) % candidates.length } });
  let failures = 0;
  for (const item of batch) {
    await sleep(400); // every request is spaced, whatever happens to the previous one
    if (failures >= 3) break; // the store is refusing us: stop instead of hammering it
    try {
      const resp = await PSENet.fetch(item.storeUrl, { credentials: "omit", redirect: "follow" });
      if (!resp.ok) {
        failures++;
        PSEDiag.log("wishlist", "ps-page-http-error", { status: resp.status });
        continue;
      }
      let host = "";
      try { host = new URL(resp.url || item.storeUrl).hostname; } catch {}
      if (host !== "store.playstation.com") continue;
      failures = 0;
      const ld = PSEStore.readJsonLdFromHtml(await resp.text());
      if (!ld || ld.amount == null) continue;
      if (ld.name && PSEStore.normalizeName(ld.name) !== PSEStore.normalizeName(item.name)) continue;
      await handleRecordPsPrice({ gameName: item.name, amount: ld.amount, currency: ld.currency });
    } catch (e) {
      failures++;
      PSEDiag.log("wishlist", "ps-page-failed", { message: e && e.message });
    }
  }
}

async function sendWishlistDigest() {
  await withWishlistLock(async () => {
    const list = (await chrome.storage.local.get(["wishlist"])).wishlist || [];
    const ready = list.filter((i) => i.digestPending && PSEHelpers.isDealReady(i));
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
    for (const i of ready) i.digestPending = false;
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
    plus: plus > 0 && PSEHelpers.isPlausiblePrice(plus, currency) ? plus : null
  };
}

/**
 * Prices read from a listing page (search, category). Only games whose history already exists or that are on the
 * wishlist get a point, so browsing search results does not fill the database with games nobody follows.
 */
async function handleRecordPsPrices(m) {
  const items = Array.isArray(m.items) ? m.items.slice(0, 60) : [];
  if (!items.length) return { ok: true, recorded: 0 };
  const wishlist = (await chrome.storage.local.get(["wishlist"])).wishlist || [];
  const wished = new Set(wishlist.map((g) => PSEMatch.titleKey(g.name)));
  let recorded = 0;
  await withSnapshotLock(async () => {
    const known = await PSEHistory.followed();
    for (const it of items) {
      const amount = Number(it && it.amount);
      const currency = String((it && it.currency) || "").toUpperCase();
      if (!it || !it.gameName || !/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency)) continue;
      const ref = PSEHistory.cleanRef({ productId: it.id, region: m.region, locale: m.locale });
      const tk = PSEMatch.titleKey(it.gameName);
      if (!known.titles.has(tk) && !wished.has(tk) && !(ref && known.products.has(ref.productId))) continue;
      await PSEHistory.recordPs({ name: it.gameName, ref, amount, currency, extras: psExtras(it, amount, currency), source: "listing" });
      recorded++;
    }
  });
  return { ok: true, recorded };
}

async function handleRecordPsPrice(m) {
  const amount = Number(m.amount);
  const currency = String(m.currency || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || !PSEHelpers.isPlausiblePrice(amount, currency) || !m.gameName) return { ok: false };
  const ref = PSEHistory.cleanRef(m.game);
  if (ref) ref.fromConcept = !!(m.game && m.game.fromConcept);
  await withSnapshotLock(() => PSEHistory.recordPs({ name: m.gameName, ref, amount, currency, extras: psExtras(m, amount, currency), source: String(m.source || "page").slice(0, 20) }))
    .catch((e) => PSEDiag.log("history", "write-failed", { message: e && e.message })); // the wishlist price below is still worth keeping
  await withWishlistLock(async () => {
    const d = await chrome.storage.local.get(["wishlist"]);
    const list = d.wishlist || [];
    const item = findWish(list, m.gameName, ref);
    if (!item) return;
    item.psPrice = { amount, currency, seenAt: Date.now() };
    if (ref && !item.productId) Object.assign(item, idsOf(ref), ref.englishName ? { englishName: ref.englishName } : {});
    await chrome.storage.local.set({ wishlist: list });
  });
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
  if (q.length < 2) return { success: true, data: [] };
  const ck = `search_suggest_${PSEMatch.titleKey(q)}`;
  const cached = await PSECache.get(ck);
  if (cached) return { success: true, data: cached, fromCache: true };
  try {
    const results = await CheapShark.suggestions(q);
    await PSECache.set(ck, results, PSECache.TTL.SEARCH_SUGGEST);
    return { success: true, data: results, fromCache: false };
  } catch (err) {
    return { success: false, error: err.message };
  }
}
