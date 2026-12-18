/** The full list's purchases, priorities, groups, budget and release days, in the real page (dashboard.html). */
const { loadExtensionPage, closePages, until } = require("./support/page-env");

const DAY = 86400000;
const today = () => Math.floor(Date.now() / DAY);
const P1 = "UP0002-PPSA01649_00-CODREDUX00000000";
const link = (id) => `https://store.playstation.com/en-us/product/${id}`;
const wish = (name, o = {}) => ({ name, addedAt: 1, targets: [], note: "", armed: {}, storeUrl: null, series: null, low: null, ready: false, check: { code: "today" }, ...o });
const usd = (amount, orig = null) => ({ amount, currency: "USD", orig, seenAt: Date.now() });

const library = (o = {}) => ({
  ok: true, hasPlus: false, dailyCheck: false, owned: [], history: [], purchases: [], budget: null,
  wishlist: [
    wish("Zed <b>", { addedAt: 3, productId: P1, region: "US", storeUrl: link(P1), psPrice: usd(40, 80), priority: "must", groups: ["RPG", "Co-op"], release: { day: today() + 30, preOrder: true } }),
    wish("Alpha", { addedAt: 2, region: "US", psPrice: usd(70), priority: "maybe" }),
    wish("Beta", { addedAt: 1, region: "US", psPrice: usd(15), groups: ["rpg"], release: { day: today(), preOrder: false } })
  ],
  ...o
});
const dash = async (respond = {}, lib = {}, sync = {}) => {
  const page = loadExtensionPage("dashboard.html", { sync: { userLanguage: "en", ...sync }, respond: { GET_LIBRARY: () => library(lib), ...respond } });
  await until(() => page.$("games").children.length || !page.$("empty").hidden, "the list");
  return page;
};
const names = (page) => [...page.doc.querySelectorAll(".game-name")].map((n) => n.textContent);
const pick = (page, id, v) => { page.$(id).value = v; page.$(id).dispatchEvent(new page.win.Event("change")); };
const row = (page, name) => [...page.doc.querySelectorAll(".game")].find((li) => li.querySelector(".game-name").textContent === name);

afterEach(closePages);
afterEach(() => jest.restoreAllMocks());

describe("priorities, groups and release days in the wishlist", () => {
  test("tags show the priority, pre-order and groups as text; the release day is in the line below", async () => {
    const page = await dash();
    const zed = row(page, "Zed <b>");
    expect([...zed.querySelectorAll(".tag-must,.tag-pre,.tag-group")].map((x) => x.textContent)).toEqual(["Must-have", "Pre-order", "RPG", "Co-op"]);
    expect(zed.querySelector(".game-sub").textContent).toMatch(/^Out /);
    expect(row(page, "Beta").querySelector(".game-sub").textContent).toMatch(/^Out today/);
    expect(page.doc.querySelector(".tag-group b")).toBeNull();
  });

  test("filters: must-haves, coming out, and one group (without case); sorting by priority and release", async () => {
    const page = await dash();
    pick(page, "show", "must");
    expect(names(page)).toEqual(["Zed <b>"]);
    pick(page, "show", "upcoming");
    expect(names(page)).toEqual(["Zed <b>", "Beta"]);
    pick(page, "show", "all");
    expect([...page.$("group").options].map((o) => o.value)).toEqual(["", "Co-op", "RPG"]);
    pick(page, "group", "RPG");
    expect(names(page)).toEqual(["Zed <b>", "Beta"]);
    pick(page, "group", "");
    pick(page, "sort", "priority");
    expect(names(page)).toEqual(["Zed <b>", "Beta", "Alpha"]);
    pick(page, "sort", "release");
    expect(names(page)).toEqual(["Beta", "Zed <b>", "Alpha"]);
  });

  test("the wishlist's own filters and sorts are not offered on the other tabs", async () => {
    const page = await dash();
    page.$("tab-history").click();
    expect([...page.$("show").options].filter((o) => !o.hidden).map((o) => o.value)).toEqual(["all", "sale"]);
    expect(page.$("group").hidden).toBe(true);
    expect(page.$("budget").hidden).toBe(true);
  });

  test("priority and groups are saved from the row; groups are split on commas", async () => {
    const page = await dash({ SET_WISH_META: () => ({ ok: true }) });
    const alpha = row(page, "Alpha");
    alpha.querySelector('[data-act="meta"]').click();
    await until(() => alpha.querySelector(".plan-form"), "the form");
    expect(alpha.querySelector('input[name="prio"]:checked').value).toBe("maybe");
    alpha.querySelector('input[name="prio"][value="must"]').checked = true;
    alpha.querySelector('input[name="groups"]').value = " Indie ,  , Co-op, indie";
    alpha.querySelector('button[type="submit"]').click();
    await until(() => page.calls.sent.some((m) => m.type === "SET_WISH_META"), "saved");
    expect(page.calls.sent.find((m) => m.type === "SET_WISH_META")).toMatchObject({ gameName: "Alpha", priority: "must", groups: ["Indie", "Co-op"] });
  });
});

