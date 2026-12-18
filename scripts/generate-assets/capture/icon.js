// The extension's icon, "target tag" (chosen by the owner 2026-12-18): a price tag with a bullseye, on midnight blue.
// No letters and no PlayStation logo, shapes or colours. Drawn as SVG and rendered in Chromium at each size; 24 px and
// below drop the bullseye and draw a bigger tag so it stays readable in the toolbar.
//   node scripts/generate-assets/capture/icon.js <repo root>
const { launch } = require("./cdp.js"); const fs = require("fs"); const path = require("path");
const repo = path.resolve(process.argv[2] || ".");

function svg(px) {
  const small = px <= 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="${px}" height="${px}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#132457"/><stop offset="1" stop-color="#2c3f8f"/></linearGradient>
  <linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6fe3b0"/><stop offset="1" stop-color="#2fb6d6"/></linearGradient></defs>
  <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#g)"/>
  <rect x="5.5" y="5.5" width="117" height="117" rx="26.5" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="3"/>
  <g transform="rotate(-45 64 64)"><path d="M${small ? 26 : 30} 64 L${small ? 44 : 46} ${small ? 38 : 42} H${small ? 104 : 100} a8 8 0 0 1 8 8 V${small ? 82 : 78} a8 8 0 0 1 -8 8 H${small ? 44 : 46} Z" fill="url(#t)"/>
  <circle cx="${small ? 48 : 50}" cy="64" r="${small ? 7 : 6}" fill="#132457"/></g>
  ${small ? "" : `<circle cx="94" cy="94" r="20" fill="#132457"/><circle cx="94" cy="94" r="15" fill="none" stroke="#fff" stroke-width="4"/><circle cx="94" cy="94" r="5.5" fill="#f3c65a"/>`}
</svg>`;
}

const OUT = [
  [16, ["extension/icons/icon16.png"]],
  [32, ["extension/icons/icon32.png"]],
  [48, ["extension/icons/icon48.png"]],
  [128, ["extension/icons/icon128.png", "store-assets/icon.png", "site/assets/icon.png"]],
  // Chrome Web Store: 96 px of art inside a 128 px image, 16 px of clear space around it
  [96, ["store-assets/store-icon-128.png"], 128],
  [300, ["store-assets/edge-logo-300.png"]],
  [512, ["build/asset-drafts/icons/icon-master-512.png"]]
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
    const tmp = path.join(repo, "build", `icon-${px}-${canvas}.png`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    await p.shot(tmp, { clip: { x: 0, y: 0, width: canvas, height: canvas, scale: 1 } });
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.copyFileSync(tmp, path.join(repo, f)); }
    fs.rmSync(tmp);
    console.log(px, files.join(", "));
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

module.exports = { svg };
