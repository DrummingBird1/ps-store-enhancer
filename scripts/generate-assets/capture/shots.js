// The store pictures for one language: real store pages, the built extension, sample data. node shots.js <ext> <out> <lang> [game title]
const { launch, sleep } = require("./cdp.js"); const path = require("path");
const [,, ext, out, L = "en"] = process.argv; const BUILTIN = ["admccjkmockfdflocgggjfgdacdodkdf", "glbjnfimcajjenihimblfaponejbkoph"];
const MAP = {
  en: ["en-gb", "GBP", "en-GB", 1], he: ["en-il", "ILS", "he", 4.6], ar: ["ar-ae", "AED", "ar", 4.6], de: ["de-de", "EUR", "de", 1.15],
  es: ["es-es", "EUR", "es", 1.15], fr: ["fr-fr", "EUR", "fr", 1.15], it: ["it-it", "EUR", "it", 1.15], nl: ["nl-nl", "EUR", "nl", 1.15],
  pl: ["pl-pl", "PLN", "pl", 5], pt_BR: ["pt-br", "BRL", "pt-BR", 7], tr: ["tr-tr", "TRY", "tr", 45], ja: ["ja-jp", "JPY", "ja", 200],
  ko: ["ko-kr", "KRW", "ko", 1900], zh_CN: ["zh-hans-hk", "HKD", "zh-CN", 10], zh_TW: ["zh-hant-tw", "TWD", "zh-TW", 40], ru: ["ru-ua", "UAH", "ru", 50] };
const [loc, cur, lang, mult] = MAP[L]; const C = { loc, cur, lang };
const WORDS = { en: ["Indie", "Co-op", "Wait for a bigger sale"], he: ["אינדי", "קו־אופ", "לחכות למבצע הקיץ"], ar: ["مستقلة", "تعاوني", "انتظر تخفيضًا أكبر"],
  de: ["Indie", "Koop", "Auf einen größeren Sale warten"], es: ["Indie", "Cooperativo", "Esperar una oferta mejor"], fr: ["Indé", "Coop", "Attendre une meilleure promo"],
  it: ["Indie", "Cooperativo", "Aspettare uno sconto migliore"], nl: ["Indie", "Co-op", "Wachten op een grotere uitverkoop"], pl: ["Indie", "Kooperacja", "Poczekać na większą promocję"],
  pt_BR: ["Indie", "Cooperativo", "Esperar uma promoção maior"], tr: ["Bağımsız", "Ortak", "Daha büyük indirimi bekle"], ja: ["インディー", "協力プレイ", "もっと大きなセールを待つ"],
  ko: ["인디", "협동", "더 큰 할인을 기다리기"], zh_CN: ["独立游戏", "合作", "等更大的折扣"], zh_TW: ["獨立遊戲", "合作", "等更大的折扣"], ru: ["Инди", "Кооператив", "Дождаться скидки побольше"] }[L];
