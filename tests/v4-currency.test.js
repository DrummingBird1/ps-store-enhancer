/** What each store region really charges (read from the live store on 2026-12-16) and how its prices are written. */
const H = require("../extension/helpers.js");

// path → [currency in the page's structured data, price as shown]
const LIVE = {
  "en-us": ["USD", "$69.99", 69.99], "en-il": ["ILS", "ILS 319.00", 319], "de-de": ["EUR", "€79,99", 79.99], "ja-jp": ["JPY", "¥9,800", 9800],
  "en-no": ["NOK", "kr 949,00", 949], "da-dk": ["DKK", "Kr 599,00", 599], "sv-se": ["SEK", "899.00 Kr", 899], "es-cl": ["USD", "US$69.99", 69.99],
  "es-ar": ["USD", "US$69.99", 69.99], "es-co": ["USD", "US$69.99", 69.99], "es-pe": ["USD", "US$69.99", 69.99], "es-mx": ["MXN", "1,292.24 MXN", 1292.24],
  "pt-br": ["BRL", "R$349,90", 349.9], "en-sa": ["SAR", "299.00 SAR", 299], "en-ae": ["AED", "299.00 AED", 299], "en-kw": ["USD", "$69.99", 69.99],
  "tr-tr": ["TRY", "3.199,00 TL", 3199], "ru-ua": ["UAH", "UAH 3 399,00", 3399], "en-id": ["IDR", "Rp 1,108,890", 1108890], "en-th": ["THB", "THB 2,573.00", 2573],
  "en-my": ["MYR", "RM 339.00", 339], "en-sg": ["SGD", "SGD96.90", 96.9], "en-hk": ["HKD", "HK$568.00", 568], "zh-hant-tw": ["TWD", "NT$2,320", 2320],
  "ko-kr": ["KRW", "88,900원", 88900], "en-in": ["INR", "Rs 5,999", 5999], "en-za": ["ZAR", "R 1,499.00", 1499], "pl-pl": ["PLN", "349,00 zl", 349],
  "cs-cz": ["CZK", "1 999,00 Kč", 1999], "en-hu": ["HUF", "29.990 Ft", 29990], "en-ro": ["RON", "398.90 RON", 398.9], "en-bg": ["EUR", "€79,99", 79.99],
  "de-ch": ["CHF", "CHF 79.90", 79.9], "en-is": ["EUR", "€79.99", 79.99], "en-nz": ["NZD", "$119.95", 119.95], "en-au": ["AUD", "$109.95", 109.95],
  "en-ca": ["CAD", "$89.99", 89.99], "en-gb": ["GBP", "£69.99", 69.99]
};

describe("store regions", () => {
  test.each(Object.entries(LIVE))("%s", (locale, [currency, shown, amount]) => {
    const hint = H.currencyFromStorePath(`/${locale}/concept/1`);
    expect(hint).toBe(currency);
    expect(H.parsePsPrice(shown, hint)).toEqual({ amount, currency });
    expect(H.isPlausiblePrice(amount, currency)).toBe(true);
  });

  test("older ways of writing a price that used to be lost", () => {
    expect(H.parsePsPrice("Rp 1.029.000", null)).toEqual({ amount: 1029000, currency: "IDR" });
    expect(H.parsePsPrice("69,99 лв", null)).toEqual({ amount: 69.99, currency: "BGN" });
  });

  test("the region decides what a shared sign means; a sign that names one currency still wins", () => {
    expect(H.parsePsPrice("kr 329,00", "NOK").currency).toBe("NOK");
    expect(H.parsePsPrice("329 kr", "SEK").currency).toBe("SEK");
    expect(H.parsePsPrice("¥100", "CNY").currency).toBe("CNY");
    expect(H.parsePsPrice("€10", "USD").currency).toBe("EUR");
    expect(H.parsePsPrice("US$10", "CLP").currency).toBe("USD");
    expect(H.parsePsPrice("kr 329,00", null)).toBeNull(); // three countries: do not guess
  });

  test("three-part locales are read too", () => {
    expect(H.regionFromStorePath("/zh-hant-tw/product/X")).toBe("TW");
    expect(H.regionFromStorePath("/en-il/product/X")).toBe("IL");
    expect(H.regionFromStorePath("/search/x")).toBeNull();
    expect(H.buildStoreSearchUrl("/zh-hant-tw/product/X", "a b")).toBe("https://store.playstation.com/zh-hant-tw/search/a%20b");
  });
});