describe("bought", () => {
  test("the form starts with today's price and the full price; saving sends the purchase and offers Undo", async () => {
    const page = await dash({ ADD_PURCHASE: (m) => ({ ok: true, purchase: { ...m.purchase, id: "abcdef12" }, removed: true }), UNDO_REMOVE: () => ({ ok: true }) });
    const zed = row(page, "Zed <b>");
    zed.querySelector('[data-act="bought"]').click();
    await until(() => zed.querySelector(".plan-form"), "the form");
    const f = zed.querySelector(".plan-form");
    expect(f.elements.price.value).toBe("40");
    expect(f.elements.full.value).toBe("80");
    expect(f.elements.currency.value).toBe("USD");
    expect(f.elements.owned.checked).toBe(true);
    f.querySelector('button[type="submit"]').click();
    await until(() => !page.$("undo").hidden, "undo");
    const sent = page.calls.sent.find((m) => m.type === "ADD_PURCHASE");
    expect(sent).toMatchObject({ purchase: { name: "Zed <b>", price: 40, full: 80, currency: "USD", day: today(), productId: P1, region: "US" }, markOwned: true, fromWishlist: { name: "Zed <b>", productId: P1, region: "US" } });
    expect(page.doc.activeElement).toBe(page.$("undoBtn"));
    page.$("undoBtn").click();
    await until(() => page.calls.sent.some((m) => m.type === "UNDO_REMOVE"), "undone");
  });

  test("a full price below the price paid is refused in the page, with a message", async () => {
    const page = await dash({ ADD_PURCHASE: () => ({ ok: true }) });
    const alpha = row(page, "Alpha");
    alpha.querySelector('[data-act="bought"]').click();
    await until(() => alpha.querySelector(".plan-form"), "the form");
    const f = alpha.querySelector(".plan-form");
    f.elements.full.value = "20";
    f.querySelector('button[type="submit"]').click();
    await until(() => !f.querySelector(".plan-error").hidden, "the error");
    expect(f.querySelector(".plan-error").getAttribute("role")).toBe("alert");
    expect(page.calls.sent.some((m) => m.type === "ADD_PURCHASE")).toBe(false);
  });
});

describe("the monthly budget", () => {
  test("no budget: one line and a button that opens the form", async () => {
    const page = await dash({ SET_BUDGET: (m) => ({ ok: true, budget: m.budget }) });
    expect(page.$("budgetBody").textContent).toMatch(/Set a monthly budget/);
    page.$("budgetEdit").click();
    expect(page.$("budgetForm").hidden).toBe(false);
    expect(page.$("budgetEdit").getAttribute("aria-expanded")).toBe("true");
    expect(page.$("budgetCurrency").value).toBe("USD");
    page.$("budgetAmount").value = "100";
    page.$("budgetForm").querySelector('button[type="submit"]').click();
    await until(() => page.calls.sent.some((m) => m.type === "SET_BUDGET"), "saved");
    expect(page.calls.sent.find((m) => m.type === "SET_BUDGET").budget).toEqual({ amount: 100, currency: "USD" });
  });

  test("with a budget: spent this month, what is left, the list at today's prices and at targets, and what fits", async () => {
    const purchases = [{ id: "aaaaaa11", name: "Old", price: 30, full: 60, currency: "USD", day: today() }, { id: "aaaaaa12", name: "Euro", price: 99, full: null, currency: "EUR", day: today() }];
    const page = await dash({}, { budget: { amount: 100, currency: "USD" }, purchases });
    const text = page.$("budgetBody").textContent;
    expect(text).toMatch(/\$30\.00 spent, \$70\.00 left/);
    expect(text).toMatch(/costs \$125\.00 today/);
    expect(text).toMatch(/Fits what is left now: Zed <b>, Beta/); // must-have first: 40 + 15, then 70 does not fit in 15
    expect(page.doc.querySelector(".meter>span").style.inlineSize).toBe("30%");
  });
});

