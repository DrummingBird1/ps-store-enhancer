// welcome.js — onboarding page logic.
// Extracted from an inline <script> because Manifest V3's default CSP
// (script-src 'self') blocks inline scripts in extension pages.
document.addEventListener("DOMContentLoaded", async () => {
  await initI18n();
  localizePage();
  const $ = (id) => document.getElementById(id);
  // Three choices, saved as they are made. The region is a first guess; the store page that is opened corrects it.
  const s = await chrome.storage.sync.get(["pspricesRegion", "regionAutoSet", "hasPlus", "dailyCheck", "pcPrices"]);
  const guess = (navigator.language || "").split("-").pop().toUpperCase();
  const known = [...$("region").options].map((o) => o.value);
  try {
    const names = new Intl.DisplayNames([PSEi18n.getActiveLang().replace("_", "-")], { type: "region" });
    for (const o of $("region").options) o.textContent = names.of(o.value) || o.textContent;
  } catch { /* unsupported locale: keep English */ }
  $("region").value = s.regionAutoSet && known.includes(s.pspricesRegion) ? s.pspricesRegion : known.includes(guess) ? guess : "US";
  $("hasPlus").checked = !!s.hasPlus;
  $("daily").checked = !!s.dailyCheck;
  $("pcPrices").checked = s.pcPrices !== false;
  $("region").addEventListener("change", () => chrome.storage.sync.set({ pspricesRegion: $("region").value, regionAutoSet: true }));
  $("hasPlus").addEventListener("change", () => chrome.storage.sync.set({ hasPlus: $("hasPlus").checked }));
  $("pcPrices").addEventListener("change", () => chrome.storage.sync.set({ pcPrices: $("pcPrices").checked }));
  $("daily").addEventListener("change", () => chrome.runtime.sendMessage({ type: "SET_DAILY_CHECK", on: $("daily").checked }));
  const btn = document.getElementById("openSettings");
  if (btn) {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    });
  }
});
