/**
 * PS Store Enhancer — moving a user's data to the 4.0 shape. Service worker only.
 *
 * Up to 3.0.1 the price history was one object in storage.local (`pse_snapshots`), keyed by name and currency and
 * capped at 300 games. 4.0 keeps it in IndexedDB (db.js). The steps:
 *   1. copy what the user has to `pse_backup_v3` (no sign-in data), kept for 60 days
 *   2. copy every recorded price into the database, under "old|<old key>"
 *   3. count what arrived; only when it is all there remove the old object and write the schema number
 * The worker can be stopped after any step: the next start runs them again, and every step gives the same result twice.
 */
(function (root) {
  "use strict";

  const SCHEMA = 4;
  const KEEP_BACKUP_MS = 60 * 86400000;
  const BACKUP = "pse_backup_v3";
  // 3.0.x read every "kr" as Swedish kronor, so a price recorded as SEK may have been Norwegian or Danish
  const uncertainKey = (key) => key.startsWith("ps_SEK_");

  const finite = (v) => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

  /** The rows of one old entry; damaged points are left out. */
  function rowsOfEntry(key, entry) {
    const m = key.match(/^(?:(pc)|ps_([A-Z]{3}))_(.+)$/s);
    if (!m || !entry || !Array.isArray(entry.p)) return [];
    const byDay = new Map();
    for (const pt of entry.p) {
      if (!Array.isArray(pt) || !Number.isInteger(pt[0]) || !finite(pt[1])) continue;
      byDay.set(pt[0], {
        series: m[1] ? `pc|${m[3]}` : `old|${key}`,
        day: pt[0],
        gameId: `n:${m[3]}`,
        price: Number(pt[1]),
        orig: finite(pt[2]),
        pct: finite(pt[3]),
        ends: finite(pt[4]),
        plus: finite(pt[5]),
        currency: m[1] ? "USD" : m[2],
        source: "before-4.0",
        ...(uncertainKey(key) ? { uncertain: true } : {})
      });
    }
    return [...byDay.values()];
  }

  /**
   * @param {{storage: any, sync: any, db: any, upgradeWish?: Function, now?: number}} env
   * @returns {Promise<{ran: boolean, games?: number, points?: number, skipped?: number}>}
   */
  async function run({ storage, sync, db, upgradeWish, now = Date.now() }) {
    const d = await storage.get(["pse_schema", "pse_snapshots", "wishlist", "manual_owned", "psn_owned", BACKUP]);
    if (Number(d.pse_schema) >= SCHEMA) {
      if (d[BACKUP] && now - Number(d[BACKUP].at) > KEEP_BACKUP_MS) await storage.remove(BACKUP);
      return { ran: false };
    }
    const snapshots = d.pse_snapshots && typeof d.pse_snapshots === "object" ? d.pse_snapshots : {};

    // A second run after an interruption must not replace the first, complete copy
    if (!d[BACKUP]) {
      const settings = await sync.get(null);
      await storage.set({
        [BACKUP]: { at: now, wishlist: d.wishlist || [], manual_owned: d.manual_owned || [], psn_owned: d.psn_owned || [], settings, snapshots }
      });
    }

    const games = new Map();
    const rows = [];
    let skipped = 0;
    for (const [key, entry] of Object.entries(snapshots)) {
      const own = rowsOfEntry(key, entry);
      skipped += (entry && Array.isArray(entry.p) ? entry.p.length : 0) - own.length;
      for (const row of own) {
        rows.push(row);
        const g = games.get(row.gameId) || { id: row.gameId, titleKey: row.gameId.slice(2), seen: 0 };
        g.seen = Math.max(g.seen, row.day);
        games.set(row.gameId, g);
      }
    }
    const list = [...games.values()].map((g) => ({ conceptId: null, names: {}, englishName: null, productIds: [], ...g }));
    const arrived = await db.load({ games: list, points: rows });
    if (arrived < rows.length) throw new Error(`history copy incomplete: ${arrived} of ${rows.length}`);

    if (upgradeWish && Array.isArray(d.wishlist)) await storage.set({ wishlist: d.wishlist.filter((w) => w && w.name).map((w) => upgradeWish({ ...w })) });
    await storage.set({ pse_schema: SCHEMA });
    await storage.remove("pse_snapshots");
    return { ran: true, games: games.size, points: rows.length, skipped };
  }

  const api = { SCHEMA, BACKUP, run, rowsOfEntry };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSEMigrations = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