describe("the purchases tab", () => {
  const purchases = [
    { id: "aaaaaa11", name: "Hades", price: 10, full: 25, currency: "USD", day: today() - 40 },
    { id: "aaaaaa12", name: "Stray", price: 30, full: 30, currency: "USD", day: today() },
    { id: "aaaaaa13", name: "Free one", price: 0, full: null, currency: "USD", day: today() - 1 },
    { id: "aaaaaa14", name: "Elden", price: 100, full: 200, currency: "ILS", day: today() }
  ];

  test("newest first; spent, saved and the average discount per currency; a bar per month", async () => {
    const page = await dash({}, { purchases });
    page.$("tab-purchases").click();
    expect(page.$("n-purchases").textContent).toBe("4");
    expect(names(page)).toEqual(["Elden", "Stray", "Free one", "Hades"]); // the same day: the one added last first
    expect(row(page, "Hades").querySelector(".game-sub").textContent).toMatch(/saved \$15\.00 \(60%\)/);
    expect(row(page, "Free one").querySelector(".game-price").textContent).toBe("Free");
    expect(page.$("spend").hidden).toBe(false);
    expect(page.$("bulk").hidden).toBe(true);
    const cur = page.doc.querySelectorAll(".spend-cur");
    expect(cur).toHaveLength(2);
    expect(cur[0].textContent).toMatch(/\$40\.00/);
    expect(cur[0].textContent).toMatch(/\$15\.00/);
    expect(cur[0].textContent).toMatch(/60%/);
    expect(cur[0].querySelectorAll(".bars li")).toHaveLength(12);
    expect(cur[1].textContent).toMatch(/₪/);
  });

  test("a purchase is removed with Undo that puts it back as it was", async () => {
    const page = await dash({ REMOVE_PURCHASE: () => ({ ok: true, removed: 1 }), ADD_PURCHASE: () => ({ ok: true }) }, { purchases });
    page.$("tab-purchases").click();
    row(page, "Hades").querySelector('[data-act="remove"]').click();
    await until(() => !page.$("undo").hidden, "undo");
    expect(page.calls.sent.find((m) => m.type === "REMOVE_PURCHASE").id).toBe("aaaaaa11");
    page.$("undoBtn").click();
    await until(() => page.calls.sent.some((m) => m.type === "ADD_PURCHASE"), "put back");
    expect(page.calls.sent.find((m) => m.type === "ADD_PURCHASE").purchase).toEqual(purchases[0]);
    expect(page.calls.sent.some((m) => m.type === "UNDO_REMOVE")).toBe(false);
  });

  test("a purchase typed in by hand needs a name", async () => {
    const page = await dash({ ADD_PURCHASE: (m) => ({ ok: true, purchase: { ...m.purchase, id: "bbbbbb11" } }) }, { purchases: [] });
    page.$("tab-purchases").click();
    expect(page.$("empty").textContent).toMatch(/No purchases yet/);
    page.$("purchAddBtn").click();
    const f = page.$("purchAddBox").querySelector("form");
    expect(page.doc.activeElement).toBe(f.elements.name);
    f.elements.price.value = "5";
    f.querySelector('button[type="submit"]').click();
    await until(() => !f.querySelector(".plan-error").hidden, "the error");
    f.elements.name.value = "Celeste";
    f.querySelector('button[type="submit"]').click();
    await until(() => page.calls.sent.some((m) => m.type === "ADD_PURCHASE"), "saved");
    const sent = page.calls.sent.find((m) => m.type === "ADD_PURCHASE");
    expect(sent.purchase).toMatchObject({ name: "Celeste", price: 5, currency: "USD" });
    expect(sent.fromWishlist).toBeUndefined();
  });

  test("in Hebrew the page is right to left and the new texts are translated", async () => {
    const page = await dash({}, { purchases }, { userLanguage: "he" });
    expect(page.doc.documentElement.dir).toBe("rtl");
    expect(page.$("tab-purchases").textContent).toMatch(/רכישות/);
    expect(row(page, "Zed <b>").querySelector(".tag-must").textContent).toBe("חובה");
  });
});
