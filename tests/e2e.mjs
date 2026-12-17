// End-to-end test: loads the unpacked extension into a Chromium browser and checks
// hibernation, protections, restore, smart hibernation and alerts.
//
//   BROWSER_BIN=/path/to/chrome-or-opera node tests/e2e.mjs
//   SHOTS=/some/dir                       (optional) save UI screenshots
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = process.env.BROWSER_BIN;
const SHOTS = process.env.SHOTS;
if (!BIN) { console.error('Set BROWSER_BIN to a Chromium-based browser executable.'); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fails++; };
const section = t => console.log('\n' + t);
const killer = setTimeout(() => { console.error('Timed out'); process.exit(2); }, 180000);

const PAGES = {
  '/heavy': `<title>Heavy</title><script>window.keep=[];for(let i=0;i<40;i++)window.keep.push(new Array(2e6).fill(i+.5));</script>`,
  // a message loop keeps the main thread busy even in a background tab
  '/busy': `<title>Busy</title><script>const c=new MessageChannel();c.port1.onmessage=()=>{const t=performance.now();while(performance.now()-t<20){}c.port2.postMessage(0)};c.port2.postMessage(0)</script>`,
  '/form': `<title>Form</title><form><input id=note><input name=city></form>`,
  '/long': `<title>Long article</title><div style="height:6000px">long</div>`,
  '/plain': `<title>Plain</title><p>hello</p>`,
};
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(PAGES[q.url.split('?')[0]] || 'x'); }).listen(0);
const base = `http://localhost:${srv.address().port}`;

const CI = !!process.env.CI;
const browser = await puppeteer.launch({
  executablePath: BIN, headless: true, pipe: true, ignoreDefaultArgs: ['--disable-extensions'],
  dumpio: CI, // show the browser's own errors in CI logs
  args: [
    '--no-first-run', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT,
    // GitHub's Ubuntu runners block the user namespaces Chrome's sandbox needs
    ...(CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
  ],
});
const swTarget = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().includes('background.js'));
const extId = new URL(swTarget.url()).host;
const sw = await swTarget.worker();
const errors = [];
const cdp = await swTarget.createCDPSession();
await cdp.send('Runtime.enable');
cdp.on('Runtime.exceptionThrown', e => errors.push('sw: ' + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
sw.on('console', m => { if (['error', 'warn'].includes(m.type())) errors.push('sw: ' + m.text()); });

const ev = (fn, ...a) => sw.evaluate(fn, ...a);
const setSettings = patch => ev(async p => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...p } });
}, patch);
const tabs = () => ev(() => chrome.tabs.query({}).then(ts => ts.map(t => ({ id: t.id, title: t.title, d: t.discarded, url: t.url }))));
const byPath = (list, p) => list.find(t => t.url.endsWith(p));
const activate = p => ev(async u => { const [t] = await chrome.tabs.query({ url: u }); await chrome.tabs.update(t.id, { active: true }); }, base + p);
const wakeAll = async () => { await ev(() => chrome.tabs.query({ discarded: true }).then(ts => Promise.all(ts.map(t => chrome.tabs.reload(t.id))))); await sleep(2500); };
const inTab = (tabId, fn) => ev((id, src) => chrome.scripting.executeScript({ target: { tabId: id }, func: new Function('return (' + src + ')()') }).then(r => r[0].result), tabId, fn.toString());
const extPage = async (file, w, h) => {
  const p = await browser.newPage();
  p.on('pageerror', e => errors.push(file + ': ' + e.message));
  await p.setViewport({ width: w, height: h });
  await p.goto(`chrome-extension://${extId}/${file}`);
  return p;
};
const shot = (p, name, full) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: !!full });

console.log(`${(await browser.version())} · extension ${extId}`);
let alarmOk = false;
for (let i = 0; i < 20 && !alarmOk; i++) { alarmOk = (await ev(() => chrome.alarms.getAll())).some(a => a.name === 'hushtab-tick'); if (!alarmOk) await sleep(150); }
check(alarmOk, 'background check is scheduled');

for (const p of ['/heavy', '/busy', '/form', '/long', '/plain', '/plain']) {
  const pg = await browser.newPage(); await pg.goto(base + p);
  if (p === '/form') { await pg.type('#note', 'draft note'); await pg.type('[name=city]', 'Kochi'); }
  if (p === '/long') await pg.evaluate(() => window.scrollTo(0, 1500));
}
const options = await extPage('src/options/options.html', 1100, 900);
const tickNow = () => options.evaluate(() => chrome.runtime.sendMessage({ type: 'tick-now' }));
await shot(options, 'options');

