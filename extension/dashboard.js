// The full list: wishlist, owned games and recorded prices. Reads and writes through the service worker only.
document.addEventListener("DOMContentLoaded", async () => {
  await initI18n();
  localizePage();
  document.title = `${t("dashTitle")} · PS Store Enhancer`;

  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  const { escapeHtml: esc } = PSEHelpers;
  const LOCALE = PSEi18n.getActiveLang().replace("_", "-");
  const money = (n, cur) => PSEHelpers.formatMoney(n, cur, 1, LOCALE);
  const dateFmt = new Intl.DateTimeFormat(LOCALE, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  const dayText = (day) => dateFmt.format(new Date(day * 86400000));
  const UNDO_MS = 10000;
  const ICONS = { graph: "M4 20V9M10 20V4M16 20v-8M22 20H2", remove: "M6 6l12 12M18 6L6 18" };
  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

  const sync = await chrome.storage.sync.get(["theme", "pspricesRegion"]);
  const light = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  const theme = ["light", "dark", "contrast"].includes(sync.theme) ? sync.theme : light ? "light" : "dark";
  document.body.classList.toggle("theme-light", theme === "light");
  document.body.classList.toggle("theme-contrast", theme === "contrast");

  let data = { wishlist: [], owned: [], history: [], hasPlus: false };
  let tab = "wishlist";
  let rows = []; // what is on screen, in order
  const selected = new Set(); // row keys

  const keyOf = { wishlist: (g) => `${g.region || ""}|${g.productId || `n:${g.name}`}`, owned: (g) => g.name, history: (g) => g.series };
  const key = (g) => keyOf[tab](g);

  async function load() {
    const r = await send({ type: "GET_LIBRARY" });
    if (r && r.ok) data = r;
    paint();
  }

  /* ──── list ──── */
  /** Only while the price can still be today's: what was on sale when it was last read may not be any more. */
  const onSale = (g) => (tab === "history" ? g.orig > g.now && PSEAlerts.isCurrent({ seenAt: g.day * 86400000, ends: g.ends }, Date.now()) : PSEAlerts.onSale(g, Date.now()));
  const priceOf = (g) => (tab === "history" ? g.now : g.psPrice ? g.psPrice.amount : null);
  const offOf = (g) => {
    const orig = !onSale(g) ? 0 : tab === "history" ? g.orig : g.psPrice.orig;
    const now = priceOf(g);
    return orig > now ? 1 - now / orig : 0;
  };
  const collator = new Intl.Collator(LOCALE, { numeric: true, sensitivity: "base" });
  const SORT = {
    added: (a, b) => (b.addedAt || b.day || 0) - (a.addedAt || a.day || 0),
    name: (a, b) => collator.compare(a.name, b.name),
    price: (a, b) => (priceOf(a) ?? Infinity) - (priceOf(b) ?? Infinity),
    discount: (a, b) => offOf(b) - offOf(a)
  };

  function paint() {
    for (const k of ["wishlist", "owned", "history"]) $(`n-${k}`).textContent = data[k].length ? String(data[k].length) : "";
    const q = $("filter").value.trim().toLocaleLowerCase();
    if (tab === "history" && $("show").value === "ready") $("show").value = "all";
    $("show").querySelector('[value="ready"]').hidden = tab === "history";
    const show = tab === "owned" ? "all" : $("show").value;
    rows = data[tab].filter((g) => (!q || g.name.toLocaleLowerCase().includes(q)) && (show === "all" || (show === "ready" ? g.ready : onSale(g))));
    rows.sort(tab === "owned" ? SORT.name : SORT[$("sort").value]);
    $("show").hidden = $("sort").hidden = tab === "owned";
    $("bulk").hidden = tab === "history" || !rows.length;
    $("bulkOwned").hidden = tab !== "wishlist";
    const shown = new Set(rows.map(key));
    for (const k of selected) if (!shown.has(k)) selected.delete(k);
    $("games").innerHTML = rows.map(rowHtml).join("");
    $("empty").hidden = rows.length > 0;
    $("empty").textContent = data[tab].length ? t("addNone") : t({ wishlist: "wishlistEmpty", owned: "emptyList", history: "dashEmptyHistory" }[tab]);
    paintSelection();
    paintTotal();
  }

  function rowHtml(g, i) {
    const name = esc(g.name);
    const link = g.storeUrl ? PSEHelpers.sanitizeUrl(g.storeUrl) : "#";
    const title = link !== "#" ? `<a class="game-name" href="${esc(link)}" target="_blank" rel="noopener noreferrer" dir="auto">${name}</a>` : `<span class="game-name" dir="auto">${name}</span>`;
    const check = tab === "history" ? "<span></span>" : `<input type="checkbox" class="sel" aria-label="${name}"${selected.has(key(g)) ? " checked" : ""}>`;
    const act = (what, label, text) => `<button type="button" class="act" data-act="${what}" aria-label="${esc(label)}: ${name}" title="${esc(label)}"${what === "remove" ? "" : ' aria-expanded="false"'}>${text}</button>`;
    let sub = "";
    let price = "";
    let acts = "";
    if (tab === "wishlist") {
      const ps = g.targets.find((x) => x.platform === "ps");
      const pc = g.targets.find((x) => x.platform === "pc");
      sub = `<div class="game-sub">${[ps && PSETargetEditor.describe({ t, money }, ps), checkText(g)].filter(Boolean).map(esc).join(" · ")}</div>`;
      if (pc && !ps) {
        const text = pc.kind === "percent" ? t("targetIsPercent", `${pc.value}%`) : t("targetIsPrice", money(pc.value, "USD"));
        sub += `<div class="pc-note"><span>${esc(t("dashPcTarget"))} ${esc(text)}</span><button type="button" class="linkish" data-act="target">${esc(t("dashMakePs"))}</button></div>`;
      }
      price = priceHtml(g.psPrice && g.psPrice.amount, onSale(g) && g.psPrice.orig, g.psPrice && g.psPrice.currency, g.low);
      acts = (g.psPrice ? act("target", t("targetSet"), esc(t("wishlistColTarget"))) : "") + (g.series ? act("graph", t("dashGraph"), icon("graph")) : "") + act("remove", t("removeTitle"), icon("remove"));
    } else if (tab === "owned") {
      sub = `<div class="game-sub">${esc(g.manual ? t("srcManual") : t("srcPsn"))}</div>`;
      acts = act("remove", t("removeTitle"), icon("remove"));
    } else {
      sub = `<div class="game-sub">${esc([g.region, dayText(g.day)].filter(Boolean).join(" · "))}</div>`;
      price = priceHtml(g.now, onSale(g) && g.orig, g.currency, g.days > 1 ? g.low : null);
      acts = act("graph", t("dashGraph"), icon("graph"));
    }
    const tags = (g.ready ? `<span class="tag-ready">${esc(t("badgeTarget"))}</span>` : "") + (onSale(g) ? `<span class="tag-sale">${esc(t("dashFilterSale"))}</span>` : "");
    return `<li class="game" data-i="${i}"><div class="game-row">${check}<div>${title}${tags}${sub}</div><div class="game-price">${price}</div><div class="game-acts">${acts}</div></div></li>`;
  }

  function priceHtml(now, orig, cur, low) {
    if (!(now > 0)) return "";
    return `<b>${esc(money(now, cur))}</b>${orig > now ? `<s>${esc(money(orig, cur))}</s>` : ""}${low > 0 ? `<small>${esc(t("editionLow", money(low, cur)))}</small>` : ""}`;
  }

  function checkText(g) {
    const seen = g.psPrice && g.psPrice.seenAt ? new Date(g.psPrice.seenAt).toLocaleDateString(LOCALE) : "";
    if (g.check.code === "never") return t("checkNever");
    if (g.check.code === "today") return t("checkToday");
    if (g.check.code === "failed") return [t("checkFailed"), seen && t("checkDays", seen)].filter(Boolean).join(" · ");
    return t("checkDays", seen);
  }

  /** What the whole wishlist costs today, per currency: never added up across currencies. */
  function paintTotal() {
    const sums = new Map();
    let none = 0;
    for (const g of data.wishlist) {
      if (g.psPrice) sums.set(g.psPrice.currency, (sums.get(g.psPrice.currency) || 0) + g.psPrice.amount);
      else none++;
    }
    $("total").textContent = [sums.size && t("dashTotal", [...sums].map(([c, n]) => money(n, c)).join(" + ")), none && t("dashNoPrice", String(none))].filter(Boolean).join(" · ");
  }

  /* ──── selection ──── */
  function paintSelection() {
    const n = selected.size;
    $("selected").textContent = n ? t("dashSelected", String(n)) : "";
    $("bulkRemove").disabled = $("bulkOwned").disabled = !n;
    $("all").checked = n > 0 && n === rows.length;
    $("all").indeterminate = n > 0 && n < rows.length;
  }
  $("all").addEventListener("change", () => {
    selected.clear();
    if ($("all").checked) rows.forEach((g) => selected.add(key(g)));
    $("games").querySelectorAll(".sel").forEach((c) => { c.checked = $("all").checked; });
    paintSelection();
  });
  const chosen = () => rows.filter((g) => selected.has(key(g)));
  $("bulkRemove").addEventListener("click", () => remove(chosen()));
  $("bulkOwned").addEventListener("click", async () => {
    const games = chosen();
    const r = await send({ type: "ADD_MANUAL_OWNED", gameNames: games.map((g) => g.name) });
    if (!r || !r.ok) return;
    say(t("addDone", String(r.added.length), String(games.length - r.added.length)));
    selected.clear();
    await load();
  });

  /* ──── remove, with ten seconds to change one's mind ──── */
  let undoTimer = null;
  let undoMs = 0;
  function hideUndoLater(ms) {
    clearTimeout(undoTimer);
    undoMs = ms;
    undoTimer = setTimeout(() => { $("undo").hidden = true; }, ms);
  }
  // It does not go away while the keyboard is on it: focus would fall out of the page
  $("undo").addEventListener("focusin", () => clearTimeout(undoTimer));
  $("undo").addEventListener("focusout", () => { if (!$("undo").hidden) hideUndoLater(undoMs); });
  function say(text, canUndo = false) {
    $("undoText").textContent = text;
    $("undoBtn").hidden = !canUndo;
    $("undo").hidden = false;
    hideUndoLater(canUndo ? UNDO_MS : 4000);
  }
  async function remove(games) {
    if (!games.length) return;
    const r = await send({ type: "REMOVE_MANY", from: tab, games: games.map((g) => ({ name: g.name, productId: g.productId, region: g.region })) });
    if (!r || !r.ok) return;
    selected.clear();
    await load();
    say(t("dashRemoved", String(r.removed)), true);
    $("undoBtn").focus();
  }
  $("undoBtn").addEventListener("click", async () => {
    clearTimeout(undoTimer);
    await send({ type: "UNDO_REMOVE" });
    $("undo").hidden = true;
    await load();
    $("filter").focus();
  });

  /* ──── one row: select, target, graph, remove ──── */
  $("games").addEventListener("change", (e) => {
    if (!e.target.classList.contains("sel")) return;
    const g = rows[Number(e.target.closest(".game").dataset.i)];
    if (e.target.checked) selected.add(key(g));
    else selected.delete(key(g));
    paintSelection();
  });
  $("games").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const li = btn.closest(".game");
    const g = rows[Number(li.dataset.i)];
    if (btn.dataset.act === "remove") { await remove([g]); return; }
    const open = li.querySelector(".game-more");
    const same = open && open.dataset.what === btn.dataset.act;
    if (open) open.remove();
    li.querySelectorAll("[aria-expanded]").forEach((b) => b.setAttribute("aria-expanded", "false"));
    if (same) return;
    const box = document.createElement("div");
    box.className = "game-more";
    box.dataset.what = btn.dataset.act;
    const main = li.querySelector(`.act[data-act="${btn.dataset.act}"]`) || btn;
    const close = () => { box.remove(); main.setAttribute("aria-expanded", "false"); main.focus(); };
    if (btn.dataset.act === "graph") {
      const cur = tab === "history" ? g.currency : g.psPrice.currency;
      const r = await send({ type: "GET_SERIES", series: g.series });
      const points = (r && r.points) || [];
      if (points.length) box.append(PSEPriceGraph.draw({ doc: document, points, money: (n) => money(n, cur), date: dayText, label: g.name }));
      else box.textContent = t("dashEmptyHistory");
    } else if (g.psPrice) box.append(targetForm(g, box, close));
    else box.textContent = t("checkNever");
    if (!li.isConnected) return; // the list was redrawn while the prices were read
    li.append(box);
    main.setAttribute("aria-expanded", "true");
    const field = box.querySelector("input:checked, input, button");
    if (field) field.focus();
  });

  /** The list is drawn anew after a change; the keyboard stays on the same game. */
  async function reloadAt(g) {
    const at = key(g);
    await load();
    const li = $("games").children[rows.findIndex((x) => key(x) === at)];
    const to = (li && (li.querySelector('.act[data-act="target"]') || li.querySelector(".act"))) || $("filter");
    to.focus();
  }

  function targetForm(g, box, close) {
    return PSETargetEditor.create({
      doc: document, t, currency: g.psPrice.currency, region: g.region || null, price: g.psPrice.amount,
      target: g.targets.find((x) => x.platform === "ps") || null, hasPlus: data.hasPlus, onClose: close,
      onSave: async (target) => {
        // A PC target set before 4.0 stays unless a PlayStation target takes its place
        const r = await send({
          type: "SET_WISHLIST_TARGET", gameName: g.name, targets: target ? [target] : g.targets.filter((x) => x.platform === "pc"),
          game: { conceptId: g.conceptId, productId: g.productId, region: g.region }
        });
        if (!r || !r.ok) return;
        if (r.askDaily) {
          box.replaceChildren(PSETargetEditor.askDaily({ doc: document, t, onAnswer: async (on) => { await send({ type: "SET_DAILY_CHECK", on }); await reloadAt(g); } }));
          const yes = box.querySelector("button");
          if (yes) yes.focus();
          return;
        }
        await reloadAt(g);
        say(r.met != null ? t("targetAlreadyMet", money(r.met, g.psPrice.currency)) : t("saved"));
      }
    });
  }

  /* ──── tabs: arrow keys move between them ──── */
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  function choose(btn) {
    tab = btn.id.slice(4);
    tabs.forEach((b) => { b.setAttribute("aria-selected", String(b === btn)); b.tabIndex = b === btn ? 0 : -1; });
    $("panel").setAttribute("aria-labelledby", btn.id);
    selected.clear();
    paint();
  }
  tabs.forEach((btn, i) => {
    btn.addEventListener("click", () => choose(btn));
    btn.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      const dir = document.documentElement.dir === "rtl" ? -1 : 1;
      const next = e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : tabs[(i + step * dir + tabs.length) % tabs.length];
      next.focus();
      choose(next);
    });
  });
  $("filter").addEventListener("input", paint);
  $("show").addEventListener("change", paint);
  $("sort").addEventListener("change", paint);

  /* ──── add games ──── */
  let found = [];
  function openAdd(on) {
    $("addPanel").hidden = !on;
    $("addBtn").setAttribute("aria-expanded", String(on));
    if (!on) { found = []; $("addText").value = ""; $("addMsg").textContent = ""; $("addResult").hidden = true; }
  }
  $("addBtn").addEventListener("click", () => { openAdd($("addPanel").hidden); if (!$("addPanel").hidden) $("addText").focus(); });
  $("addClose").addEventListener("click", () => { openAdd(false); $("addBtn").focus(); });
  $("addFileBtn").addEventListener("click", () => $("addFile").click());
  $("addFile").addEventListener("change", async () => {
    const file = $("addFile").files[0];
    if (file) await read(await file.text());
    $("addFile").value = "";
  });
  $("addRead").addEventListener("click", () => read($("addText").value));

  async function read(text) {
    const region = String(sync.pspricesRegion || "US").toLowerCase();
    const games = PSELibrary.parseList(text, `en-${region}`, PSEMatch.titleKey);
    const nameless = games.filter((g) => !g.name);
    if (nameless.length) {
      $("addRead").disabled = true;
      $("addMsg").textContent = t("wishlistChecking");
      try {
        const r = await send({ type: "NAME_LINKS", games: nameless });
        for (const n of (r && r.games) || []) Object.assign(nameless.find((g) => g.storeUrl === n.storeUrl) || {}, n);
      } finally {
        $("addRead").disabled = false;
      }
    }
    offer(games.filter((g) => g.name), games.filter((g) => !g.name).length);
  }

  /** @param {number} [unnamed] links whose page did not give a name: said, not dropped in silence */
  function offer(games, unnamed = 0) {
    found = games;
    $("addMsg").textContent = [games.length ? t("addFound", String(games.length)) : t("addNone"), unnamed && t("addUnnamed", String(unnamed))].filter(Boolean).join(" ");
    $("addResult").hidden = !games.length;
    $("addList").innerHTML = games.map((g, i) => `<li><label><input type="checkbox" data-i="${i}" checked><span dir="auto">${esc(g.name)}</span>${g.amount > 0 ? `<small>${esc(money(g.amount, g.currency))}</small>` : ""}</label></li>`).join("");
  }
  async function add(to) {
    const pick = [...$("addList").querySelectorAll("input:checked")].map((c) => found[Number(c.dataset.i)]);
    if (!pick.length) return;
    const r = to === "wishlist" ? await send({ type: "ADD_WISHES", games: pick }) : await send({ type: "ADD_MANUAL_OWNED", gameNames: pick.map((g) => g.name) });
    if (!r || !r.ok) return;
    const added = to === "wishlist" ? r.added : r.added.length;
    openAdd(false);
    choose($(`tab-${to}`));
    await load();
    say(t("addDone", String(added), String(pick.length - added)));
    $("addBtn").focus();
  }
  $("addToWishlist").addEventListener("click", () => add("wishlist"));
  $("addToOwned").addEventListener("click", () => add("owned"));

  $("settingsBtn").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("checkBtn").addEventListener("click", async () => {
    $("checkBtn").disabled = true;
    $("checkBtn").textContent = t("wishlistChecking");
    try {
      await send({ type: "CHECK_WISHLIST_NOW" });
      await load();
      say(t("wishlistChecked"));
    } finally {
      $("checkBtn").disabled = false;
      $("checkBtn").textContent = t("wishlistCheckNow");
    }
  });

  await load();
  if (location.hash === "#add") {
    const r = await send({ type: "TAKE_IMPORT" });
    history.replaceState(null, "", location.pathname);
    openAdd(true);
    offer((r && r.games) || []);
  }
});
