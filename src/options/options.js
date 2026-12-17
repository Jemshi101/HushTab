import { getSettings, saveSettings } from '../lib/settings.js';

const $ = id => document.getElementById(id);
const BOOLS = ['skipPinned', 'skipAudible', 'protectUnsavedForms', 'alertsEnabled', 'backgroundMonitoring'];
const NUMS = { memoryAlertMB: [100, 65536], cpuAlertPercent: [5, 100], alertCooldownMinutes: [5, 1440] };
const LISTS = ['whitelist', 'alertMuted'];
const DOMAIN = /^[a-z0-9.-]+$/;

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const parseList = text => [...new Set(text.split(/[\s,]+/)
  .map(s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, ''))
  .filter(s => DOMAIN.test(s)))].sort();

async function load() {
  const s = await getSettings();
  const unit = s.idleMinutes % 1440 === 0 ? 1440 : s.idleMinutes % 60 === 0 ? 60 : 1;
  $('idleUnit').value = unit;
  $('idleValue').value = s.idleMinutes / unit;
  $('checkIntervalMinutes').value = s.checkIntervalMinutes;
  BOOLS.forEach(k => { $(k).checked = s[k]; });
  Object.keys(NUMS).forEach(k => { $(k).value = s[k]; });
  LISTS.forEach(k => { $(k).value = s[k].join('\n'); });
}

let flash;
async function save() {
  const prev = await getSettings();
  const patch = {
    idleMinutes: Math.max(1, Math.round(Number($('idleValue').value) || 1) * Number($('idleUnit').value)),
    checkIntervalMinutes: Number($('checkIntervalMinutes').value),
  };
  BOOLS.forEach(k => { patch[k] = $(k).checked; });
  Object.entries(NUMS).forEach(([k, r]) => { patch[k] = clamp(Number($(k).value) || prev[k], r); });
  LISTS.forEach(k => { patch[k] = parseList($(k).value); });
  await saveSettings(patch);
  if (patch.checkIntervalMinutes !== prev.checkIntervalMinutes) await chrome.runtime.sendMessage({ type: 'settings-changed' });
  $('saved').hidden = false;
  clearTimeout(flash);
  flash = setTimeout(() => { $('saved').hidden = true; }, 1200);
}

document.addEventListener('change', e => {
  save().then(() => { if (LISTS.includes(e.target.id) || e.target.type === 'number') load(); });
});
load();
