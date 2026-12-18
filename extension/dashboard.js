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
  const ICONS = { graph: "M4 20V9M10 20V4M16 20v-8M22 20H2", remove: "M6 6l12 12M18 6L6 18", tag: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01" };
  const DAY = 86400000;
  const today = () => PSEPlans.localDay(); // the user's calendar day
  const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
  const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
  const monthLong = new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" });
  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

  const sync = await chrome.storage.sync.get(["theme", "pspricesRegion"]);
  const light = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  const theme = ["light", "dark", "contrast"].includes(sync.theme) ? sync.theme : light ? "light" : "dark";
  document.body.classList.toggle("theme-light", theme === "light");
  document.body.classList.toggle("theme-contrast", theme === "contrast");

  let data = { wishlist: [], owned: [], history: [], purchases: [], budget: null, hasPlus: false };
  let tab = "wishlist";
  let rows = []; // what is on screen, in order
  const selected = new Set(); // row keys

  const keyOf = { wishlist: (g) => `${g.region || ""}|${g.productId || `n:${g.name}`}`, owned: (g) => g.name, history: (g) => g.series, purchases: (g) => g.id };
  const key = (g) => keyOf[tab](g);

  async function load() {
    const r = await send({ type: "GET_LIBRARY" });
    if (r && r.ok) data = { ...r, purchases: r.purchases || [], budget: r.budget || null };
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
  const RANK = { must: 0, maybe: 2 };
  const rankOf = (g) => (g.priority in RANK ? RANK[g.priority] : 1);
  const relDay = (g) => (g.release && PSEPlans.releaseState(g) && PSEPlans.releaseState(g).state !== "out" ? g.release.day : Infinity);
  const SORT = {
    added: (a, b) => (b.addedAt || b.day || 0) - (a.addedAt || a.day || 0),
    priority: (a, b) => rankOf(a) - rankOf(b) || collator.compare(a.name, b.name),
    release: (a, b) => relDay(a) - relDay(b) || collator.compare(a.name, b.name),
    bought: (a, b) => b.day - a.day || (a.id < b.id ? 1 : -1),
    name: (a, b) => collator.compare(a.name, b.name),
    price: (a, b) => (priceOf(a) ?? Infinity) - (priceOf(b) ?? Infinity),
    discount: (a, b) => offOf(b) - offOf(a)
  };

  const SHOW = {
    all: () => true,
    ready: (g) => g.ready,
    sale: (g) => onSale(g),
    must: (g) => g.priority === "must",
    upcoming: (g) => { const s = PSEPlans.releaseState(g); return !!s && s.state !== "out"; }
  };
  const WISH_ONLY = ["ready", "must", "upcoming", "priority", "release"];

  function paint() {
    for (const k of ["wishlist", "owned", "history", "purchases"]) $(`n-${k}`).textContent = data[k].length ? String(data[k].length) : "";
    const q = $("filter").value.trim().toLocaleLowerCase();
    // What only the wishlist has is not offered on the other tabs
    for (const sel of [$("show"), $("sort")]) {
      for (const o of sel.options) o.hidden = tab !== "wishlist" && WISH_ONLY.includes(o.value);
      if (sel.selectedOptions[0] && sel.selectedOptions[0].hidden) sel.value = sel.options[0].value;
    }
    paintGroups();
    const plain = tab === "owned" || tab === "purchases";
    const show = plain ? "all" : $("show").value;
    const group = tab === "wishlist" ? $("group").value.toLocaleLowerCase() : "";
    rows = data[tab].filter((g) => (!q || g.name.toLocaleLowerCase().includes(q)) && SHOW[show](g) && (!group || (g.groups || []).some((x) => x.toLocaleLowerCase() === group)));
    rows.sort(tab === "owned" ? SORT.name : tab === "purchases" ? SORT.bought : SORT[$("sort").value]);
    $("show").hidden = $("sort").hidden = plain;
    $("bulk").hidden = tab === "history" || tab === "purchases" || !rows.length;
    $("bulkOwned").hidden = tab !== "wishlist";
    const shown = new Set(rows.map(key));
    for (const k of selected) if (!shown.has(k)) selected.delete(k);
    $("games").innerHTML = rows.map(rowHtml).join("");
    $("empty").hidden = rows.length > 0;
    $("empty").textContent = data[tab].length ? t("addNone") : t({ wishlist: "wishlistEmpty", owned: "emptyList", history: "dashEmptyHistory", purchases: "purchEmpty" }[tab]);
    paintSelection();
    paintTotal();
    paintBudget();
    paintSpend();
  }

  /** The group filter lists the groups in use; it is there only when there are some. */
  function paintGroups() {
    const sel = $("group");
    const groups = PSEPlans.groupsOf(data.wishlist, LOCALE);
    const was = sel.value;
    sel.replaceChildren(sel.options[0]);
    for (const g of groups) sel.add(new Option(g, g));
    sel.value = groups.some((g) => g === was) ? was : "";
    sel.hidden = tab !== "wishlist" || !groups.length;
  }

  function rowHtml(g, i) {
    const name = esc(g.name);
    const link = g.storeUrl ? PSEHelpers.sanitizeUrl(g.storeUrl) : "#";
    const title = link !== "#" ? `<a class="game-name" href="${esc(link)}" target="_blank" rel="noopener noreferrer" dir="auto">${name}</a>` : `<span class="game-name" dir="auto">${name}</span>`;
    const check = tab === "history" || tab === "purchases" ? "<span></span>" : `<input type="checkbox" class="sel" aria-label="${name}"${selected.has(key(g)) ? " checked" : ""}>`;
    const act = (what, label, text) => `<button type="button" class="act" data-act="${what}" aria-label="${esc(label)}: ${name}" title="${esc(label)}"${what === "remove" ? "" : ' aria-expanded="false"'}>${text}</button>`;
    let sub = "";
    let price = "";
    let acts = "";
    if (tab === "wishlist") {
      const ps = g.targets.find((x) => x.platform === "ps");
      const pc = g.targets.find((x) => x.platform === "pc");
      sub = `<div class="game-sub">${[releaseText(g), ps && PSETargetEditor.describe({ t, money }, ps), checkText(g)].filter(Boolean).map(esc).join(" · ")}</div>`;
      if (pc && !ps) {
        const text = pc.kind === "percent" ? t("targetIsPercent", `${pc.value}%`) : t("targetIsPrice", money(pc.value, "USD"));
        sub += `<div class="pc-note"><span>${esc(t("dashPcTarget"))} ${esc(text)}</span><button type="button" class="linkish" data-act="target">${esc(t("dashMakePs"))}</button></div>`;
      }
      price = priceHtml(g.psPrice && g.psPrice.amount, onSale(g) && g.psPrice.orig, g.psPrice && g.psPrice.currency, g.low);
      acts = (g.psPrice ? act("target", t("targetSet"), esc(t("wishlistColTarget"))) : "") + act("bought", t("boughtTitle"), esc(t("actBought"))) + act("meta", t("metaEdit"), icon("tag")) +
        (g.series ? act("graph", t("dashGraph"), icon("graph")) : "") + act("remove", t("removeTitle"), icon("remove"));
    } else if (tab === "purchases") {
      const saved = g.full != null && g.full > g.price ? g.full - g.price : 0;
      sub = `<div class="game-sub">${esc([dayText(g.day), saved > 0 ? t("purchSavedRow", money(saved, g.currency), `${Math.round((saved / g.full) * 100)}%`) : g.full == null ? t("purchNoFull") : ""].filter(Boolean).join(" · "))}</div>`;
      price = g.price > 0 ? priceHtml(g.price, g.full, g.currency, null) : `<b>${esc(t("purchFree"))}</b>`;
      acts = act("remove", t("removeTitle"), icon("remove"));
    } else if (tab === "owned") {
      sub = `<div class="game-sub">${esc(g.manual ? t("srcManual") : t("srcPsn"))}</div>`;
      acts = act("remove", t("removeTitle"), icon("remove"));
    } else {
      sub = `<div class="game-sub">${esc([g.region, dayText(g.day)].filter(Boolean).join(" · "))}</div>`;
      price = priceHtml(g.now, onSale(g) && g.orig, g.currency, g.days > 1 ? g.low : null);
      acts = act("graph", t("dashGraph"), icon("graph"));
    }
    const plan = tab !== "wishlist" ? "" :
      (g.priority ? `<span class="tag-${g.priority}">${esc(t(g.priority === "must" ? "prioMust" : "prioMaybe"))}</span>` : "") +
      (preOrder(g) ? `<span class="tag-pre">${esc(t("relPreOrder"))}</span>` : "") +
      (g.groups || []).map((x) => `<span class="tag-group" dir="auto">${esc(x)}</span>`).join("");
    const tags = (g.ready ? `<span class="tag-ready">${esc(t("badgeTarget"))}</span>` : "") + (tab !== "purchases" && onSale(g) ? `<span class="tag-sale">${esc(t("dashFilterSale"))}</span>` : "") + plan;
    return `<li class="game" data-i="${i}"><div class="game-row">${check}<div>${title}${tags}${sub}</div><div class="game-price">${price}</div><div class="game-acts">${acts}</div></div></li>`;
  }

  function priceHtml(now, orig, cur, low) {
    if (!(now > 0)) return "";
    return `<b>${esc(money(now, cur))}</b>${orig > now ? `<s>${esc(money(orig, cur))}</s>` : ""}${low > 0 ? `<small>${esc(t("editionLow", money(low, cur)))}</small>` : ""}`;
  }

  /** When it comes out, from the game's own store page; nothing once it has been out for a month. */
  function releaseText(g) {
    const s = PSEPlans.releaseState(g);
    if (!s) return "";
    if (s.state === "upcoming") return t("relOn", dayText(g.release.day));
    return s.state === "today" ? t("relToday") : t("relOut", dayText(g.release.day));
  }
  const preOrder = (g) => !!(g.release && g.release.preOrder && PSEPlans.releaseState(g) && PSEPlans.releaseState(g).state === "upcoming");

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
  /** What Undo does: by default the worker's own undo; a purchase taken off the list is put back as it was. */
  let undoWith = null;
  async function remove(games) {
    if (!games.length) return;
    if (tab === "purchases") {
      const p = games[0];
      const r = await send({ type: "REMOVE_PURCHASE", id: p.id });
      if (!r || !r.ok) return;
      undoWith = () => send({ type: "ADD_PURCHASE", purchase: p });
      await load();
      say(t("dashRemoved", "1"), true);
      $("undoBtn").focus();
      return;
    }
    const r = await send({ type: "REMOVE_MANY", from: tab, games: games.map((g) => ({ name: g.name, productId: g.productId, region: g.region })) });
    if (!r || !r.ok) return;
    selected.clear();
    undoWith = null;
    await load();
    say(t("dashRemoved", String(r.removed)), true);
    $("undoBtn").focus();
  }
  $("undoBtn").addEventListener("click", async () => {
    clearTimeout(undoTimer);
    const undo = undoWith;
    undoWith = null;
    await (undo ? undo() : send({ type: "UNDO_REMOVE" }));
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
    } else if (btn.dataset.act === "bought") box.append(boughtForm(g, close));
    else if (btn.dataset.act === "meta") box.append(metaForm(g, close));
    else if (g.psPrice) box.append(targetForm(g, box, close));
    else box.textContent = t("checkNever");
    if (!li.isConnected) return; // the list was redrawn while the prices were read
    li.append(box);
    main.setAttribute("aria-expanded", "true");
    const field = box.querySelector("input:checked, input:not([type=hidden]), button");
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

  /* ──── bought: the price is kept, the game leaves the wishlist ──── */
  const field = (label, html) => `<label><span>${esc(label)}</span> ${html}</label>`;
  const num = (name, value, required) => `<input name="${name}" type="number" min="0" step="0.01" inputmode="decimal"${required ? " required" : ""} value="${value === "" || value == null ? "" : esc(String(value))}">`;
  /** The currency the user uses most: the budget's, else the last purchase's, else the store's country. */
  const usualCurrency = () => (data.budget && data.budget.currency) || (data.purchases[data.purchases.length - 1] || {}).currency ||
    PSEHelpers.currencyFromStorePath(`/en-${String(sync.pspricesRegion || "US").toLowerCase()}/`) || "USD";

  /** @param {object|null} g a wishlist entry, or null for a purchase typed in by hand */
  function boughtForm(g, close) {
    const f = document.createElement("form");
    f.className = "plan-form";
    f.noValidate = true;
    const p = g && g.psPrice;
    const cur = p ? p.currency : usualCurrency();
    const full = p ? (onSaleNow(g) && p.orig > p.amount ? p.orig : p.amount) : "";
    f.innerHTML = `<div class="plan-fields">${g ? "" : field(t("purchName"), '<input name="name" class="wide" required maxlength="200" dir="auto" autocomplete="off">')}
      ${field(t("boughtPaid"), num("price", p ? p.amount : "", true))}${field(t("boughtFull"), num("full", full))}
      ${p ? `<input type="hidden" name="currency" value="${esc(cur)}">` : field(t("budgetCurrency"), `<input name="currency" class="cur" maxlength="3" required value="${esc(cur)}" autocomplete="off">`)}
      ${field(t("boughtDate"), `<input name="date" type="date" required value="${isoOf(today())}" max="${isoOf(today())}">`)}</div>
      <label class="plan-check"><input type="checkbox" name="owned" checked> ${esc(t("boughtOwned"))}</label>
      <p class="plan-error" role="alert" hidden></p>
      <div class="btn-row"><button type="submit" class="btn btn-p">${esc(t("boughtSave"))}</button><button type="button" class="btn btn-g" data-cancel>${esc(t("backupCancel"))}</button></div>`;
    f.querySelector("[data-cancel]").addEventListener("click", close);
    const save = f.querySelector("button[type=submit]");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (save.disabled) return; // a second click while the first is on its way would record it twice
      const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : "");
      const day = Math.floor(Date.parse(`${v("date")}T00:00:00Z`) / DAY);
      const purchase = PSEPlans.cleanPurchase({
        name: g ? g.name : v("name"), price: v("price") === "" ? NaN : Number(v("price")), full: v("full"), currency: v("currency").toUpperCase(),
        day: Number.isInteger(day) ? day : NaN, region: g ? g.region : null, productId: g ? g.productId : null, conceptId: g ? g.conceptId : null
      });
      const err = f.querySelector(".plan-error");
      if (!purchase) {
        err.textContent = t("boughtInvalid");
        err.hidden = false;
        return;
      }
      save.disabled = true;
      const r = await send({ type: "ADD_PURCHASE", purchase, markOwned: f.elements.owned.checked, ...(g ? { fromWishlist: { name: g.name, productId: g.productId, conceptId: g.conceptId, region: g.region } } : {}) });
      if (!r || !r.ok) {
        save.disabled = false;
        err.textContent = t("boughtInvalid");
        err.hidden = false;
        return;
      }
      undoWith = null; // the worker keeps what Undo takes back: the purchase, the owned game it added, the wishlist entry
      if (!g) { $("purchAddBox").replaceChildren(); $("purchAddBtn").setAttribute("aria-expanded", "false"); }
      await load();
      say(g && r.removed ? t("boughtDone") : t("saved"), true);
      $("undoBtn").focus();
    });
    return f;
  }
  const onSaleNow = (g) => PSEAlerts.onSale(g, Date.now());

  /* ──── priority and groups ──── */
  function metaForm(g, close) {
    const f = document.createElement("form");
    f.className = "plan-form";
    const radio = (value, label) => `<label><input type="radio" name="prio" value="${value}"${(g.priority || "") === value ? " checked" : ""}> ${esc(t(label))}</label>`;
    const known = PSEPlans.groupsOf(data.wishlist, LOCALE);
    const listId = `groups-${Math.random().toString(36).slice(2, 8)}`;
    f.innerHTML = `<fieldset><legend>${esc(t("prioLabel"))}</legend><div class="radios">${radio("", "prioNone")}${radio("must", "prioMust")}${radio("maybe", "prioMaybe")}</div></fieldset>
      <div class="plan-fields">${field(t("groupsLabel"), `<input name="groups" class="wide" list="${listId}" dir="auto" autocomplete="off" value="${esc((g.groups || []).join(", "))}">`)}
      <datalist id="${listId}">${known.map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist></div>
      <p class="card-desc">${esc(t("groupsHelp"))}</p>
      <div class="btn-row"><button type="submit" class="btn btn-p">${esc(t("metaSave"))}</button><button type="button" class="btn btn-g" data-cancel>${esc(t("backupCancel"))}</button></div>`;
    f.querySelector("[data-cancel]").addEventListener("click", close);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const groups = PSEPlans.cleanGroups(f.elements.groups.value.split(/[,،、，;]/));
      const r = await send({ type: "SET_WISH_META", gameName: g.name, game: { conceptId: g.conceptId, productId: g.productId, region: g.region }, priority: f.elements.prio.value || null, groups });
      if (!r || !r.ok) return;
      await reloadAt(g);
      say(t("saved"));
    });
    return f;
  }

  /* ──── the month's budget ──── */
  function paintBudget() {
    $("budget").hidden = tab !== "wishlist";
    if (tab !== "wishlist") return;
    const b = data.budget;
    $("budgetEdit").textContent = t(b ? "budgetEdit" : "budgetSet");
    const body = $("budgetBody");
    if (!b) {
      body.innerHTML = `<p class="card-desc">${esc(t("budgetNone"))}</p>`;
      return;
    }
    const plan = PSEPlans.budgetPlan(data.wishlist, b, PSEPlans.spentThisMonth(data.purchases, b.currency));
    const m = (n) => money(n, b.currency);
    const used = Math.min(1, plan.spent / plan.amount);
    const names = plan.fits.map((g) => g.name);
    const fits = names.length ? t("budgetFits", names.slice(0, 6).join(", ") + (names.length > 6 ? ` +${names.length - 6}` : "")) : t("budgetFitsNone");
    body.innerHTML = `<div class="budget-lines">
      <p><b>${esc(plan.left < 0 ? t("budgetOverLine", monthLong.format(new Date(today() * DAY)), m(plan.spent), m(-plan.left)) : t("budgetLine", monthLong.format(new Date(today() * DAY)), m(plan.spent), m(plan.left)))}</b></p>
      <div class="meter${plan.left < 0 ? " over" : ""}" aria-hidden="true"><span></span></div>
      ${plan.priced ? `<p>${esc(t("budgetList", m(plan.now), m(plan.atTargets)))}</p><p>${esc(fits)}</p>` : ""}
      ${plan.unpriced ? `<p>${esc(t("budgetOther", String(plan.unpriced)))}</p>` : ""}</div>`;
    body.querySelector(".meter>span").style.inlineSize = `${Math.round(used * 100)}%`; // through the style object: no inline style in the markup
  }
  function openBudget(on) {
    $("budgetForm").hidden = !on;
    $("budgetEdit").setAttribute("aria-expanded", String(on));
    $("budgetError").hidden = true;
    if (!on) return;
    const cur = new Set([...data.wishlist.map((g) => g.psPrice && g.psPrice.currency), ...data.purchases.map((p) => p.currency)].filter(Boolean));
    $("budgetCurrencies").replaceChildren(...[...cur].map((c) => new Option(c, c)));
    $("budgetAmount").value = data.budget ? String(data.budget.amount) : "";
    $("budgetCurrency").value = data.budget ? data.budget.currency : usualCurrency();
    $("budgetRemove").hidden = !data.budget;
    $("budgetAmount").focus();
  }
  $("budgetEdit").addEventListener("click", () => openBudget($("budgetForm").hidden));
  $("budgetCancel").addEventListener("click", () => { openBudget(false); $("budgetEdit").focus(); });
  $("budgetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const budget = PSEPlans.cleanBudget({ amount: $("budgetAmount").value, currency: $("budgetCurrency").value.trim() });
    const r = budget && (await send({ type: "SET_BUDGET", budget }));
    if (!r || !r.ok) {
      $("budgetError").textContent = t("budgetInvalid");
      $("budgetError").hidden = false;
      return;
    }
    openBudget(false);
    await load();
    $("budgetEdit").focus();
    say(t("saved"));
  });
  $("budgetRemove").addEventListener("click", async () => {
    await send({ type: "SET_BUDGET", budget: null });
    openBudget(false);
    await load();
    $("budgetEdit").focus();
  });

  /* ──── purchases: what was spent and saved ──── */
  function paintSpend() {
    $("spend").hidden = tab !== "purchases";
    if (tab !== "purchases") return;
    const all = PSEPlans.summarisePurchases(data.purchases);
    const body = $("spendBody");
    body.replaceChildren();
    for (const s of all) {
      const m = (n) => money(n, s.currency);
      const box = document.createElement("div");
      box.className = "spend-cur";
      const pct = s.full > 0 ? Math.round((s.saved / s.full) * 100) : 0;
      const top = Math.max(...s.months.map((x) => x.spent));
      box.innerHTML = `<div class="spend-big">
          <p>${esc(t("purchSpent", String(s.count)))}<b>${esc(m(s.spent))}</b></p>
          <p class="good">${esc(t("purchSaved", `${pct}%`))}<b>${esc(m(s.saved))}</b></p>
          ${s.avgOff != null ? `<p>${esc(t("purchAvgOff", String(s.onSale)))}<b>${esc(`${s.avgOff}%`)}</b></p>` : ""}</div>
        ${top > 0 ? `<h3>${esc(t("purchMonths"))}</h3><ol class="bars">${s.months.map((x) => `<li><span>${esc(monthFmt.format(new Date(`${x.month}-01T00:00:00Z`)))}</span><span class="bar" aria-hidden="true"><span></span></span><span class="val">${esc(m(x.spent))}</span></li>`).join("")}</ol>` : ""}`;
      box.querySelectorAll(".bars .bar>span").forEach((bar, i) => { bar.style.inlineSize = `${top > 0 ? Math.round((s.months[i].spent / top) * 100) : 0}%`; });
      body.append(box);
    }
  }
  $("purchAddBtn").addEventListener("click", () => {
    const box = $("purchAddBox");
    const on = !box.firstChild;
    box.replaceChildren();
    $("purchAddBtn").setAttribute("aria-expanded", String(on));
    if (!on) return;
    box.append(boughtForm(null, () => { box.replaceChildren(); $("purchAddBtn").setAttribute("aria-expanded", "false"); $("purchAddBtn").focus(); }));
    box.querySelector("input").focus();
  });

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
  $("group").addEventListener("change", paint);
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
