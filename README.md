# HushTab

HushTab is a tab hibernator and task manager for Opera, Chrome, Edge, Brave, Vivaldi and other Chromium browsers (version 121 or later).

<p align="center">
  <img src="docs/screenshots/popup-dark.png" width="300" alt="HushTab popup: hibernated tab ring, system memory and CPU, heaviest tabs and quick actions">
  &nbsp;
  <img src="docs/screenshots/popup-light.png" width="300" alt="The same popup in the light theme">
</p>

## Screenshots

**Task manager.** Every tab with its JS memory, estimated CPU, idle time and state. You can hibernate, wake or close tabs one at a time or in bulk, and duplicates are flagged.

![Task manager, Tabs view](docs/screenshots/taskmanager.png)

<table>
  <tr>
    <td width="50%"><b>Sites:</b> totals per site, with never-hibernate and mute-alerts rules.<br><img src="docs/screenshots/taskmanager-sites.png" alt="Task manager, Sites view"></td>
    <td width="50%"><b>Activity:</b> every hibernation and alert, with the reason.<br><img src="docs/screenshots/taskmanager-activity.png" alt="Task manager, Activity view"></td>
  </tr>
</table>

**Settings.** Idle time, smart hibernation, restore, alerts and per-site rules.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/settings.png" alt="Settings: hibernation"></td>
    <td width="33%"><img src="docs/screenshots/settings-alerts.png" alt="Settings: alerts"></td>
    <td width="33%"><img src="docs/screenshots/settings-sites.png" alt="Settings: site rules"></td>
  </tr>
</table>

<sub>The sites in these screenshots are fictional demo pages. Run `npm run screenshots` to regenerate them.</sub>

## Features

- **Hibernates idle tabs** with `chrome.tabs.discard`. The page's process is freed, but the tab stays in the tab strip and reloads when you click it. The default idle limit is 24 hours, and you can set per-site rules ("never" or "after N minutes").
- **Smart hibernation:**
  - When system memory goes above a threshold (default 85%), the least recently used tabs are hibernated, a few per check.
  - Optionally, a limit on loaded tabs per window.
- **Restores state:** the scroll position and form drafts are saved before hibernating and put back when the tab reloads. Passwords and card fields are never saved. Hibernated tabs get a 💤 in their title.
- **Protected tabs:** the active tab, pinned tabs, tabs playing audio, local dev sites (optional), "never" sites, and tabs with unsaved input (or save the draft and hibernate anyway).
- **Alerts:**
  - A notification for heavy tabs (memory or CPU), with *Hibernate* and *Snooze 1 hour* buttons.
  - A notification when system memory is low.
  - Optional automatic hibernation of background tabs above a memory size, or with runaway CPU.
  - A toolbar badge that shows the number of heavy or hibernated tabs.
- **Task manager:** three views:
  - **Tabs:** sparklines for memory and CPU, duplicate detection, multi-select hibernate/close.
  - **Sites:** totals per site, with never-hibernate and mute-alerts toggles.
  - **Activity:** a log of every hibernation and alert.
- **Dashboard and settings:** a toolbar popup with system meters and quick actions, and a settings page with backup, import and reset.

## Install (unpacked)
- **Chrome / Edge / Brave:** open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked* and select this folder.
- **Opera:** open `opera://extensions`, turn on *Developer mode*, click *Load unpacked* and select this folder.

No build step is needed: the extension is plain ES modules with no dependencies.

## How it stays light
- No permanent content scripts and no tab-event listeners. The service worker wakes only on an alarm (every 5 min by default), on a notification click, or on a settings change.
- The restore script is registered only for the URLs of tabs that have saved state, and is removed once that state is used.
- Pages are measured only by a short on-demand `scripting.executeScript` call: on each background check (can be turned off in Settings), and every 3 s while the task manager is visible. At most 6 tabs are measured at a time.
- The popup and task manager read browser APIs directly, without waking the service worker.

## Limitations
- **Memory** is the page's JavaScript heap (`performance.memory`). Chromium reports it in coarse steps and may refresh it slowly. The real process memory, which includes DOM, images and GPU, is higher.
- **CPU** is estimated from inside the page:
  - **Visible tabs:** the share of visible time spent in long tasks (over 50 ms).
  - **Background tabs:** browsers don't report long tasks there, so HushTab takes a quick responsiveness sample (at most 120 ms), shown with "≈". This catches pages stuck in busy message or network loops. Work done in web workers can't be seen.
  - Exact per-tab CPU and RAM would need the `chrome.processes` API, which Opera and stable Chrome don't offer.
- **Opera:** Opera puts the original title back on hibernated tabs, so the 💤 marker only works in Chrome, Edge and Brave. Opera also gives a tab a new internal ID when it's hibernated; HushTab handles this.
- **Disk** shows each site's storage usage (`navigator.storage.estimate`), not disk I/O.
- Internal pages (`chrome://`, `opera://`, store pages) can't be measured. They can still be hibernated.
- A hibernated tab reloads when opened, so scroll position and page state can be lost.

## Layout
```
manifest.json
src/background.js          alarm tick, auto-hibernation, alerts, notification actions
src/lib/settings.js        defaults + storage
src/lib/engine.js          sampling, eligibility, hibernate, system stats
src/lib/probe.js           function injected into pages to measure them
src/lib/capture.js         saves scroll/form state and marks titles just before hibernating
src/lib/log.js             activity log and totals
src/content/restore.js     applies saved state when a hibernated tab reloads
src/popup/                 toolbar dashboard
src/taskmanager/           task manager window
src/options/               settings page
```

## Testing
`tests/e2e.mjs` loads the extension into a real browser. It checks hibernation, protections, state restore, smart hibernation and alerts.
```
npm install
BROWSER_BIN="/Applications/Opera.app/Contents/MacOS/Opera" npm test
BROWSER_BIN="/path/to/Google Chrome for Testing" npm test
```
Branded Google Chrome 137 and later ignores `--load-extension`; use Chrome for Testing, Chromium or Opera instead. CI runs the same test on Chrome for Testing for every push and pull request.

## Packaging
`./scripts/package.sh` builds `dist/HushTab-<version>.zip`. Upload that zip to the Opera add-ons store, the Chrome Web Store or Edge Add-ons.

To release, bump `version` in `manifest.json`, then push a matching tag (`v0.2.1`). The Release workflow builds the zip and attaches it to the GitHub release.