const SCALE = 1.5, VP = { width: 1280, height: 800 };
(async () => {
  const b = await launch({ ext, lang: C.lang, args: ["--force-color-profile=srgb"] }); let t;
  for (let i = 0; i < 60 && !t; i++) { t = (await b.targets()).find((x) => /^chrome-extension:.*background\.js/.test(x.url) && !BUILTIN.includes(new URL(x.url).host)); await sleep(200); }
  const id = new URL(t.url).host; const U = (f) => `chrome-extension://${id}/${f}`;
  const o = await b.page(); await o.goto(U("options.html"));
  await o.ev(`chrome.storage.local.remove("pse_tour_pending")`);
  await o.call((cur, lang) => chrome.storage.sync.set({ theme: "dark", displayCurrency: cur, regionAutoSet: true, userLanguage: lang }), C.cur, L);
  await o.ev(`chrome.storage.local.set({pse_daily_asked:true})`);
  const p = await b.page(); await p.S("Emulation.setDeviceMetricsOverride", { ...VP, deviceScaleFactor: SCALE, mobile: false });
  const shot = async (pg, name) => { await pg.shot(path.join(out, `${L}-${name}.png`)); console.log("shot", name); };
  const tidy = `(()=>{document.querySelectorAll('#onetrust-consent-sdk,[class*="cookie" i]').forEach(e=>e.remove());document.documentElement.style.scrollbarWidth="none";})()`;
  const open = async (url, sel) => { await p.goto(url, 3000); await p.callUntil(30000, (s) => !!document.querySelector(s), sel); await sleep(3500); await p.ev(tidy); };

  if (!process.env.ONLY_POPUP) {
  // the game: first full-game result for the name
  const NAME = process.argv[5] || "Stray";
  await p.goto(`https://store.playstation.com/${C.loc}/search/${encodeURIComponent(NAME)}`, 5000);
  const href = await p.callUntil(40000, (n) => [...document.querySelectorAll('a[href*="/product/"],a[href*="/concept/"]')].find((a) => a.innerText.trim().split("\n").some((x) => { const t = x.trim().toLowerCase(); return t === n || t.startsWith(n + " ("); }))?.href, NAME.toLowerCase());
  console.log("page", href);
  await open(href, ".pse-verdict");
  const rec = await o.ev(`(async()=>{const q=indexedDB.open("pse");await new Promise(r=>q.onsuccess=r);const a=q.result.transaction("series").objectStore("series").getAll();await new Promise(r=>a.onsuccess=r);return a.result})()`);
  console.log(JSON.stringify(rec).slice(0, 900));
  // sample history: full price, two sales, over about 200 days, for every edition recorded
  await o.call(async (rec) => {const q=indexedDB.open("pse");await new Promise(r=>q.onsuccess=r);const db=q.result;const tx=db.transaction("series","readwrite");const s=tx.objectStore("series");
    for(const r of rec){ if(!/\|/.test(r.series)||/^pc/i.test(r.series))continue; const b=r.rows[r.rows.length-1];const full=b.orig||b.price;const c=(x)=>Math.round(full*x*100)/100;
      const old=[];for(let k=200;k>0;k-=3){const sale=(k>150&&k<163)?c(.6):(k>64&&k<78)?c(.5):null;old.push({...b,day:b.day-k,price:sale||full,orig:sale?full:null,plus:null,ends:null});}
      s.put({...r,rows:[...old,b]});}
    await new Promise(r=>tx.oncomplete=r);}, rec);
  await open(href, ".pse-verdict");
  const at = (sel, top) => p.call((s, t) => { const e = document.querySelector(s); window.scrollTo(0, e.getBoundingClientRect().top + scrollY - t); return e.innerText; }, sel, top);
  await p.ev(`document.querySelector(".pse-verdict details").open=true`);
  console.log(await at(".pse-verdict", 330)); await sleep(1500); await shot(p, "1-verdict");

  { // the card alone, for the promo tiles
    await p.ev(`document.querySelector(".pse-verdict details").open=false`);
    await p.S("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1200, deviceScaleFactor: 2, mobile: false }); await sleep(800);
    await at(".pse-price-insight", 250); await sleep(800);
    const r = await p.ev(`(()=>{const r=document.querySelector(".pse-price-insight").getBoundingClientRect();return JSON.stringify([r.left,r.top,r.right,r.bottom])})()`);
    require("fs").writeFileSync(path.join(out, L + "-card.json"), r); await shot(p, "card");
    await p.S("Emulation.setDeviceMetricsOverride", { ...VP, deviceScaleFactor: SCALE, mobile: false }); await sleep(500);
  }
  // target: on the wishlist, the editor open
  await p.ev(`document.querySelector(".pse-verdict details").open=false`);
  console.log("buttons", await p.ev(`[...document.querySelectorAll("button[class*=pse]")].map(b=>b.className+": "+b.innerText.trim()).join(" | ")`));
  await p.ev(`document.querySelector(".pse-wishlist-btn").click()`); await p.until(`!!document.querySelector(".pse-target-open,.pse-target-form")`,8000).catch((e)=>console.log(e.message)); await sleep(700);
  await p.ev(`(()=>{const b=document.querySelector(".pse-target-open");b&&b.click()})()`); await sleep(1200);
  console.log("editor", await p.ev(`!!document.querySelector(".pse-target-form")`));
  await p.call((v) => { const i = document.querySelector('.pse-target-form input[type=number],.pse-target-form input[inputmode]'); if (i) { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); } }, String(Math.round(15 * mult)));
  await at(".pse-target-form", 330).catch(() => {}); await sleep(900); await shot(p, "2-target");

  // PC comparison
  if (await p.ev(`!!document.querySelector(".pse-xplatform")`)) { await at(".pse-xplatform", 190); await sleep(900); await shot(p, "5-pc"); }
  else console.log("cards", await p.ev(`[...document.querySelectorAll("[class*=pse-card],[id^=pse]")].map(e=>e.id+"."+e.className).join(" | ")`));

  // badges on a search page
  const Q = "elden ring";
  // the names as this store writes them (some regions add the languages in brackets)
  await p.goto(`https://store.playstation.com/${C.loc}/search/${encodeURIComponent(Q)}`, 5000);
  const tile = (re) => p.callUntil(40000, (src, flags) => { const r = new RegExp(src, flags); for (const a of document.querySelectorAll('a[href*="/product/"],a[href*="/concept/"]')) for (const x of a.innerText.split("\n")) if (r.test(x.trim())) return { name: x.trim(), href: a.href }; }, re.source, re.flags);
  const base = await tile(/^(ELDEN RING|艾尔登法环|艾爾登法環) PS4/i);
  const night = await tile(/^(ELDEN RING|艾尔登法环|艾爾登法環) (NIGHTREIGN|밤의 통치자|黑夜君)/i).catch(() => ({ name: "ELDEN RING NIGHTREIGN", href: "" }));
  await o.call((name) => chrome.runtime.sendMessage({ type: "ADD_MANUAL_OWNED", gameName: name }), base.name);
  await o.call((name, url) => chrome.runtime.sendMessage({ type: "ADD_WISHLIST", gameName: name, storeUrl: url }), night.name, night.href);
  console.log("tiles", base.name, "|", night.name);
  await open(`https://store.playstation.com/${C.loc}/search/${encodeURIComponent(Q)}`, ".pse-tile-badge");
  console.log("badges", await p.ev(`[...document.querySelectorAll(".pse-tile-badge")].map(b=>b.textContent).join(", ")`));
  await p.ev(`window.scrollTo(0,0)`); await sleep(600); await shot(p, "4-badges");

  }
  // the list page with sample data
  await o.call(async (cur, loc, m, WORDS) => {const now=Date.now();const day=Math.floor(now/864e5);const r=loc.split("-").pop().toUpperCase();const v=(x)=>m>=1000?Math.round(x*m/100)*100:m>=100?Math.round(x*m/10)*10:Math.round(x*m)-(m>1?0:.01);const ps=(a,o)=>({amount:v(a),currency:cur,orig:o?v(o):null,seenAt:now-36e5});const T=(kind,value)=>[{platform:"ps",kind,value,currency:cur}];
    const G=WORDS.slice(0, 2);
    const A=[["Stray",ps(13,25),T("price",v(15)),"must",[G[0]]],["Hades II",ps(25),T("percent",30),"maybe",[G[0]]],["Hollow Knight: Silksong",ps(17),T("sale"),null,[G[0]]],["ELDEN RING NIGHTREIGN",ps(30,35),T("low"),"must",[G[1]]],["Marvel's Spider-Man 2",ps(40,70),T("price",v(35)),null,[]],["Celeste",ps(17),[],"maybe",[G[0]]],["Ghost of Yotei",ps(70),T("percent",20),"must",[],{day:day+24,preOrder:true}]];
    await chrome.storage.local.set({wishlist:A.map(([name,psPrice,targets,priority,groups,release],i)=>({name,psPrice,targets,priority:priority||undefined,groups,release:release||undefined,addedAt:now-i*864e5,note:i===1?WORDS[2]:"",armed:{},storeUrl:"https://store.playstation.com/"+loc+"/concept/"+(10000000+i),productId:null,region:r})),manual_owned:["Astro Bot","Journey","ELDEN RING","Returnal"],
      budget:{amount:v(60),currency:cur},
      purchases:[{id:"a1",name:"Astro Bot",region:r,productId:null,conceptId:null,price:v(35),full:v(60),currency:cur,day:day-3},{id:"a2",name:"Returnal",region:r,productId:null,conceptId:null,price:v(20),full:v(70),currency:cur,day:day-40}]});}, C.cur, C.loc, mult, WORDS);
  await o.S("Emulation.setDeviceMetricsOverride", { ...VP, deviceScaleFactor: SCALE, mobile: false });
  await o.goto(U("dashboard.html"), 2500); await o.ev(tidy); await shot(o, "3-list");
  // popup for the promo tile
  const q = await b.page(); await q.S("Emulation.setDeviceMetricsOverride", { width: 380, height: 600, deviceScaleFactor: 2, mobile: false }); await q.goto(U("popup.html"), 1500); console.log("popup ready", await q.until(`document.body.innerText.includes("Cyberpunk 2077")`, 15000).catch((e)=>e.message), await q.ev("location.href+document.styleSheets.length")); await q.ev(`document.head.appendChild(Object.assign(document.createElement("style"),{textContent:"*{scrollbar-width:none!important}"}))`); await sleep(300); require("fs").writeFileSync(path.join(out, L + "-popup.json"), await q.ev(`(()=>{const r=document.body.getBoundingClientRect();return JSON.stringify([r.left,r.top,r.right,r.bottom])})()`)); await shot(q, "popup");
  console.log("logs", p.logs.slice(0, 4), o.logs.slice(0, 4)); await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
