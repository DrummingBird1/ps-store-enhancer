// Minimal CDP driver over Node's built-in WebSocket. launch({ext, headless, exe}) -> browser
const { spawn } = require("child_process"); const fs = require("fs"); const path = require("path"); const os=require("os");
const EXE = path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1259");
const findExe = () => { for (const d of fs.readdirSync(EXE)) { const p = path.join(EXE, d, "chrome.exe"); if (fs.existsSync(p)) return p; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function launch(o = {}) {
  const profile = o.profile || fs.mkdtempSync(path.join(os.tmpdir(), "pse-capture-"));
  const args = [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", ...(o.headless === false ? [] : ["--headless=new"]), ...(o.lang ? [`--lang=${o.lang}`] : []),
    ...(o.ext ? [`--disable-extensions-except=${o.ext}`, `--load-extension=${o.ext}`, "--disable-features=DisableLoadExtensionCommandLineSwitch"] : []), ...(o.args || []), "about:blank"];
  try { fs.unlinkSync(path.join(profile, "DevToolsActivePort")); } catch {}
  const proc = spawn(o.exe || findExe(), args, { stdio: "ignore" });
  let info; for (let i = 0; i < 100; i++) { try { info = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"); if (info.length > 1) break; } catch {} await sleep(100); }
  const ws = new WebSocket(`ws://127.0.0.1:${info[0].trim()}${info[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(); const subs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.j(new Error(JSON.stringify(d.error))) : p.r(d.result); } else subs.forEach((f) => f(d)); };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pend.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const attach = async (targetId) => {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }); const S = (m, p) => send(m, p, sessionId);
    const logs = []; subs.push((d) => { if (d.sessionId !== sessionId) return; if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") logs.push("ERR " + d.params.args.map((a) => a.value || a.description).join(" ")); });
    await S("Runtime.enable");
    const ev = async (expression) => { const r = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    // A function and its arguments: data goes in as values, never pasted into code
    const call = async (fn, ...args) => {
      const g = await S("Runtime.evaluate", { expression: "globalThis" });
      const r = await S("Runtime.callFunctionOn", { objectId: g.result.objectId, functionDeclaration: String(fn), arguments: args.map((value) => ({ value })), awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const callUntil = async (ms, fn, ...args) => { const e = Date.now() + ms; while (Date.now() < e) { try { const v = await call(fn, ...args); if (v) return v; } catch {} await sleep(150); } throw new Error("timeout: " + String(fn).slice(0, 80)); };
    return { targetId, sessionId, S, ev, call, callUntil, logs, on: (f) => subs.push((d) => d.sessionId === sessionId && f(d)),
      goto: async (url, wait = 1500) => { await S("Page.enable"); await S("Page.navigate", { url }); await sleep(wait); },
      until: async (expr, ms = 15000) => { const e = Date.now() + ms; while (Date.now() < e) { try { const v = await ev(expr); if (v) return v; } catch {} await sleep(150); } throw new Error("timeout: " + expr); },
      shot: async (file, extra = {}) => { const r = await S("Page.captureScreenshot", { format: "png", ...extra }); fs.writeFileSync(file, Buffer.from(r.data, "base64")); } };
  };
  const b = { proc, profile, send, attach, sleep,
    page: async (url = "about:blank") => attach((await send("Target.createTarget", { url })).targetId),
    targets: async () => (await send("Target.getTargets", { filter: [{}] })).targetInfos,
    close: async () => { try { await send("Browser.close"); } catch {} await new Promise((r) => { proc.on("exit", r); setTimeout(r, 4000); }); } };
  return b;
}
module.exports = { launch, sleep };
