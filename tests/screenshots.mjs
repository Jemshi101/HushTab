// Renders the README screenshots with a set of demo sites.
//   BROWSER_BIN=/path/to/chrome node tests/screenshots.mjs
// Sites are fictional (example.com / example.org) and served locally.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/screenshots');
const BIN = process.env.BROWSER_BIN;
if (!BIN) { console.error('Set BROWSER_BIN'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.error('Timed out'); process.exit(2); }, 180000);

const icon = (bg, ch) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${bg}"/><text x="16" y="22" font-family="Arial" font-weight="700" font-size="17" fill="#fff" text-anchor="middle">${ch}</text></svg>`);
const mem = mb => `window.k=[];for(let i=0;i<${Math.round(mb / 16)};i++)window.k.push(new Array(2e6).fill(i+.5));`;
const busy = `const c=new MessageChannel();c.port1.onmessage=()=>{const t=performance.now();while(performance.now()-t<20){}c.port2.postMessage(0)};c.port2.postMessage(0);`;

// host, path, title, colour, letter, JS memory (MB), extra script
const SITES = [
  ['mail.example.com', '/inbox', 'Inbox (12) – Mail', '#d93025', 'M', 310],
  ['docs.example.com', '/q3-plan', 'Q3 planning – Docs', '#1a73e8', 'D', 190],
  ['board.example.org', '/sprint-24', 'Sprint 24 – Board', '#0052cc', 'B', 120],
  ['dash.example.net', '/live', 'Live metrics – Dashboard', '#f29900', 'L', 60, busy],
  ['video.example.com', '/keynote', 'Keynote 2026 – Video', '#cc0000', 'V', 85],
  ['wiki.example.org', '/release-notes', 'Release notes – Wiki', '#5f6368', 'W', 40],
  ['news.example.com', '/', 'Morning briefing – News', '#188038', 'N', 30],
  ['shop.example.com', '/cart', 'Cart (3) – Shop', '#9334e6', 'S', 45],
  ['code.example.org', '/hushtab/pulls', 'Pull requests · hushtab – Code', '#24292f', 'C', 55],
  ['code.example.org', '/hushtab/issues', 'Issues · hushtab – Code', '#24292f', 'C', 35],
  ['maps.example.com', '/trip', 'Trip to Kochi – Maps', '#0f9d58', 'P', 70],
  ['music.example.com', '/focus', 'Focus mix – Music', '#e91e63', '♪', 25],
  ['news.example.com', '/', 'Morning briefing – News', '#188038', 'N', 30],
];
const page = ([host, , title, bg, ch, mb, extra = '']) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<link rel="icon" href="${icon(bg, ch)}"><body style="font:16px system-ui;margin:40px"><h1>${title}</h1><p>${host}</p>
<div style="height:3000px"></div><script>${mem(mb)}${extra}</script>`;
const srv = http.createServer((q, s) => {
  const host = (q.headers.host || '').split(':')[0];
  const site = SITES.find(x => x[0] === host && x[1] === q.url);
  s.setHeader('content-type', 'text/html; charset=utf-8');
  s.end(site ? page(site) : 'not found');
}).listen(0);
const port = srv.address().port;
const url = s => `http://${s[0]}:${port}${s[1]}`;

const browser = await puppeteer.launch({
  executablePath: BIN, headless: true, pipe: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--no-first-run', `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    '--host-resolver-rules=MAP *.example.com 127.0.0.1, MAP *.example.org 127.0.0.1, MAP *.example.net 127.0.0.1',
    ...(process.env.CI ? ['--no-sandbox'] : [])],
});
const swT = await browser.waitForTarget(t => t.type() === 'service_worker');
const extId = new URL(swT.url()).host;
const [blank] = await browser.pages();
for (const s of SITES) await (await browser.newPage()).goto(url(s));
await blank.close();
await sleep(1500);

const ext = async (file, w, h, dark = true) => {
  const p = await browser.newPage();
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
  await p.goto(`chrome-extension://${extId}/${file}`);
  return p;
};
const control = await ext('src/options/options.html', 800, 600);

// Real activity: an alert, some hibernations with different reasons.
await control.evaluate(async () => {
  const { getSettings, saveSettings } = await import('/src/lib/settings.js');
  await saveSettings({ idleMinutes: 720, memoryAlertMB: 300, siteRules: [{ host: 'mail.example.com', action: 'never' }, { host: 'news.example.com', action: 'after', minutes: 30 }] });
  await chrome.runtime.sendMessage({ type: 'tick-now' });
  await new Promise(r => setTimeout(r, 1500));
  await chrome.runtime.sendMessage({ type: 'tick-now' });
  const { hibernateMany } = await import('/src/lib/engine.js');
  const s = await getSettings();
  const tabs = await chrome.tabs.query({});
  const pick = (title, reason) => [tabs.find(t => t.title.startsWith(title)), reason];
  await hibernateMany([pick('Keynote', 'idle'), pick('Release notes', 'idle'), pick('Trip to', 'memory pressure'),
    pick('Cart', 'idle'), pick('Issues', 'manual')].filter(([t]) => t), s);
  await saveSettings({ memoryAlertMB: 1024 });
});

// Task manager
const tm = await ext('src/taskmanager/taskmanager.html', 1180, 900);
await sleep(7000); // a few refreshes so sparklines have history
await tm.screenshot({ path: `${OUT}/taskmanager.png` });
await tm.click('#views button[data-view=sites]'); await sleep(400);
await tm.screenshot({ path: `${OUT}/taskmanager-sites.png` });
await tm.click('#views button[data-view=activity]'); await sleep(400);
await tm.screenshot({ path: `${OUT}/taskmanager-activity.png` });

// Popup, dark and light (make a demo tab the active one so "This tab" applies)
await (await browser.pages()).find(p => p.url().includes('board.example.org')).bringToFront();
for (const dark of [true, false]) {
  const pop = await ext('src/popup/popup.html', 360, 600, dark);
  await sleep(1500);
  const h = await pop.evaluate(() => Math.ceil(document.querySelector('.shell').getBoundingClientRect().height));
  await pop.setViewport({ width: 360, height: h, deviceScaleFactor: 2 }); await sleep(200);
  await pop.screenshot({ path: `${OUT}/popup-${dark ? 'dark' : 'light'}.png` });
}

// Settings
const opt = await ext('src/options/options.html', 1100, 760);
await sleep(600);
await opt.screenshot({ path: `${OUT}/settings.png` });
await opt.evaluate(() => document.getElementById('alerts').scrollIntoView()); await sleep(300);
await opt.screenshot({ path: `${OUT}/settings-alerts.png` });
await opt.evaluate(() => document.getElementById('sites').scrollIntoView()); await sleep(300);
await opt.screenshot({ path: `${OUT}/settings-sites.png` });

console.log('Saved to', OUT);
await browser.close(); srv.close(); process.exit(0);
