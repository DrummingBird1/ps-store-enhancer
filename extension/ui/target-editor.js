/**
 * PS Store Enhancer — the "tell me when" form, used on the store page and in the dashboard.
 * Builds DOM only; what happens on save is the caller's (onSave returns a promise).
 */
(function (root) {
  "use strict";

  let seq = 0;

  function h(doc, tag, props, ...children) {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    el.append(...children.filter((c) => c != null && c !== false));
    return el;
  }

  /** @param {{t: Function, money: Function}} env  @param {object} target  → "Your target: 99 ₪" in the user's language */
  function describe({ t, money }, target) {
    const text =
      target.kind === "price" ? t("targetIsPrice", money(target.value, target.currency)) :
      target.kind === "percent" ? t("targetIsPercent", `${target.value}%`) :
      target.kind === "low" ? t("targetIsLow") : t("targetIsSale");
    return target.includePlus ? `${text} · ${t("targetWithPlus")}` : text;
  }

  /**
   * @param {{doc: Document, t: Function, currency: string, region: string|null, price: number|null, target: object|null,
   *   hasPlus: boolean, onSave: (target: object|null) => Promise<void>, onClose: () => void}} o
   */
  function create(o) {
    const { doc, t } = o;
    const id = `pse-target-${++seq}`;
    const usable = o.target && (o.target.kind !== "price" || o.target.currency === o.currency); // a number in another currency says nothing here
    const cur = usable ? o.target : { kind: "price", value: null, includePlus: o.hasPlus };
    const kinds = [["price", "targetKindPrice"], ["percent", "targetKindPercent"], ["low", "targetKindLow"], ["sale", "targetKindSale"]];
    const form = h(doc, "form", { class: "pse-target-form", novalidate: true, "aria-label": t("targetTitle") });
    const error = h(doc, "p", { class: "pse-target-error", role: "alert", hidden: true });

    const value = h(doc, "input", { type: "number", id: `${id}-value`, min: "0", step: "any", inputmode: "decimal", class: "pse-target-value" });
    const unit = h(doc, "span", { class: "pse-target-unit" });
    const valueLabel = h(doc, "label", { for: `${id}-value`, class: "pse-sr" }, t("targetTitle"));
    const valueRow = h(doc, "div", { class: "pse-target-valuerow" }, valueLabel, value, unit);

    const radios = kinds.map(([kind, key]) =>
      h(doc, "label", { class: "pse-target-kind" }, h(doc, "input", { type: "radio", name: id, value: kind, checked: cur.kind === kind }), h(doc, "span", {}, t(key)))
    );
    const kindOf = () => form.querySelector(`input[name="${id}"]:checked`).value;
    const sync = () => {
      const kind = kindOf();
      valueRow.hidden = kind !== "price" && kind !== "percent";
      unit.textContent = kind === "percent" ? "%" : o.currency;
      value.value = kind === cur.kind && cur.value != null ? cur.value : kind === "percent" ? 30 : o.price ? suggest(o.price) : "";
      error.hidden = true;
    };

    const plus = h(doc, "input", { type: "checkbox", checked: !!cur.includePlus });
    const submit = h(doc, "button", { type: "submit", class: "pse-target-save" }, t("targetSave"));
    const remove = o.target
      ? h(doc, "button", { type: "button", class: "pse-target-remove", onclick: () => save(null) }, t("targetRemove"))
      : null;
    const close = h(doc, "button", { type: "button", class: "pse-target-close", onclick: () => o.onClose() }, t("backupCancel"));

    async function save(target) {
      for (const b of [submit, remove]) if (b) b.disabled = true;
      try {
        await o.onSave(target);
      } finally {
        for (const b of [submit, remove]) if (b) b.disabled = false;
      }
    }

    form.append(
      h(doc, "fieldset", {}, h(doc, "legend", {}, t("targetTitle")), ...radios),
      valueRow,
      h(doc, "label", { class: "pse-target-plus" }, plus, h(doc, "span", {}, t("targetHasPlus"))),
      error,
      h(doc, "div", { class: "pse-target-buttons" }, submit, remove, close)
    );
    form.addEventListener("change", (e) => { if (e.target.type === "radio") sync(); });
    form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); o.onClose(); } });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const kind = kindOf();
      const n = Number(value.value);
      const needs = kind === "price" || kind === "percent";
      if (needs && (!(n > 0) || (kind === "percent" && n > 100))) {
        error.textContent = t("targetInvalid");
        error.hidden = false;
        value.focus();
        return;
      }
      save({ platform: "ps", kind, value: needs ? n : null, currency: o.currency, region: o.region, includePlus: plus.checked });
    });
    sync();
    return form;
  }

  /** A first suggestion a third below today's price, rounded the way prices look. */
  function suggest(price) {
    const third = price * 0.67;
    if (third >= 1000) return Math.round(third / 100) * 100;
    return third >= 20 ? Math.round(third) : Math.round(third * 100) / 100;
  }

  /** The one question about the daily check, asked when the first target is set. */
  function askDaily({ doc, t, onAnswer }) {
    const box = h(doc, "div", { class: "pse-target-ask", role: "group", "aria-label": t("dailyAskTitle"), tabindex: "-1" });
    const answer = (on) => () => onAnswer(on);
    box.append(
      h(doc, "strong", {}, t("dailyAskTitle")),
      h(doc, "p", {}, t("dailyAskBody")),
      h(doc, "div", { class: "pse-target-buttons" },
        h(doc, "button", { type: "button", class: "pse-target-save", onclick: answer(true) }, t("dailyAskYes")),
        h(doc, "button", { type: "button", class: "pse-target-close", onclick: answer(false) }, t("dailyAskNo")))
    );
    return box;
  }

  const api = { create, describe, askDaily, suggest };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSETargetEditor = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
