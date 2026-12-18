/**
 * PS Store Enhancer — PSN Integration Module
 * ==========================================
 * - Auth: injects the user's NPSSO into the cookie jar only for the duration of the exchange and
 *   then restores whatever cookie was there before (so a wrong token never replaces a real Sony
 *   session and nothing is left behind).
 * - Redirect handling: reads Sony's redirect Location directly; if Chrome hides it (opaque
 *   redirect) and the optional `webRequest` permission was granted, falls back to the observer that
 *   background.js installs when the service worker starts. Every step is written to the local
 *   diagnostics log (never any token value).
 * - Token requests: Sony's token endpoint rejects the extension's Origin header, so a session rule removes
 *   it (installNoOriginRule).
 * - Token requests: made as Sony's PlayStation app (its client id + Basic client auth, JWT tokens),
 *   exactly like the open-source psn-api project.
 * - Requests: one 401 → refresh-token → retry before giving up.
 * - Owned games: separate psn_owned vs manual_owned, merged on read.
 * - Disconnect: only removes PSN-sourced data, keeps manual data.
 */

const PSN = (() => {
  "use strict";

  const SONY_URL = "https://ca.account.sony.com";
  const AUTH_BASE = `${SONY_URL}/api/authz/v3/oauth`;
  const CLIENT_ID = "09515159-7237-4370-9b40-3806e67c0891";
  // HTTP Basic credentials of that same client ("<client id>:<client secret>", base64) for the token
  // endpoint. They identify Sony's PlayStation app, not the user, and are published by psn-api.
  const CLIENT_AUTH = "Basic MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=";
  const REDIRECT_URI = "com.scee.psxandroid.scecompcall://redirect";
  const SCOPE = "psn:mobile.v2.core psn:clientapp";
  const CODE_RE = /code=(v3\.[A-Za-z0-9_-]+)/;

  const GAMELIST_URL = "https://m.np.playstation.com/api/gamelist/v2/users/me/titles";
  // Only the category values Sony documents for this endpoint (as used by the psn-api project).
  // It lists games the account has played; DLC and add-ons never appear in it.
  const GAME_CATEGORIES = "ps4_game,ps5_native_game,pspc_game";
  const PROFILE_URL = "https://m.np.playstation.com/api/userProfile/v1/internal/users/me/profiles";
  const TROPHY_BASE = "https://m.np.playstation.com/api/trophy/v1";
  const TROPHY_URL = `${TROPHY_BASE}/users/me/trophyTitles`;

  const SYNC_INTERVAL = 2 * 3600000;
  const SYNC_COOLDOWN = 30000; // 30s between syncs
  const NPSSO_OK = /^[A-Za-z0-9_-]{40,128}$/;

  let lastSyncTime = 0;
  let generation = 0; // goes up on disconnect: work that started before it must not write afterwards

  /* ════════════════════════════════════════════
   * WHAT IS KEPT, AND WHERE
   *  - NPSSO: nowhere. It is used once, in memory, to connect.
   *  - access token: storage.session (memory only, gone when the browser closes).
   *  - refresh token: storage.session too, unless the user chose to stay connected after the browser closes.
   *    Then storage.local, and only where content scripts can be locked out of it.
   * ════════════════════════════════════════════ */

  let localLocked = false;
  let remember = false; // the user's choice when connecting (kept as psn_remember)
  const refreshArea = () => (localLocked && remember ? chrome.storage.local : chrome.storage.session);

  /** Keep page-side code out of storage.local. Not every browser can; then the refresh token is not written to disk. */
  async function lockStorage() {
    try {
      await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      localLocked = true;
    } catch {
      localLocked = false;
    }
  }

  async function readTokens() {
    const s = await chrome.storage.session.get(["psn_access_token", "psn_token_expiry"]);
    const r = await refreshArea().get(["psn_refresh_token"]);
    return { access: s.psn_access_token || null, expiry: Number(s.psn_token_expiry) || 0, refresh: r.psn_refresh_token || null };
  }

  /** @returns {Promise<boolean>} false when the user disconnected since `gen` was read (nothing is written then) */
  async function saveTokens(gen, t) {
    if (gen !== generation) return false;
    await Promise.all([
      chrome.storage.session.set({ psn_access_token: t.access_token, psn_token_expiry: Date.now() + (t.expires_in || 3600) * 1000 }),
      t.refresh_token ? refreshArea().set({ psn_refresh_token: t.refresh_token }) : null
    ]);
    return gen === generation;
  }

  async function dropTokens() {
    await Promise.all([
      chrome.storage.session.remove(["psn_access_token", "psn_token_expiry", "psn_refresh_token"]),
      chrome.storage.local.remove(["psn_refresh_token"])
    ]);
  }

  /** Versions up to 3.0.1 kept everything in storage.local: delete the NPSSO, move the rest to where it belongs now. */
  async function migrateStoredTokens() {
    const old = await chrome.storage.local.get(["psn_npsso", "psn_access_token", "psn_token_expiry", "psn_refresh_token", "psn_remember"]);
    // Connected before the choice existed: stays connected, as it was
    remember = old.psn_remember === undefined ? !!old.psn_refresh_token : !!old.psn_remember;
    // An access token alone lasts an hour at most: without a refresh token it is not worth keeping
    if (old.psn_access_token && old.psn_refresh_token) {
      await chrome.storage.session.set({ psn_access_token: old.psn_access_token, psn_token_expiry: Number(old.psn_token_expiry) || 0 });
    }
    if (old.psn_refresh_token && !localLocked) {
      await chrome.storage.session.set({ psn_refresh_token: old.psn_refresh_token });
      await chrome.storage.local.remove(["psn_refresh_token"]);
    }
    if (["psn_npsso", "psn_access_token", "psn_token_expiry"].some((k) => k in old)) {
      await chrome.storage.local.remove(["psn_npsso", "psn_access_token", "psn_token_expiry"]);
    }
  }

  /** Runs once per worker start, before any message is answered. */
  async function start() {
    await lockStorage();
    try { await finishInterruptedRestore(); } catch (e) { log("cookie-restore-failed", { message: e && e.message }); }
    try { await migrateStoredTokens(); } catch (e) { log("token-migration-failed", { message: e && e.message }); }
  }
  const log = (event, details) => PSEDiag.log("psn", event, details);

  /**
   * Firefox only: the PSN token is declared there as optional data collection ("authenticationInfo"),
   * so nothing is sent to Sony until the user has granted it (the settings page asks on Connect).
   */
  async function consentMissing() {
    if (!PSEHelpers.isFirefox(chrome.runtime.getURL(""))) return false;
    try {
      const granted = await chrome.permissions.getAll();
      return !(granted.data_collection || []).includes("authenticationInfo");
    } catch {
      return true;
    }
  }

  /** Sony's short JSON error code (e.g. "invalid_client") — never a token — or null. */
  async function sonyErrorCode(resp) {
    try {
      const body = await resp.clone().json();
      const code = body && (body.error || body.error_code || body.code);
      return code == null ? null : String(code).replace(/[^\w.-]/g, "").slice(0, 40) || null;
    } catch {
      return null;
    }
  }

  /* ════════════════════════════════════════════
   * COOKIE HYGIENE — never clobber the user's real Sony cookie
   * ════════════════════════════════════════════ */

  async function readSonyCookie() {
    try {
      return await chrome.cookies.get({ url: SONY_URL, name: "npsso" });
    } catch {
      return null;
    }
  }

  async function restoreSonyCookie(prev) {
    try {
      if (prev && prev.value) {
        const details = {
          url: SONY_URL,
          name: "npsso",
          value: prev.value,
          path: prev.path || "/",
          secure: prev.secure !== false,
          httpOnly: prev.httpOnly !== false,
          sameSite: prev.sameSite || "no_restriction"
        };
        if (prev.hostOnly === false && prev.domain) details.domain = prev.domain;
        if (prev.expirationDate) details.expirationDate = prev.expirationDate;
        await chrome.cookies.set(details);
      } else {
        await chrome.cookies.remove({ url: SONY_URL, name: "npsso" });
      }
    } catch (e) {
      log("cookie-restore-failed", { message: e && e.message });
    }
  }

  // While a connect is running, the user's own cookie is remembered in memory-only storage, so a worker that the
  // browser stops half-way can put it back when it starts again.
  const RESTORE_KEY = "pse_cookie_restore";

  async function finishInterruptedRestore() {
    const rec = (await chrome.storage.session.get([RESTORE_KEY]))[RESTORE_KEY];
    if (!rec) return;
    await restoreSonyCookie(rec.previous);
    await chrome.storage.session.remove([RESTORE_KEY]);
    log("cookie-restored-after-restart", { hadPrevious: !!rec.previous });
  }

  /* ════════════════════════════════════════════
   * AUTH
   * ════════════════════════════════════════════ */

  // One sign-in at a time: it borrows the browser's Sony cookie, so two at once would mix them up.
  let authRunning = null; // { npsso, promise }

  function authenticate(npsso, { stay = false } = {}) {
    if (authRunning && authRunning.npsso === npsso) return authRunning.promise;
    const before = authRunning ? authRunning.promise : Promise.resolve();
    const mine = { npsso, promise: null };
    mine.promise = before
      .then(() => authenticateNow(npsso, stay))
      .finally(() => { if (authRunning === mine) authRunning = null; });
    authRunning = mine;
    return mine.promise;
  }

  async function authenticateNow(npsso, stay) {
    const gen = generation;
    if (!npsso || npsso.length < 30) {
      log("auth-rejected", { reason: "too-short" });
      return { success: false, error: "psnErrTokenShort" };
    }
    // NPSSO tokens are ~64 chars, base64url-ish: alphanumeric + - _
    // Reject obvious garbage before sending to Sony (avoids confusing 400 errors)
    if (!NPSSO_OK.test(npsso)) {
      log("auth-rejected", { reason: "bad-format" });
      return { success: false, error: "psnErrInvalidFormat" };
    }
    if (await consentMissing()) {
      log("auth-rejected", { reason: "no-data-consent" });
      return { success: false, error: "psnAccessDenied" };
    }

    const previous = await readSonyCookie();
    try {
      log("auth-start", { hadPrevious: !!previous });
      await chrome.storage.session.set({ [RESTORE_KEY]: { previous } });
      await chrome.cookies.set({
        url: SONY_URL,
        name: "npsso",
        value: npsso,
        domain: "ca.account.sony.com",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "no_restriction"
      });

      // Step A — authorization code
      const step = await exchangeNpssoForCode();
      if (!step.code) {
        log("auth-failed", { step: "authorize", reason: step.reason });
        return {
          success: false,
          error: step.reason === "opaque-redirect" ? "psnErrNeedsRedirectAccess" : "psnErrAuthCode",
          detail: `authorize/${step.reason}`
        };
      }

      // Step B — code → tokens
      const exchange = await exchangeCodeForTokens(step.code);
      const tokens = exchange.tokens || {};
      if (!tokens.access_token) {
        const reason = `${exchange.status}${exchange.errorCode ? "-" + exchange.errorCode : ""}`;
        log("auth-failed", { step: "token", reason });
        return { success: false, error: "psnErrAccessToken", detail: `token/${reason}` };
      }

      if (gen !== generation) return { success: false, error: "psnErrNotConnected" };
      await chrome.storage.local.remove(["psn_refresh_token"]);
      remember = !!stay;
      await chrome.storage.local.set({ psn_remember: remember });
      if (!(await saveTokens(gen, tokens))) return { success: false, error: "psnErrNotConnected" };

      // Step C — profile
      const profile = await fetchProfile(tokens.access_token);
      if (gen !== generation) return { success: false, error: "psnErrNotConnected" };
      if (profile) await chrome.storage.local.set({ psn_profile: profile });
      log("auth-ok", { profile: !!profile, expiresIn: tokens.expires_in });
      return { success: true, profile };
    } catch (err) {
      log("auth-error", { message: err && err.message });
      return { success: false, error: err.message, detail: "network" };
    } finally {
      await restoreSonyCookie(previous);
      try { await chrome.storage.session.remove([RESTORE_KEY]); } catch { /* the next start restores it again */ }
    }
  }

  /* ════════════════════════════════════════════
   * REDIRECT OBSERVER
   * ════════════════════════════════════════════ */

  // Sony answers the authorize request with a redirect to the PlayStation app's custom scheme
  // (com.scee.psxandroid.scecompcall://…?code=…). Chrome never shows a script that Location, so the
  // only way to read the code is webRequest, and Chrome only delivers webRequest events for the
  // service worker's own requests to listeners that exist from the moment the worker starts: listeners
  // added in the middle of a connect see nothing (measured in Chrome, 2026-11-07; the connect failed
  // with "redirect-not-observed"). background.js therefore calls installRedirectObserver() at the top
  // level. It only keeps a code while a connect is running and only from the extension's own request
  // (tabId -1), never from the user's own sign-in pages, and it never logs the code.
  let observerInstalled = false;
  let observing = false;
  let observedCode = null;
  let onObserved = null;

  function installRedirectObserver() {
    const wr = chrome.webRequest;
    if (observerInstalled) return true;
    if (!wr || !wr.onBeforeRedirect) return false; // optional permission not granted (yet)
    const filter = { urls: [`${SONY_URL}/*`] };
    const grab = (value, tabId) => {
      if (!observing || tabId !== -1) return;
      const m = String(value || "").match(CODE_RE);
      if (!m) return;
      observedCode = m[1];
      if (onObserved) onObserved(observedCode);
    };
    try {
      wr.onBeforeRedirect.addListener((d) => grab(d && d.redirectUrl, d && d.tabId), filter);
      if (wr.onHeadersReceived) {
        wr.onHeadersReceived.addListener((d) => {
          const h = ((d && d.responseHeaders) || []).find((x) => String(x && x.name).toLowerCase() === "location");
          if (h) grab(h.value, d.tabId);
        }, filter, ["responseHeaders"]);
      }
      observerInstalled = true;
      log("webrequest-listener", { attached: true });
    } catch (e) {
      log("webrequest-listener", { attached: false, message: e && e.message });
    }
    return observerInstalled;
  }

  /** The observed code, waiting up to `ms` for the event: Chrome can report the failed fetch before it delivers the event. */
  function waitForObservedCode(ms) {
    if (observedCode) return Promise.resolve(observedCode);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { onObserved = null; resolve(observedCode); }, ms);
      onObserved = (code) => { clearTimeout(timer); onObserved = null; resolve(code); };
    });
  }

  /**
   * Ask Sony for an authorization code using the NPSSO cookie.
   * @returns {Promise<{code:string|null, reason?:string}>}
   */
  async function exchangeNpssoForCode() {
    const params = new URLSearchParams({
      access_type: "offline",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: SCOPE
    });
    const url = `${AUTH_BASE}/authorize?${params}`;

    // The permission may have been granted a moment ago, after this worker started: attach then.
    installRedirectObserver();
    observing = true;
    observedCode = null;
    let opaque = false;
    let reason = null; // why no code was found, for the Diagnostics log and the error detail
    try {
      // Attempt 1: redirect:"manual" — read the Location header directly when Chrome exposes it
      try {
        const resp = await PSENet.fetch(url, { redirect: "manual", credentials: "include" });
        const loc = resp.headers.get("location") || "";
        opaque = resp.type === "opaqueredirect" || resp.status === 0;
        const errorCode = resp.status >= 400 ? await sonyErrorCode(resp) : null;
        log("authorize-response", {
          type: resp.type,
          status: resp.status,
          hasLocation: !!loc,
          locationHost: loc ? PSEDiag.urlInfo(loc) : null
        });
        const m = loc.match(CODE_RE) || String(resp.url || "").match(CODE_RE);
        if (m) return { code: m[1] };
        if (loc) reason = "login-redirect"; // Sony sent us to its sign-in page: the NPSSO is not valid
        else if (resp.status >= 400) reason = `http-${resp.status}${errorCode ? "-" + errorCode : ""}`;
      } catch (e) {
        log("authorize-error", { mode: "manual", message: e && e.message });
      }
      if (observedCode) return { code: observedCode };

      // Attempt 2: follow — fails on the custom scheme (net::ERR_UNSAFE_REDIRECT), but the observer
      // sees the redirect and the error/URL can still carry the code
      try {
        const resp = await PSENet.fetch(url, { redirect: "follow", credentials: "include" });
        const m = String(resp.url || "").match(CODE_RE);
        if (m) return { code: m[1] };
        try {
          const body = await resp.clone().json();
          const mb = String((body && body.redirect_uri) || "").match(CODE_RE);
          if (mb) return { code: mb[1] };
        } catch {
          /* not JSON */
        }
      } catch (e) {
        log("authorize-error", { mode: "follow", message: e && e.message });
        const m = String(e).match(CODE_RE);
        if (m) return { code: m[1] };
      }
      if (observerInstalled && !reason) {
        const late = await waitForObservedCode(1500);
        if (late) return { code: late };
      }
      if (observedCode) return { code: observedCode };

      if (opaque) return { code: null, reason: observerInstalled ? "redirect-not-observed" : "opaque-redirect" };
      return { code: null, reason: reason || "no-code" };
    } finally {
      observing = false;
      observedCode = null;
      onObserved = null;
    }
  }

  /* ════════════════════════════════════════════
   * TOKEN REQUESTS WITHOUT AN ORIGIN HEADER
   * ════════════════════════════════════════════ */

  // Sony's token endpoint answers 403 with an empty body to a request that carries the extension's
  // `Origin: chrome-extension://…` header, and answers normally without it (measured in Chrome,
  // 2026-11-07: a made-up code gives 403 with the header and 400 invalid_grant without). A fetch call adds
  // that header to every POST and a script cannot remove it, so a session rule removes it: for this one
  // URL only, and only for requests that do not come from a tab (tabId -1, i.e. this worker).
  const NO_ORIGIN_RULE_ID = 1;
  let noOriginRuleReady = false;

  async function installNoOriginRule() {
    if (noOriginRuleReady) return true;
    const dnr = chrome.declarativeNetRequest;
    if (!dnr || !dnr.updateSessionRules) return false;
    try {
      await dnr.updateSessionRules({
        removeRuleIds: [NO_ORIGIN_RULE_ID],
        addRules: [{
          id: NO_ORIGIN_RULE_ID,
          priority: 1,
          action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] },
          condition: { urlFilter: `||${SONY_URL.replace("https://", "")}/api/authz/v3/oauth/token`, resourceTypes: ["xmlhttprequest"], tabIds: [-1] }
        }]
      });
      noOriginRuleReady = true;
    } catch (e) {
      log("origin-rule-failed", { message: e && e.message });
    }
    return noOriginRuleReady;
  }

  /** POST to Sony's token endpoint as the PlayStation app (Basic client auth, JWT tokens). */
  async function tokenRequest(params) {
    await installNoOriginRule();
    return PSENet.fetch(`${AUTH_BASE}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: CLIENT_AUTH },
      body: new URLSearchParams({ ...params, token_format: "jwt" }).toString()
    });
  }

  async function exchangeCodeForTokens(code) {
    const resp = await tokenRequest({
      code,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI
    });
    if (!resp.ok) {
      const errorCode = await sonyErrorCode(resp);
      log("token-exchange-failed", { status: resp.status });
      return { tokens: null, status: resp.status, errorCode };
    }
    return { tokens: await resp.json(), status: resp.status, errorCode: null };
  }

  /* ════════════════════════════════════════════
   * TOKEN MANAGEMENT
   * ════════════════════════════════════════════ */

  async function getAccessToken() {
    const t = await readTokens();
    if ((!t.access && !t.refresh) || (await consentMissing())) return null;
    if (t.access && Date.now() < t.expiry - 60000) return t.access;
    return t.refresh ? refreshAccessToken(t.refresh) : null;
  }

  let refreshRunning = null;
  function refreshAccessToken(refreshToken) {
    if (!refreshRunning) refreshRunning = refreshNow(refreshToken).finally(() => { refreshRunning = null; });
    return refreshRunning;
  }

  async function refreshNow(refreshToken) {
    const gen = generation;
    try {
      const resp = await tokenRequest({
        refresh_token: refreshToken,
        grant_type: "refresh_token",
        scope: SCOPE
      });
      if (!resp.ok) {
        const errorCode = await sonyErrorCode(resp);
        log("refresh-failed", { status: resp.status, error: errorCode });
        // Sony says this sign-in is over: forget it, so the settings page offers to connect again
        if (errorCode === "invalid_grant" && gen === generation) await dropTokens();
        return null;
      }
      const t = await resp.json();
      if (t.access_token && (await saveTokens(gen, { ...t, refresh_token: t.refresh_token || refreshToken }))) {
        log("refresh-ok", {});
        return t.access_token;
      }
    } catch (e) {
      log("refresh-error", { message: e && e.message });
    }
    return null;
  }

  /**
   * Authorized GET with a single refresh-and-retry when Sony answers 401.
   * @returns {Promise<Response|null>} null when there is no usable session
   */
  async function authedFetch(url, retried = false) {
    const token = await getAccessToken();
    if (!token) return null;
    const resp = await PSENet.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (resp.status === 401 && !retried) {
      log("401-retry", { url: PSEDiag.urlInfo(url) });
      await chrome.storage.session.set({ psn_token_expiry: 0 }); // force the refresh path
      return authedFetch(url, true);
    }
    return resp;
  }

  /* ════════════════════════════════════════════
   * LIBRARY
   * ════════════════════════════════════════════ */

  async function fetchLibrary() {
    if (await consentMissing()) return { success: false, error: "psnAccessDenied" };
    if (Date.now() - lastSyncTime < SYNC_COOLDOWN) {
      return { success: false, error: "psnWait30" };
    }
    lastSyncTime = Date.now();
    const gen = generation;

    try {
      const allGames = [];
      let offset = 0;
      const limit = 100;
      let totalCount = 0;
      let hasMore = true;
      let pages = 0;

      while (hasMore) {
        const url = `${GAMELIST_URL}?limit=${limit}&offset=${offset}&categories=${GAME_CATEGORIES}`;
        const resp = await authedFetch(url);
        if (!resp) return { success: false, error: "psnErrNotConnected" };
        if (!resp.ok) {
          log("library-http-error", { status: resp.status, page: pages });
          if (resp.status === 401) return { success: false, error: "psnErrAuthExpired" };
          throw new Error(`Library API ${resp.status}`);
        }
        const data = await resp.json();
        pages++;
        totalCount = data.totalItemCount || 0;
        if (data.titles && data.titles.length > 0) {
          for (const title of data.titles) {
            allGames.push({
              titleId: title.titleId || title.npTitleId || "",
              name: title.name || title.localizedName || "Unknown",
              platform: title.category || title.platform || "unknown",
              imageUrl: title.imageUrl || title.icon?.url || null,
              type: PSEMatch.classifyTitle(title)
            });
          }
        }
        offset += limit;
        hasMore = data.titles && data.titles.length === limit && offset < totalCount;
        if (offset >= 5000) break;
      }

      if (gen !== generation) return { success: false, error: "psnErrNotConnected" };
      // Only "game" type counts as owned for filtering — DLC names too easily match unrelated games
      await chrome.storage.local.set({
        psn_library: allGames,
        psn_library_updated: Date.now(),
        psn_owned: allGames.filter((g) => g.type === "game").map((g) => g.name)
      });
      log("library-ok", { pages, titles: allGames.length });
      return { success: true, games: allGames, totalCount };
    } catch (err) {
      log("library-error", { message: err && err.message });
      return { success: false, error: err.message };
    }
  }

  /* ════════════════════════════════════════════
   * TROPHIES
   * ════════════════════════════════════════════ */

  async function fetchTrophyInfo(gameName) {
    try {
      const limit = 100;
      let offset = 0;
      let totalItemCount = 0;

      while (true) {
        const resp = await authedFetch(`${TROPHY_URL}?limit=${limit}&offset=${offset}`);
        if (!resp || !resp.ok) return null;
        const data = await resp.json();
        if (!data.trophyTitles?.length) return null;
        totalItemCount = data.totalItemCount || data.trophyTitles.length;

        let match = null;
        let matchScore = 0;
        for (const t of data.trophyTitles) {
          const s = PSEMatch.matchTrophyTitle(gameName, t.trophyTitleName);
          if (s > matchScore) {
            match = t;
            matchScore = s;
            if (s === 3) break;
          }
        }

        if (match) {
          const earned = match.earnedTrophies || {};
          const defined = match.definedTrophies || {};
          const totalEarned = (earned.bronze || 0) + (earned.silver || 0) + (earned.gold || 0) + (earned.platinum || 0);
          const totalDefined = (defined.bronze || 0) + (defined.silver || 0) + (defined.gold || 0) + (defined.platinum || 0);
          return {
            hasPlatinum: (defined.platinum || 0) > 0,
            earnedPlatinum: (earned.platinum || 0) > 0,
            totalTrophies: totalDefined,
            earnedTrophies: totalEarned,
            progress: match.progress || Math.round((totalEarned / Math.max(totalDefined, 1)) * 100),
            npCommunicationId: match.npCommunicationId || null,
            npServiceName: match.npServiceName || null,
            source: "psn"
          };
        }

        offset += limit;
        if (offset >= totalItemCount || offset >= 1500) return null;
      }
    } catch (e) {
      log("trophy-error", { message: e && e.message });
      return null;
    }
  }

  /**
   * EXPERIMENTAL (off by default): per-trophy earn rates for one title.
   * Uses Sony's trophy endpoints as documented by the community psn-api project; not verified
   * against a live account yet, so every failure is logged and swallowed.
   */
  async function fetchTrophyRarity(npCommunicationId, npServiceName) {
    if (!npCommunicationId) return null;
    const svc = encodeURIComponent(npServiceName || "trophy");
    const id = encodeURIComponent(npCommunicationId);
    try {
      const [mine, defs] = await Promise.all([
        authedFetch(`${TROPHY_BASE}/users/me/npCommunicationIds/${id}/trophyGroups/all/trophies?npServiceName=${svc}`),
        authedFetch(`${TROPHY_BASE}/npCommunicationIds/${id}/trophyGroups/all/trophies?npServiceName=${svc}`)
      ]);
      if (!mine || !mine.ok) {
        log("rarity-http-error", { status: mine && mine.status });
        return null;
      }
      const mineData = await mine.json();
      const defsData = defs && defs.ok ? await defs.json() : { trophies: [] };
      const names = new Map((defsData.trophies || []).map((t) => [t.trophyId, t.trophyName]));
      const list = (mineData.trophies || [])
        .map((t) => ({
          id: t.trophyId,
          name: names.get(t.trophyId) || null,
          rate: parseFloat(t.trophyEarnedRate),
          earned: !!t.earned,
          type: t.trophyType
        }))
        .filter((t) => Number.isFinite(t.rate));
      if (!list.length) return null;
      const rarest = (arr) => arr.slice().sort((a, b) => a.rate - b.rate)[0] || null;
      return {
        rarestEarned: rarest(list.filter((t) => t.earned)),
        rarestRemaining: rarest(list.filter((t) => !t.earned)),
        total: list.length
      };
    } catch (e) {
      log("rarity-error", { message: e && e.message });
      return null;
    }
  }

  /* ════════════════════════════════════════════
   * PROFILE / STATUS / MANAGEMENT
   * ════════════════════════════════════════════ */

  async function fetchProfile(accessToken) {
    try {
      const resp = await PSENet.fetch(PROFILE_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!resp.ok) {
        log("profile-http-error", { status: resp.status });
        return null;
      }
      const d = await resp.json();
      return {
        onlineId: d.onlineId || d.personalDetail?.firstName || "PSN User",
        accountId: d.accountId || null,
        avatarUrl: d.avatars?.[0]?.url || null
      };
    } catch {
      return null;
    }
  }

  async function getStatus() {
    const d = await chrome.storage.local.get([
      "psn_profile", "psn_library", "psn_library_updated"
    ]);
    const tokens = await readTokens();
    const connected = !!(tokens.access || tokens.refresh);
    return {
      connected,
      needsReconnect: !connected && !!d.psn_profile, // connected once, but nothing is left to continue with
      staysConnected: connected && localLocked && remember,
      sessionOnly: connected && !localLocked, // this browser cannot lock its storage: the sign-in ends with the browser
      tokenValid: tokens.expiry ? Date.now() < tokens.expiry : false,
      profile: d.psn_profile || null,
      libraryCount: (d.psn_library || []).length,
      gameCount: (d.psn_library || []).filter((g) => g.type === "game").length,
      dlcCount: (d.psn_library || []).filter((g) => g.type === "dlc").length,
      lastSync: d.psn_library_updated || null,
      needsSync: !d.psn_library_updated || Date.now() - d.psn_library_updated > SYNC_INTERVAL
    };
  }

  /** Merged owned list (PSN + the store's pages + manual), one per title, without what the user said is not theirs. */
  async function getMergedOwned() {
    const d = await chrome.storage.local.get(["psn_owned", "page_owned", "manual_owned", "not_owned"]);
    const seen = new Set((d.not_owned || []).map((n) => PSEMatch.titleKey(n)));
    const merged = [];
    for (const name of [...(d.psn_owned || []), ...(d.page_owned || []), ...(d.manual_owned || [])]) {
      const key = PSEMatch.titleKey(name);
      if (key && !seen.has(key)) {
        seen.add(key);
        merged.push(name);
      }
    }
    return merged;
  }

  /** Remembers which of the names the user took off the list came from PSN, for as long as PSN is connected. */
  async function noteRemoved(names) {
    const d = await chrome.storage.local.get(["psn_owned", "psn_removed"]);
    const mine = new Set(d.psn_owned || []);
    const add = names.filter((n) => mine.has(n));
    if (add.length) await chrome.storage.local.set({ psn_removed: [...new Set([...(d.psn_removed || []), ...add])] });
  }

  /** Disconnect removes everything that came from PSN (tokens, library, cached trophies) and keeps manual_owned. */
  async function disconnect() {
    generation++;
    lastSyncTime = 0;
    // The names the user took off the list are PSN data too when they came from there
    const d = await chrome.storage.local.get(["psn_owned", "psn_removed", "page_owned", "not_owned"]);
    const fromPsn = [...(d.psn_owned || []), ...(d.psn_removed || [])]; // a later sync may no longer list a removed game
    if ((d.not_owned || []).length && fromPsn.length) {
      const keys = (list) => new Set((list || []).map((n) => PSEMatch.titleKey(n)));
      const [psn, page] = [keys(fromPsn), keys(d.page_owned)];
      await chrome.storage.local.set({ not_owned: d.not_owned.filter((n) => { const k = PSEMatch.titleKey(n); return !psn.has(k) || page.has(k); }) });
    }
    const ofPsn = (k) => /^(psn_|pse_cache_psn_)/.test(k);
    for (const area of [chrome.storage.local, chrome.storage.session]) {
      const keys = Object.keys(await area.get(null)).filter(ofPsn);
      if (keys.length) await area.remove(keys);
    }
    log("disconnected", {});
    return { success: true };
  }

  async function findNpsso() {
    for (const domain of [SONY_URL, "https://store.playstation.com"]) {
      const c = await chrome.cookies.get({ url: domain, name: "npsso" });
      if (c && c.value) return c.value;
    }
    return null;
  }

  /** Is there a Sony sign-in in this browser? The token itself never leaves the worker. */
  async function detect() {
    try {
      return { found: !!(await findNpsso()) };
    } catch (e) {
      return { found: false, error: e.message };
    }
  }

  async function connectDetected(opts) {
    const npsso = await findNpsso().catch(() => null);
    return npsso ? authenticate(npsso, opts) : { success: false, error: "psnTokenNotFound" };
  }

  return {
    authenticate, getAccessToken, fetchLibrary, fetchProfile,
    fetchTrophyInfo, fetchTrophyRarity, getStatus, getMergedOwned, noteRemoved, disconnect,
    detect, connectDetected, start, generation: () => generation, installRedirectObserver, installNoOriginRule, SYNC_INTERVAL
  };
})();

self.PSN = PSN;
