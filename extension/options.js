document.addEventListener("DOMContentLoaded", async () => {
  await initI18n();
  localizePage();

  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  const { escapeHtml: esc } = PSEHelpers;
  const LOCALE = PSEi18n.getActiveLang().replace("_", "-");
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(LOCALE);

  const TOGGLE_DEFAULTS = {
    enableMetacritic: true, enablePriceHistory: true, enableCrossPlatform: true,
    enableTrophies: true, enableTrophyRarity: false, enableSearchAutocomplete: true,
    enableSearchShortcut: true, hideAddons: false, hideDlc: false, hideOwned: false,
    cardsCollapsed: false, dailyCheck: false, tileBadges: true, pcPrices: true
  };
  const CARD_KEYS = ["priceInsight", "crossPlatform", "trophies"];
  const CARD_LABELS = { priceInsight: "cardPriceInsight", crossPlatform: "cardCrossPlatform", trophies: "cardTrophies" };

  const el = {
    region: $("region"), displayCurrency: $("displayCurrency"), themeSel: $("themeSel"),
    userLanguage: $("userLanguage"), digestMode: $("digestMode"),
    newGame: $("newGame"), addGameBtn: $("addGameBtn"), ownList: $("ownList"), ownCount: $("ownCount"),
    exportBtn: $("exportBtn"), importBtn: $("importBtn"), importFile: $("importFile"),
    importPreview: $("importPreview"), importSummary: $("importSummary"), importSettings: $("importSettings"),
    importSettingsRow: $("importSettingsRow"), importApply: $("importApply"), importCancel: $("importCancel"),
    wlList: $("wlList"), wlCount: $("wlCount"), wlCheckBtn: $("wlCheckBtn"), wlShareBtn: $("wlShareBtn"),
    wlFilter: $("wlFilter"), wlSort: $("wlSort"),
    statOwned: $("statOwned"), statWishlist: $("statWishlist"), statWishlistValue: $("statWishlistValue"), statReady: $("statReady"),
    purgeBtn: $("purgeBtn"), clearBtn: $("clearBtn"), cActive: $("cActive"), cExpired: $("cExpired"), cSize: $("cSize"),
    toast: $("toast"),
    psnConnUI: $("psnConnUI"), psnDiscUI: $("psnDiscUI"), psnAvatar: $("psnAvatar"), psnName: $("psnName"), psnSync: $("psnSync"),
    psGames: $("psGames"), psDlcs: $("psDlcs"), psTotal: $("psTotal"),
    autoBtn: $("autoBtn"), npssoIn: $("npssoIn"), connBtn: $("connBtn"), syncBtn: $("syncBtn"),
    disconnBtn: $("disconnBtn"), psnMsg: $("psnMsg"), grantBtn: $("grantBtn"),
    diagBox: $("diagBox"), diagRefresh: $("diagRefresh"), diagCopy: $("diagCopy"), diagClear: $("diagClear"),
    netLogDesc: $("netLogDesc"), netLogBox: $("netLogBox"), netLogRefresh: $("netLogRefresh"), netLogCopy: $("netLogCopy"), netLogClear: $("netLogClear"),
    wipeBtn: $("wipeBtn"), cardOrder: $("cardOrder")
  };

  /* ═══ Settings ═══ */
  const sync = await chrome.storage.sync.get([
    ...Object.keys(TOGGLE_DEFAULTS), "pspricesRegion", "userLanguage", "displayCurrency", "theme",
    "digestMode", "cardOrder", "cardsHidden"
  ]);
  for (const [k, dflt] of Object.entries(TOGGLE_DEFAULTS)) $(k).checked = sync[k] ?? dflt;
  el.region.value = sync.pspricesRegion || "US";
  el.displayCurrency.value = sync.displayCurrency ?? "USD";
  el.themeSel.value = sync.theme ?? "auto";
  el.userLanguage.value = sync.userLanguage ?? "auto";
  el.digestMode.value = sync.digestMode ?? "instant";

  localizeSelects();
  applyOptionsTheme(el.themeSel.value);

  for (const k of Object.keys(TOGGLE_DEFAULTS)) {
    $(k).addEventListener("change", () => { chrome.storage.sync.set({ [k]: $(k).checked }); toast(t("saved")); });
  }
  // Set here, the question on the store page has been answered
  $("dailyCheck").addEventListener("change", () => send({ type: "SET_DAILY_CHECK", on: $("dailyCheck").checked }));
  el.region.addEventListener("change", () => { chrome.storage.sync.set({ pspricesRegion: el.region.value, regionAutoSet: true }); toast(t("saved")); });
  el.displayCurrency.addEventListener("change", () => { chrome.storage.sync.set({ displayCurrency: el.displayCurrency.value, currencyAutoSet: true }); toast(t("saved")); });
  el.digestMode.addEventListener("change", () => { chrome.storage.sync.set({ digestMode: el.digestMode.value }); toast(t("saved")); });
  el.themeSel.addEventListener("change", () => {
    chrome.storage.sync.set({ theme: el.themeSel.value });
    applyOptionsTheme(el.themeSel.value);
    toast(t("saved"));
  });

  function applyOptionsTheme(mode) {
    const resolved = mode === "light" || mode === "dark" || mode === "contrast"
      ? mode
      : (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) ? "light" : "dark";
    document.body.classList.toggle("theme-light", resolved === "light");
    document.body.classList.toggle("theme-contrast", resolved === "contrast");
  }

  // Country and currency names in the user's own language (the static HTML text is the fallback).
  function localizeSelects() {
    const lang = PSEi18n.getActiveLang().replace("_", "-");
    try {
      const names = new Intl.DisplayNames([lang], { type: "region" });
      for (const o of el.region.options) o.textContent = names.of(o.value) || o.textContent;
    } catch { /* unsupported locale: keep English */ }
    try {
      const names = new Intl.DisplayNames([lang], { type: "currency" });
      for (const o of el.displayCurrency.options) {
        const n = names.of(o.value);
        if (n) o.textContent = `${o.value} — ${n}`;
      }
    } catch { /* unsupported locale: keep English */ }
  }

  // Language change — save and reload page to apply
  el.userLanguage.addEventListener("change", async () => {
    await chrome.storage.sync.set({ userLanguage: el.userLanguage.value });
    location.reload();
  });

  /* ═══ Product-page cards: visibility + order ═══ */
  const cardOrder = Array.isArray(sync.cardOrder) ? sync.cardOrder.filter((k) => CARD_KEYS.includes(k)) : [];
  for (const k of CARD_KEYS) if (!cardOrder.includes(k)) cardOrder.push(k);
  let cardsHidden = Array.isArray(sync.cardsHidden) ? sync.cardsHidden.filter((k) => CARD_KEYS.includes(k)) : [];

  function saveCards() {
    chrome.storage.sync.set({ cardOrder, cardsHidden });
    toast(t("saved"));
  }

  function renderCardOrder() {
    el.cardOrder.replaceChildren();
    cardOrder.forEach((key, i) => {
      const row = document.createElement("div");
      row.className = "tr";
      const label = document.createElement("div");
      label.className = "ti";
      label.innerHTML = `<div class="lb">${esc(t(CARD_LABELS[key]))}</div>`;
      const btns = document.createElement("div");
      btns.className = "ord-btns";
      const mk = (txt, aria, disabled, fn) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = txt;
        b.setAttribute("aria-label", `${aria}: ${t(CARD_LABELS[key])}`);
        b.disabled = disabled;
        b.addEventListener("click", fn);
        return b;
      };
      btns.append(
        mk("▲", t("cardMoveUp"), i === 0, () => { [cardOrder[i - 1], cardOrder[i]] = [cardOrder[i], cardOrder[i - 1]]; saveCards(); renderCardOrder(); }),
        mk("▼", t("cardMoveDown"), i === cardOrder.length - 1, () => { [cardOrder[i + 1], cardOrder[i]] = [cardOrder[i], cardOrder[i + 1]]; saveCards(); renderCardOrder(); })
      );
      const sw = document.createElement("label");
      sw.className = "sw";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !cardsHidden.includes(key);
      cb.setAttribute("aria-label", t(CARD_LABELS[key]));
      cb.addEventListener("change", () => {
        cardsHidden = cb.checked ? cardsHidden.filter((k) => k !== key) : [...cardsHidden, key];
        saveCards();
      });
      const slider = document.createElement("span");
      slider.className = "sl";
      sw.append(cb, slider);
      row.append(label, btns, sw);
      el.cardOrder.appendChild(row);
    });
  }
  renderCardOrder();

  /* ═══ Owned games ═══ */
  // Migration
  const local = await chrome.storage.local.get(["manual_owned", "psn_owned", "ownedGames"]);
  if (local.ownedGames && !local.manual_owned) {
    await chrome.storage.local.set({ manual_owned: local.ownedGames });
    await chrome.storage.local.remove("ownedGames");
  }
  let manualOwned = local.manual_owned || local.ownedGames || [];
  let psnOwned = local.psn_owned || [];
  let ownedTotal = 0;
  let wishlistCache = [];

  renderOwnedList();
  el.addGameBtn.addEventListener("click", addGame);
  el.newGame.addEventListener("keydown", (e) => { if (e.key === "Enter") addGame(); });

  async function addGame() {
    const name = el.newGame.value.trim();
    if (!name) return;
    if ([...manualOwned, ...psnOwned].some((g) => PSEMatch.sameGame(g, name))) {
      toast(t("gameAlreadyInList")); return;
    }
    const resp = await send({ type: "ADD_MANUAL_OWNED", gameName: name });
    if (resp?.ok) { manualOwned = resp.list; el.newGame.value = ""; renderOwnedList(); toast(t("gameAdded", name)); }
  }

  async function removeManualGame(name) {
    const resp = await send({ type: "REMOVE_MANUAL_OWNED", gameName: name });
    if (resp?.ok) { manualOwned = resp.list; renderOwnedList(); toast(t("gameRemoved", name)); }
  }

  function renderOwnedList() {
    const psnKeys = new Set(psnOwned.map((g) => PSEMatch.baseKey(g)));
    const items = [];
    for (const g of psnOwned) items.push({ name: g, source: "psn" });
    for (const g of manualOwned) { if (!psnKeys.has(PSEMatch.baseKey(g))) items.push({ name: g, source: "manual" }); }
    items.sort((a, b) => a.name.localeCompare(b.name));
    ownedTotal = items.length;
    renderStats();

    if (!items.length) {
      el.ownList.innerHTML = `<div class="own-empty">${esc(t("emptyList"))}</div>`;
      el.ownCount.textContent = "";
      return;
    }
    el.ownList.innerHTML = items.map((i) => {
      const bc = i.source === "psn" ? "src-psn" : "src-manual";
      const bt = i.source === "psn" ? t("srcPsn") : t("srcManual");
      const rm = i.source === "manual" ? `<button class="rm" data-name="${esc(i.name)}" title="${esc(t("removeTitle"))}" aria-label="${esc(t("removeTitle"))}: ${esc(i.name)}">✕</button>` : "";
      return `<div class="own-item"><span><span class="src-badge ${bc}">${esc(bt)}</span> ${esc(i.name)}</span>${rm}</div>`;
    }).join("");
    el.ownCount.textContent = t("ownCountFmt", String(items.length), String(psnOwned.length), String(manualOwned.length));
    el.ownList.querySelectorAll(".rm").forEach((b) => b.addEventListener("click", () => removeManualGame(b.dataset.name)));
  }

  function renderStats() {
    if (!el.statOwned) return;
    const value = wishlistCache.reduce((sum, i) => sum + (i.lastCheckedPrice != null ? Number(i.lastCheckedPrice) : 0), 0);
    el.statOwned.textContent = String(ownedTotal);
    el.statWishlist.textContent = String(wishlistCache.length);
    el.statWishlistValue.textContent = `$${value.toFixed(2)}`;
    el.statReady.textContent = String(wishlistCache.filter((i) => PSEAlerts.isReady(i)).length);
  }

  /* ═══ PSN ═══ */
  let pendingConnect = null; // the connect message to repeat once the optional permission is there (memory only)
  await refreshPsnUI();

  function psnMsg(text, type = "info") {
    el.psnMsg.textContent = text;
    el.psnMsg.className = `psn-msg psn-msg-${["success", "error"].includes(type) ? type : "info"}`;
    el.psnMsg.style.display = "block";
    setTimeout(() => (el.psnMsg.style.display = "none"), 8000);
  }

  // psn.js returns i18n keys (e.g. "psnErrAuthExpired"); older paths or thrown errors return raw
  // messages. For NPSSO auth failures we collapse the cryptic Sony-side errors into one friendly
  // message — the user-facing cause is almost always a bad/expired token.
  function errMsg(err) {
    if (!err) return t("genericError");
    if (err === "psnErrAuthCode" || err === "psnErrAccessToken" ||
        /Token exchange failed|authorization code|Bad Request|40[0-9]/i.test(String(err))) {
      return t("psnErrFriendly");
    }
    const translated = t(err);
    return translated && translated !== err ? translated : err;
  }

  async function refreshPsnUI() {
    try {
      const s = await send({ type: "PSN_STATUS" });
      const note = s?.needsReconnect ? t("psnReconnect") : s?.sessionOnly ? t("psnSessionOnly") : "";
      $("psnNote").textContent = note;
      $("psnNote").hidden = !note;
      if (s?.connected) {
        el.psnConnUI.style.display = "block"; el.psnDiscUI.style.display = "none";
        el.psnName.textContent = s.profile?.onlineId || "PSN User";
        const safeAvatar = PSEHelpers.sanitizeUrl(s.profile?.avatarUrl);
        if (safeAvatar !== "#") {
          const img = document.createElement("img");
          img.src = safeAvatar;
          img.alt = "";
          el.psnAvatar.replaceChildren(img);
        } else {
          el.psnAvatar.innerHTML = '<svg class="i"><use href="#i-gamepad"/></svg>';
        }
        el.psGames.textContent = s.gameCount || 0;
        el.psDlcs.textContent = s.dlcCount || 0;
        el.psTotal.textContent = s.libraryCount || 0;
        if (s.lastSync) {
          const d = new Date(s.lastSync);
          el.psnSync.textContent = `${t("psnLastSync")} ${d.toLocaleDateString(LOCALE)} ${d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}`;
        } else el.psnSync.textContent = t("psnNotSynced");
        const ld = await chrome.storage.local.get(["psn_owned", "manual_owned"]);
        psnOwned = ld.psn_owned || []; manualOwned = ld.manual_owned || [];
        renderOwnedList();
      } else { el.psnConnUI.style.display = "none"; el.psnDiscUI.style.display = "block"; }
    } catch { el.psnConnUI.style.display = "none"; el.psnDiscUI.style.display = "block"; }
  }

  /** Shared by manual connect, auto-detect and the "allow access and retry" button. */
  async function connectWith(msg) {
    const r = await send(msg);
    if (r?.success) {
      pendingConnect = null;
      el.grantBtn.style.display = "none";
      psnMsg(t("psnConnectedSync"), "success");
      await send({ type: "PSN_FETCH_LIBRARY" });
      toast(t("psnSynced"));
      el.npssoIn.value = "";
      await refreshPsnUI();
      return true;
    }
    if (r?.error === "psnErrNeedsRedirectAccess") {
      pendingConnect = msg;
      el.grantBtn.style.display = "inline-block";
    } else {
      el.grantBtn.style.display = "none";
    }
    // The short technical code (e.g. "authorize/login-redirect") tells a bug report which step failed.
    psnMsg(errMsg(r?.error) + (r?.detail ? ` [${r.detail}]` : ""), "error");
    return false;
  }

  // Firefox also needs the user's consent to send the PSN token. It only grants a request made straight
  // from a click (before any await), so the click handlers call this first and read the answer later.
  const FIREFOX = PSEHelpers.isFirefox(chrome.runtime.getURL(""));
  function askFirefoxAccess() {
    if (!FIREFOX) return null;
    return chrome.permissions
      .request({ permissions: ["webRequest"], data_collection: ["authenticationInfo"] })
      .catch(() => false);
  }
  async function refused(asked) {
    if (!asked || (await asked)) return false;
    psnMsg(t("psnAccessDenied"), "error");
    return true;
  }

  // Chrome hides Sony's sign-in redirect from extensions unless the optional "webRequest" permission
  // is granted, so it is requested up front, inside the click, and connecting stays one step.
  async function ensureRedirectAccess() {
    try {
      if (await chrome.permissions.contains({ permissions: ["webRequest"] })) return;
      await chrome.permissions.request({ permissions: ["webRequest"] });
    } catch {
      /* the connect attempt reports what is still missing */
    }
  }

  el.autoBtn.addEventListener("click", async () => {
    const asked = askFirefoxAccess();
    if (await refused(asked)) return;
    el.autoBtn.disabled = true; el.autoBtn.innerHTML = `<svg class="i"><use href="#i-scan"/></svg> ${esc(t("psnSearching"))} <span class="spinner"></span>`;
    try {
      const r = await send({ type: "PSN_AUTO_DETECT" });
      if (r?.found) {
        psnMsg(t("psnTokenFound"), "info");
        if (!FIREFOX) await ensureRedirectAccess();
        await connectWith({ type: "PSN_CONNECT_DETECTED", stay: $("psnStay").checked }); // the worker uses the token itself; this page never sees it
      } else psnMsg(t("psnTokenNotFound"), "error");
    } catch (e) { psnMsg(errMsg(e.message), "error"); }
    el.autoBtn.disabled = false; el.autoBtn.innerHTML = `<svg class="i"><use href="#i-scan"/></svg> ${esc(t("psnAutoDetect"))}`;
  });

  el.connBtn.addEventListener("click", async () => {
    const npsso = el.npssoIn.value.trim();
    if (!npsso) { psnMsg(t("psnEmptyToken"), "error"); return; }
    const asked = askFirefoxAccess();
    if (await refused(asked)) return;
    el.connBtn.disabled = true; el.connBtn.innerHTML = `<span class="spinner"></span>`;
    try { if (!FIREFOX) await ensureRedirectAccess(); await connectWith({ type: "PSN_AUTHENTICATE", npsso, stay: $("psnStay").checked }); } catch (e) { psnMsg(errMsg(e.message), "error"); }
    el.connBtn.disabled = false; el.connBtn.textContent = t("psnConnect");
  });

  // chrome.permissions.request needs a user gesture, so it lives directly in this click handler.
  el.grantBtn.addEventListener("click", async () => {
    try {
      const granted = await (askFirefoxAccess() || chrome.permissions.request({ permissions: ["webRequest"] }));
      if (granted && pendingConnect) {
        psnMsg(t("psnAccessGranted"), "info");
        el.grantBtn.style.display = "none";
        await connectWith(pendingConnect);
      } else if (!granted) {
        psnMsg(t("psnAccessDenied"), "error");
      }
    } catch (e) { psnMsg(errMsg(e.message), "error"); }
  });

  el.syncBtn.addEventListener("click", async () => {
    const asked = askFirefoxAccess();
    if (await refused(asked)) return;
    el.syncBtn.disabled = true; el.syncBtn.innerHTML = `<svg class="i"><use href="#i-refresh"/></svg> ${esc(t("psnSyncing"))} <span class="spinner"></span>`;
    try {
      const r = await send({ type: "PSN_FETCH_LIBRARY" });
      if (r?.success) { toast(t("psnSyncedItems", String(r.totalCount))); await refreshPsnUI(); }
      else psnMsg(errMsg(r?.error), "error");
    } catch (e) { psnMsg(errMsg(e.message), "error"); }
    el.syncBtn.disabled = false; el.syncBtn.innerHTML = `<svg class="i"><use href="#i-refresh"/></svg> ${esc(t("psnSyncNow"))}`;
  });

  el.disconnBtn.addEventListener("click", async () => {
    if (!confirm(t("psnDisconnectConfirm"))) return;
    await send({ type: "PSN_DISCONNECT" });
    psnOwned = []; renderOwnedList(); toast(t("psnDisconnected")); await refreshPsnUI();
  });

  /* ═══ Wishlist ═══ */
  await renderWishlist();
  el.wlFilter.addEventListener("input", () => paintWishlist());
  el.wlSort.addEventListener("change", () => paintWishlist());

  async function renderWishlist() {
    try {
      const r = await send({ type: "GET_WISHLIST" });
      wishlistCache = r?.list || [];
      renderStats();
      paintWishlist();
    } catch {
      el.wlList.innerHTML = `<div class="own-empty">${esc(t("errorApiDown"))}</div>`;
    }
  }

  /** How fresh the PlayStation price is, in words: a page that was not read must not look like "no sale". */
  function checkText(item) {
    const s = PSEAlerts.checkStatus(item, Date.now());
    const seen = item.psPrice ? fmtDate(item.psPrice.seenAt) : "";
    if (s.code === "never") return t("checkNever");
    if (s.code === "today") return t("checkToday");
    if (s.code === "failed") return [t("checkFailed"), seen && t("checkDays", seen)].filter(Boolean).join(" · ");
    return t("checkDays", seen);
  }
  /** The entry itself, not just its name: two editions of a game can both be on the list. */
  const entryRef = (i) => ({ conceptId: i.conceptId, productId: i.productId, region: i.region });

  function paintWishlist() {
    const list = PSEHelpers.sortWishlist(wishlistCache, el.wlSort.value, el.wlFilter.value);
    if (!wishlistCache.length) {
      el.wlList.innerHTML = `<div class="own-empty">${esc(t("wishlistEmpty"))}</div>`;
      el.wlCount.textContent = "";
      return;
    }
    const fmt = (p) => (p == null ? "—" : `$${Number(p).toFixed(2)}`);
    el.wlList.innerHTML = list.map((item, i) => {
      const lastDate = item.lastCheckedAt ? fmtDate(item.lastCheckedAt) : "—";
      const pc = item.targets.find((x) => x.platform === "pc");
      const percentMode = !!pc && pc.kind === "percent";
      const val = !pc ? "" : percentMode ? pc.value : pc.value.toFixed(2);
      const ps = item.psPrice
        ? ` · ${esc(t("psPriceSeen", `${Number(item.psPrice.amount).toFixed(2)} ${item.psPrice.currency}`, fmtDate(item.psPrice.seenAt)))}`
        : "";
      const psTarget = item.targets.find((x) => x.platform === "ps");
      const status = [
        psTarget && PSETargetEditor.describe({ t, money: (n, cur) => PSEHelpers.formatMoney(n, cur) }, psTarget),
        checkText(item)
      ].filter(Boolean).join(" · ");
      const store = item.lastCheapestStore ? ` (${esc(item.lastCheapestStore)})` : "";
      const nm = esc(item.name);
      return `<div class="own-item wl-item" data-i="${i}" data-name="${nm}">
        <div class="wl-row">
          <div class="wl-main">
            <div class="wl-name">${nm}</div>
            <div class="wl-meta">${esc(t("wishlistLastChecked"))} ${esc(lastDate)} · ${esc(t("wishlistColLast"))} ${esc(fmt(item.lastCheckedPrice))}${store}${ps}</div>
            <div class="wl-meta">${esc(status)}</div>
          </div>
          <div class="wl-target-wrap">
            <select class="wl-mode" data-name="${nm}" aria-label="${esc(t("wishlistColTarget"))}: ${nm}">
              <option value="price"${percentMode ? "" : " selected"}>${esc(t("targetModePrice"))}</option>
              <option value="percent"${percentMode ? " selected" : ""}>${esc(t("targetModePercent"))}</option>
            </select>
            <input type="number" step="${percentMode ? "1" : "0.01"}" min="0" ${percentMode ? 'max="99"' : ""} class="wl-target" data-name="${nm}" value="${esc(val)}" aria-label="${esc(t("wishlistColTarget"))}: ${nm}">
            <button class="rm wl-rm" data-name="${nm}" title="${esc(t("removeTitle"))}" aria-label="${esc(t("removeTitle"))}: ${nm}">✕</button>
          </div>
        </div>
        <input type="text" class="wl-note" data-name="${nm}" maxlength="200" value="${esc(item.note || "")}" placeholder="${esc(t("wishlistNotePlaceholder"))}" aria-label="${esc(t("wishlistNotePlaceholder"))}: ${nm}">
      </div>`;
    }).join("");
    el.wlCount.textContent = t("wlCountFmt", String(list.length));

    const itemOf = (field) => list[Number(field.closest(".wl-item").dataset.i)];
    const saveTarget = async (field) => {
      const row = field.closest(".wl-item");
      const item = itemOf(field);
      const mode = row.querySelector(".wl-mode").value;
      const raw = row.querySelector(".wl-target").value;
      const num = raw === "" ? null : Number(raw);
      const msg = { type: "SET_WISHLIST_TARGET", gameName: item.name, game: entryRef(item), targetPrice: mode === "price" ? num : null, targetPercent: mode === "percent" ? num : null };
      const resp = await send(msg);
      if (resp?.list) { wishlistCache = resp.list; renderStats(); paintWishlist(); }
      toast(t("saved"));
    };
    el.wlList.querySelectorAll(".wl-target").forEach((i) => i.addEventListener("change", () => saveTarget(i)));
    el.wlList.querySelectorAll(".wl-mode").forEach((s) => s.addEventListener("change", () => saveTarget(s)));
    el.wlList.querySelectorAll(".wl-note").forEach((i) => i.addEventListener("change", async () => {
      const resp = await send({ type: "SET_WISHLIST_TARGET", gameName: itemOf(i).name, game: entryRef(itemOf(i)), note: i.value });
      if (resp?.list) wishlistCache = resp.list;
      toast(t("saved"));
    }));
    el.wlList.querySelectorAll(".wl-rm").forEach((b) => b.addEventListener("click", async () => {
      await send({ type: "REMOVE_WISHLIST", gameName: itemOf(b).name, game: entryRef(itemOf(b)) });
      await renderWishlist();
      toast(t("wishlistRemoved"));
    }));
  }

  el.wlCheckBtn.addEventListener("click", async () => {
    el.wlCheckBtn.disabled = true;
    const orig = el.wlCheckBtn.innerHTML;
    el.wlCheckBtn.innerHTML = `${esc(t("wishlistChecking"))} <span class="spinner"></span>`;
    try {
      await send({ type: "CHECK_WISHLIST_NOW" });
      await renderWishlist();
      toast(t("wishlistChecked"));
    } catch {
      toast(t("errorApiDown"));
    } finally {
      el.wlCheckBtn.disabled = false;
      el.wlCheckBtn.innerHTML = orig;
    }
  });

  // Share: the list is encoded into the URL fragment of a static viewer page (never sent to a server).
  el.wlShareBtn.addEventListener("click", async () => {
    if (!wishlistCache.length) { toast(t("wishlistEmpty")); return; }
    const url = `https://drummingbird1.github.io/ps-store-enhancer/wishlist.html#${PSEHelpers.encodeShareList(wishlistCache)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast(t("shareWishlistCopied"));
    } catch {
      window.prompt(t("shareWishlistBtn"), url);
    }
  });

  /* ═══ Export / Import ═══ */
  el.exportBtn.addEventListener("click", async () => {
    const r = await send({ type: "EXPORT_BACKUP" });
    if (!r?.ok) { toast(t("historyOffline")); return; }
    const payload = r.backup;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ps-store-enhancer-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(t("exportSuccess"));
  });

  /* A chosen file is first shown as "this is what it adds"; nothing changes until the user agrees. */
  let pendingBackup = null;
  function closeImport() {
    pendingBackup = null;
    el.importPreview.hidden = true;
    el.importSettings.checked = false;
    el.importFile.value = ""; // the same file can be chosen again
  }

  el.importBtn.addEventListener("click", () => el.importFile.click());
  el.importFile.addEventListener("change", async () => {
    const file = el.importFile.files?.[0];
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const r = await send({ type: "IMPORT_BACKUP", backup });
      if (!r?.ok) throw new Error("not a backup");
      pendingBackup = backup;
      el.importSummary.textContent = [t("backupPreview", String(r.counts.wishlist), String(r.counts.owned), String(r.counts.prices)), r.counts.purchases ? t("backupPreviewPurchases", String(r.counts.purchases)) : ""].filter(Boolean).join(" ");
      el.importSettingsRow.hidden = !r.counts.settings;
      el.importPreview.hidden = false;
      el.importPreview.focus();
    } catch {
      closeImport();
      toast(t("importFailed"));
    }
  });
  el.importCancel.addEventListener("click", () => { closeImport(); el.importBtn.focus(); });
  el.importApply.addEventListener("click", async () => {
    if (!pendingBackup) return;
    el.importApply.disabled = true;
    const withSettings = el.importSettings.checked;
    const r = await send({ type: "IMPORT_BACKUP", backup: pendingBackup, apply: true, settings: withSettings });
    el.importApply.disabled = false;
    if (!r?.ok) { toast(t("importFailed")); return; }
    closeImport();
    if (withSettings) { location.reload(); return; }
    manualOwned = (await chrome.storage.local.get(["manual_owned"])).manual_owned || [];
    renderOwnedList();
    await renderWishlist();
    toast(t("importSuccess", String(r.counts.wishlist + r.counts.owned + r.counts.prices + (r.counts.purchases || 0))));
    el.importBtn.focus();
  });

  /* ═══ Cache ═══ */
  async function refreshCache() {
    try { const s = await send({ type: "CACHE_STATS" }); if (s) { el.cActive.textContent = s.activeEntries; el.cExpired.textContent = s.expiredEntries; el.cSize.textContent = s.sizeKB; } }
    catch { el.cActive.textContent = el.cExpired.textContent = el.cSize.textContent = "—"; }
  }
  refreshCache();
  el.purgeBtn.addEventListener("click", async () => { await send({ type: "PURGE_CACHE" }); await refreshCache(); toast(t("cachePurged")); });
  el.clearBtn.addEventListener("click", async () => { const r = await send({ type: "CLEAR_CACHE" }); await refreshCache(); toast(t("cacheCleared", String(r?.removed || 0))); });

  /* ═══ Diagnostics ═══ */
  async function refreshDiag() {
    const r = await send({ type: "DIAG_GET" });
    const entries = r?.entries || [];
    el.diagBox.textContent = entries.length ? PSEDiag.formatEntries(entries) : t("diagEmpty");
    el.diagBox.scrollTop = el.diagBox.scrollHeight;
    return entries;
  }
  await refreshDiag();
  el.diagRefresh.addEventListener("click", refreshDiag);
  el.diagCopy.addEventListener("click", async () => {
    const entries = await refreshDiag();
    try {
      await navigator.clipboard.writeText(`PS Store Enhancer ${chrome.runtime.getManifest().version}\n${PSEDiag.formatEntries(entries)}`);
      toast(t("diagCopied"));
    } catch { toast(t("genericError")); }
  });
  el.diagClear.addEventListener("click", async () => { await send({ type: "DIAG_CLEAR" }); await refreshDiag(); });
  $("reportBtn").addEventListener("click", async () => { toast((await PSEDiag.reportProblem()) ? t("reportProblemCopied") : t("reportProblemNotCopied")); });

  /* ═══ Network log (every request the extension made: host, path, status, time — never the query) ═══ */
  el.netLogDesc.textContent = t("netLogDesc", Object.keys(PSENet.ALLOWED_HOSTS).join(", "));
  async function refreshNetLog() {
    const entries = await PSENet.get();
    el.netLogBox.textContent = entries.length ? PSENet.formatEntries(entries) : t("netLogEmpty");
    el.netLogBox.scrollTop = el.netLogBox.scrollHeight;
    return entries;
  }
  await refreshNetLog();
  el.netLogRefresh.addEventListener("click", refreshNetLog);
  el.netLogCopy.addEventListener("click", async () => {
    const entries = await refreshNetLog();
    try {
      await navigator.clipboard.writeText(`PS Store Enhancer ${chrome.runtime.getManifest().version}\n${PSENet.formatEntries(entries)}`);
      toast(t("diagCopied"));
    } catch { toast(t("genericError")); }
  });
  el.netLogClear.addEventListener("click", async () => { await PSENet.clear(); await refreshNetLog(); });

  /* ═══ Privacy: erase everything ═══ */
  el.wipeBtn.addEventListener("click", async () => {
    if (!confirm(t("wipeConfirm"))) return;
    const r = await send({ type: "WIPE_ALL_DATA" }).catch(() => null);
    if (!r?.ok) { toast(t("genericError")); return; }
    toast(t("wipeDone"));
    setTimeout(() => location.reload(), 600);
  });

  /* Side navigation: highlight the section that is being read */
  const navLinks = [...document.querySelectorAll(".nav a[href^='#sec-']")];
  const navSections = navLinks.map((a) => document.getElementById(a.getAttribute("href").slice(1))).filter(Boolean);
  const markNav = (id) => navLinks.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === `#${id}`));
  navLinks.forEach((a) => a.addEventListener("click", () => markNav(a.getAttribute("href").slice(1))));
  if ("IntersectionObserver" in window && navSections.length) {
    const io = new IntersectionObserver((entries) => {
      const first = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
      if (first) markNav(first.target.id);
    }, { rootMargin: "-10% 0px -70% 0px" });
    navSections.forEach((sec) => io.observe(sec));
  }
  /* Narrow windows: the navigation is a sticky bar over the page. Tell the CSS how tall it really is (scrollbar, zoom
     and fonts change that), so a section picked in it is not scrolled under it. */
  const navBar = document.querySelector(".nav");
  if (navBar) {
    const setNavHeight = () => document.documentElement.style.setProperty("--nav-h", `${navBar.offsetHeight}px`);
    setNavHeight();
    if ("ResizeObserver" in window) new ResizeObserver(setNavHeight).observe(navBar, { box: "border-box" });
    else window.addEventListener("resize", setNavHeight);
  }

  let toastTimer;
  function toast(msg) { el.toast.textContent = msg; el.toast.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2200); }
});
