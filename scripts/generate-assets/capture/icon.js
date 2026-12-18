// The extension's icon, "price hits target" (chosen 2026-12-18): a price line that falls onto a dashed target line.
// No letters and no PlayStation logo, shapes or colours. Drawn as SVG and rendered in Chromium at each size; 24 px and
// below use a simpler drawing with thicker lines so it stays readable in the toolbar.
//   node scripts/generate-assets/capture/icon.js <repo root>
const { launch } = require("./cdp.js"); const fs = require("fs"); const path = require("path");
const repo = path.resolve(process.argv[2] || ".");

function svg(px) {
  const small = px <= 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="${px}" height="${px}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b1650"/><stop offset="1" stop-color="#4a2393"/></linearGradient></defs>
  <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#g)"/>
  <rect x="5.5" y="5.5" width="117" height="117" rx="26.5" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="3"/>
  ${small ? `<line x1="18" y1="92" x2="110" y2="92" stroke="#f3c65a" stroke-width="10" stroke-linecap="round"/>`
          : `<line x1="20" y1="92" x2="108" y2="92" stroke="#f3c65a" stroke-width="5" stroke-dasharray="10 8" stroke-linecap="round"/>`}
  <polyline points="${small ? "22,28 50,60 64,48 92,88" : "22,32 46,56 64,46 96,88"}" fill="none" stroke="#fff" stroke-width="${small ? 14 : 8}" stroke-linecap="round" stroke-linejoin="round"/>
  ${small ? `<circle cx="96" cy="90" r="14" fill="#5fd6a2"/>` : `<circle cx="96" cy="90" r="12" fill="#5fd6a2" stroke="#1b1650" stroke-width="4"/>`}
</svg>`;
}

const OUT = [
  [16, ["extension/icons/icon16.png"]],
  [32, ["extension/icons/icon32.png"]],
  [48, ["extension/icons/icon48.png"]],
  [128, ["extension/icons/icon128.png", "assets/icon.png", "assets/docs/assets/icon.png"]],
  // Chrome Web Store: 96 px of art inside a 128 px image, 16 px of clear space around it
  [96, ["assets/store-icon-128.png"], 128],
  [300, ["assets/edge-logo-300.png"]],
  [512, ["dist/asset-drafts/icons/icon-master-512.png"]]
];

(async () => {
  const b = await launch({});
  const p = await b.page();
  await p.S("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [px, files, canvas = px] of OUT) {
    const pad = (canvas - px) / 2;
    await p.S("Emulation.setDeviceMetricsOverride", { width: canvas, height: canvas, deviceScaleFactor: 1, mobile: false });
    const html = `<html><body style="margin:0;padding:${pad}px;background:transparent">${svg(px)}</body></html>`;
    await p.goto("data:text/html;base64," + Buffer.from(html).toString("base64"), 300);
    const tmp = path.join(repo, "dist", `icon-${px}-${canvas}.png`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    await p.shot(tmp, { clip: { x: 0, y: 0, width: canvas, height: canvas, scale: 1 } });
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.copyFileSync(tmp, path.join(repo, f)); }
    fs.rmSync(tmp);
    console.log(px, files.join(", "));
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

module.exports = { svg };