section('Alerts and automatic hibernation');
await setSettings({ memoryAlertMB: 200, cpuAlertPercent: 50, autoHibernateMB: 500, pressureEnabled: false, pressureAlerts: false });
await activate('/plain');
await tickNow(); await sleep(1200); await tickNow(); await sleep(300);
let t = await tabs();
check(byPath(t, '/heavy').d, 'tab over 500 MB is hibernated automatically');
if (/opera/i.test(BIN)) console.log('  –', 'skipped 💤 title check: Opera restores the original title of hibernated tabs');
else check(byPath(t, '/heavy').title.startsWith('\u{1F4A4}'), 'hibernated tab title is marked with 💤');
const notes = Object.keys(await ev(() => chrome.notifications.getAll()));
check(notes.some(n => n.startsWith('auto:')), 'automatic hibernation is announced');
check(notes.some(n => n.startsWith('alert:')), 'busy background tab raises a CPU alert');
check(await ev(() => chrome.action.getBadgeText({})) === '1', 'badge counts the heavy tab');

section('Unsaved input, saving and restoring state');
await setSettings({ unsavedForms: 'skip', autoHibernateMB: 0, alertsEnabled: false });
const tm = await extPage('src/taskmanager/taskmanager.html', 1180, 640);
await sleep(3500);
await tm.click('#hibAll'); await sleep(2500);
t = await tabs();
check(!byPath(t, '/form').d, '"Keep loaded" leaves the tab with unsaved input alone');
check(byPath(t, '/long').d, 'other background tabs are hibernated');
await setSettings({ unsavedForms: 'save' });
await tm.click('#hibAll'); await sleep(2500);
t = await tabs();
check(byPath(t, '/form').d, '"Save draft & hibernate" hibernates it');
const saved = Object.values(await ev(() => chrome.storage.session.get('restore').then(r => r.restore || {})));
check(saved.some(e => e.scroll?.[1] === 1500), 'scroll position saved');
check(saved.some(e => e.fields?.some(f => f.v === 'draft note')), 'form draft saved');
const reg = await ev(() => chrome.scripting.getRegisteredContentScripts());
check(reg.length === 1 && reg[0].matches.length === 2, 'restore script registered for exactly those pages');
const formId = byPath(t, '/form').id, longId = byPath(t, '/long').id;
await ev(ids => Promise.all(ids.map(id => chrome.tabs.reload(id))), [formId, longId]);
await sleep(3500);
t = await tabs();
const fv = await inTab(byPath(t, '/form').id, () => [document.getElementById('note').value, document.getElementsByName('city')[0].value, document.title]);
const ly = await inTab(byPath(t, '/long').id, () => scrollY);
check(fv[0] === 'draft note' && fv[1] === 'Kochi', 'form drafts restored after waking');
check(Math.abs(ly - 1500) < 5, 'scroll position restored after waking');
check(!fv[2].startsWith('\u{1F4A4}'), 'title is normal again after waking');
check((await ev(() => chrome.scripting.getRegisteredContentScripts())).length === 0, 'restore script removed once used');

section('Smart hibernation');
await wakeAll();
await setSettings({ pressureEnabled: true, pressurePercent: 1, pressureMinIdleMinutes: 0, pressureBatch: 2, pressureAlerts: true, unsavedForms: 'skip' });
await activate('/plain');
await ev(() => chrome.notifications.getAll().then(n => Promise.all(Object.keys(n).map(id => chrome.notifications.clear(id)))));
await tickNow(); await sleep(300);
const pressure = (await ev(() => chrome.storage.local.get('log').then(r => r.log))).filter(e => e.reason === 'memory pressure');
check(pressure.length === 2, 'low memory hibernates the 2 least recently used tabs');
check(Object.keys(await ev(() => chrome.notifications.getAll())).includes('pressure'), 'low-memory notification shown');
await wakeAll();
await setSettings({ pressureEnabled: false, pressureAlerts: false, maxLoadedTabs: 3 });
await tickNow(); await sleep(300);
t = await tabs();
const loaded = t.filter(x => !x.d && x.url.startsWith('http'));
check(loaded.length <= 4, `tab limit 3 keeps ${loaded.length} web tabs loaded (3 + the protected form tab)`);
await setSettings({ maxLoadedTabs: 0 });

if (SHOTS) {
  await tm.bringToFront(); await sleep(3500); await shot(tm, 'taskmanager-tabs');
  await tm.click('#views button[data-view=sites]'); await sleep(300); await shot(tm, 'taskmanager-sites');
  await tm.click('#views button[data-view=activity]'); await sleep(300); await shot(tm, 'taskmanager-activity');
  const pop = await extPage('src/popup/popup.html', 356, 640); await sleep(1200); await shot(pop, 'popup', true);
}

section('Errors');
check(errors.length === 0, errors.length ? errors.join('\n    ') : 'no errors from the service worker or extension pages');

console.log(fails ? `\n${fails} check(s) failed` : '\nAll checks passed');
clearTimeout(killer);
await browser.close(); srv.close();
process.exit(fails ? 1 : 0);
