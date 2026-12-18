// Promo tiles per language, from that language's captures: node tiles.js <raw dir> <out dir> <repo root> <lang>...
const { launch, sleep } = require("./cdp.js"); const fs = require("fs"); const path = require("path");
const [,, shots, out, repo, ...langs] = process.argv;
const STR = require("./strings.json");
const url = (f) => "file:///" + path.resolve(f).replace(/\\/g, "/");
const RTL = ["he", "ar"];
const LANGTAG = { pt_BR: "pt-BR", zh_CN: "zh-Hans", zh_TW: "zh-Hant" };
const css = `@import url("${url(path.join(repo, "extension/fonts.css"))}");
*{box-sizing:border-box;margin:0}html,body{background:#070b16}
body{font-family:Rubik,"Segoe UI","Yu Gothic UI","Malgun Gothic","Microsoft YaHei UI","Microsoft JhengHei UI",sans-serif;color:#fff;overflow:hidden}
:lang(ja){font-family:Rubik,"Yu Gothic UI","Meiryo",sans-serif}:lang(ko){font-family:Rubik,"Malgun Gothic",sans-serif}
:lang(zh-Hans){font-family:Rubik,"Microsoft YaHei UI","Microsoft YaHei",sans-serif}:lang(zh-Hant){font-family:Rubik,"Microsoft JhengHei UI","Microsoft JhengHei",sans-serif}
.tile{position:relative;overflow:hidden;background:#070b16}
.glow{position:absolute;inset-block-start:-70%;inset-inline-start:52%;width:73%;height:145%;border-radius:50%;background:#1b3f8f;filter:blur(90px);opacity:.85}
.pic{position:absolute;overflow:hidden;border-radius:22px;box-shadow:0 14px 44px rgba(0,0,0,.75)}
.pic img{position:absolute;display:block}
.icon{position:absolute;border-radius:24%;box-shadow:0 10px 30px rgba(44,63,143,.65)}
.txt{position:absolute}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.chip{border:1px solid rgba(90,163,255,.45);background:rgba(23,64,140,.35);color:#8fc4ff;border-radius:999px;font-weight:600;white-space:nowrap}
.dim{color:#aebad0}.faint{color:#7d8aa3}.blue{color:#5aa3ff}`;
// the card's top 520 css px and the popup's top 520, as captured at 2x
const pics = (L) => {
  const c = JSON.parse(fs.readFileSync(path.join(shots, `${L}-card.json`)));
  return { card: { src: url(path.join(shots, `${L}-card.png`)), x: c[0], y: c[1], w: c[2] - c[0], full: 1280 }, pop: (() => { const q = JSON.parse(fs.readFileSync(path.join(shots, `${L}-popup.json`))); return { src: url(path.join(shots, `${L}-popup.png`)), x: q[0], y: 0, w: q[2] - q[0], full: 380 }; })() };
};
const pic = (p, h, at) => { const s = h / 520; return `<div class="pic" style="${at};width:${p.w * s}px;height:${h}px"><img src="${p.src}" style="width:${p.full * s}px;left:${-p.x * s}px;top:${-p.y * s}px"></div>`; };
const page = (L, body) => `<!doctype html><html lang="${LANGTAG[L] || L}" dir="${RTL.includes(L) ? "rtl" : "ltr"}"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
function marqueeHtml(L) {
  const t = STR[L], P = pics(L), rtl = RTL.includes(L), far = rtl ? "left" : "right", near = rtl ? "right" : "left";
  const cw = P.card.w * 480 / 520, pw = P.pop.w * 480 / 520;
  const popAt = 1400 - 694 - cw - 24 - pw; // distance of the popup from the far edge, as in the English tile
  return page(L, `<div class="tile" style="width:1400px;height:560px"><div class="glow"></div>
    ${pic(P.card, 480, `top:40px;${far}:${popAt + pw + 24}px`)}${pic(P.pop, 480, `top:40px;${far}:${popAt}px`)}
    <div class="txt" style="top:0;bottom:0;${near}:84px;width:580px;display:flex;flex-direction:column;justify-content:center">
      <img class="icon" src="${url(path.join(repo, "build/asset-drafts/icons/icon-master-512.png"))}" style="position:static;width:96px;height:96px;margin-bottom:20px">
      <div style="font-size:56px;font-weight:700;line-height:1.05;white-space:nowrap" dir="ltr">PS Store Enhancer</div>
      <div style="font-size:23px;font-weight:700;color:#c8d4e8;margin-top:12px;line-height:1.3">${t.tag}</div>
      <div class="dim" style="font-size:17px;margin-top:8px;line-height:1.55">${t.desc}</div>
      <div class="chips" style="margin-top:20px">${t.chips.map((c) => `<span class="chip" style="font-size:13px;padding:7px 14px">${c}</span>`).join("")}</div>
      <div class="faint" style="margin-top:22px;font-size:14px">${t.foot}</div></div></div>`);
}
function smallHtml(L) {
  const t = STR[L], P = pics(L), rtl = RTL.includes(L), far = rtl ? "left" : "right", near = rtl ? "right" : "left";
  const s = 300 / 520;
  return page(L, `<div class="tile" style="width:440px;height:280px"><div class="glow"></div>
    <div class="pic" style="top:56px;${far}:-12px;width:${330 * s}px;height:214px;border-radius:18px"><img src="${P.pop.src}" style="width:${380 * s}px;left:${-P.pop.x * s}px;top:0"></div>
    <img class="icon" src="${url(path.join(repo, "build/asset-drafts/icons/icon-master-512.png"))}" style="top:26px;${near}:26px;width:64px;height:64px">
    <div class="txt" style="top:100px;${near}:26px;width:230px">
      <div dir="ltr" style="font-size:30px;font-weight:700;line-height:1.1;text-align:${near}">PS Store<br><span class="blue">Enhancer</span></div>
      <div class="dim" style="font-size:14px;margin-top:10px;line-height:1.45">${t.q}<br>${t.t}</div></div>
    <div class="chips" style="position:absolute;bottom:18px;${near}:26px;gap:8px">${[t.chips[5], t.free].map((c) => `<span class="chip" style="font-size:11px;padding:5px 11px">${c}</span>`).join("")}</div></div>`);
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await launch({}); const p = await b.page();
  for (const L of langs) {
    for (const [name, html, w, h] of [["marquee-tile-1400x560", marqueeHtml(L), 1400, 560], ["small-tile-440x280", smallHtml(L), 440, 280]]) {
      const f = path.join(out, `${L}-${name}.html`); fs.writeFileSync(f, html);
      await p.S("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: false });
      await p.goto(url(f), 900); await p.ev("document.fonts.ready.then(()=>1)"); await sleep(300);
      const over = await p.ev(`[...document.querySelectorAll(".txt > *,.chips")].some(e=>{const r=e.getBoundingClientRect();return r.bottom>${h}-14||r.top<14})`);
      await p.shot(path.join(out, `${L}-${name}@2x.png`));
      console.log(L, name, over ? "OVERFLOW" : "ok");
    }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
