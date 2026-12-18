/** The "tell me when" form, and list tiles whose price is only for subscribers. */
const { JSDOM } = require("jsdom");
const Editor = require("../extension/ui/target-editor.js");
const Store = require("../extension/store-adapter.js");

const { window } = new JSDOM("<!doctype html><body></body>");
const { document, Event, KeyboardEvent } = window;
const t = (k, ...a) => [k, ...a].join("|");
const ID = "EP9000-PPSA08338_00-MARVELSPIDERMAN2";

function open(more = {}) {
  const saved = [];
  let closed = 0;
  const form = Editor.create({ doc: document, t, currency: "ILS", region: "IL", price: 289, target: null, hasPlus: false, onSave: async (x) => { saved.push(x); }, onClose: () => { closed++; }, ...more });
  document.body.replaceChildren(form);
  const pick = (kind) => {
    const r = form.querySelector(`input[value="${kind}"]`);
    r.checked = true;
    r.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const submit = () => form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  return { form, saved, pick, submit, value: form.querySelector(".pse-target-value"), closed: () => closed };
}

describe("target form", () => {
  test("suggests a price, saves it in the store's currency and country", () => {
    const f = open();
    expect(f.value.value).toBe("194");
    f.value.value = "150";
    f.submit();
    expect(f.saved).toEqual([{ platform: "ps", kind: "price", value: 150, currency: "ILS", region: "IL", includePlus: false }]);
  });

  test("a low or a sale needs no number; Plus is only counted when ticked", () => {
    const f = open();
    f.pick("low");
    expect(f.form.querySelector(".pse-target-valuerow").hidden).toBe(true);
    f.form.querySelector('input[type="checkbox"]').checked = true;
    f.submit();
    expect(f.saved[0]).toMatchObject({ kind: "low", value: null, includePlus: true });
  });

  test.each([["price", ""], ["price", "0"], ["price", "-5"], ["percent", "101"]])("%s %p is refused with a message", (kind, v) => {
    const f = open();
    f.pick(kind);
    f.value.value = v;
    f.submit();
    expect(f.saved).toEqual([]);
    expect(f.form.querySelector('[role="alert"]').hidden).toBe(false);
  });

  test("an existing target is shown and can be removed; Escape closes", () => {
    const f = open({ target: { kind: "percent", value: 40, includePlus: true } });
    expect(f.value.value).toBe("40");
    f.form.querySelector(".pse-target-remove").click();
    expect(f.saved).toEqual([null]);
    f.form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(f.closed()).toBe(1);
  });

  test("every control has a name", () => {
    const { form } = open();
    for (const i of form.querySelectorAll("input")) expect((i.labels[0] || {}).textContent).toBeTruthy();
  });

  test("the daily-check question passes on exactly what was answered", () => {
    const got = [];
    const box = Editor.askDaily({ doc: document, t, onAnswer: (x) => got.push(x) });
    box.querySelectorAll("button").forEach((b) => b.click());
    expect(got).toEqual([true, false]);
  });
});

describe("list tiles", () => {
  const price = (brand) => {
    const meta = JSON.stringify({ price: { serviceBrand: brand } });
    document.body.innerHTML = `<ul class="psw-grid-list"><li><div data-qa="search#productTile0"><a href="/en-il/product/${ID}" data-telemetry-meta='${meta}'>
      <span data-qa="search#productTile0#product-name">Game</span><span data-qa="search#productTile0#price#display-price">₪ 99.00</span></a></div></li></ul>`;
    return Store.readTiles(document, { hint: "ILS" })[0].price;
  };
  test("a price for subscribers is not taken as the game's price", () => {
    expect(price(["NONE"])).toBe(99);
    expect(price(null)).toBe(99);
    expect(price(["PS_PLUS"])).toBe(null);
  });
});
