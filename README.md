# HushTab

HushTab is a tab hibernator and task manager for Opera, Chrome, Edge, Brave, Vivaldi and other Chromium browsers (version 121 or later).

- **Hibernates idle tabs** with `chrome.tabs.discard`. The page's process is freed, but the tab stays in the tab strip and reloads when you click it. The default idle limit is 24 hours.
- **Protects some tabs from hibernation:** the active tab, pinned tabs, tabs playing audio, whitelisted sites, and tabs with unsaved form input.
- **Heavy-tab alerts:** a notification appears when a tab goes over a memory or CPU threshold (default 1 GB / 60 %). It has buttons to *Hibernate* the tab or *Stop alerts for this site*.
- **Toolbar dashboard:** tab counts, hibernated count, estimated freed memory, system RAM and CPU, the heaviest tabs, and one-click actions.
- **Task manager window:** a sortable, filterable list of tabs showing JS memory, estimated CPU, site storage and idle time, with Hibernate, Wake and Close buttons on each row.

## Install (unpacked)
- **Chrome / Edge / Brave:** open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked* and select this folder.
- **Opera:** open `opera://extensions`, turn on *Developer mode*, click *Load unpacked* and select this folder.

No build step is needed: the extension is plain ES modules with no dependencies.

## How it stays light
- No content scripts and no tab-event listeners. The service worker wakes only on an alarm (every 5 min by default), on a notification click, or on a settings change.
- Pages are measured only by a short on-demand `scripting.executeScript` call: on each background check (can be turned off in Settings), and every 3 s while the task manager is visible. At most 6 tabs are measured at a time.
- The popup and task manager read browser APIs directly, without waking the service worker.

## Limitations
- **Memory** is the page's JavaScript heap (`performance.memory`). Chromium reports it in coarse steps and may refresh it slowly. The real process memory, which includes DOM, images and GPU, is higher.
- **CPU** is estimated from main-thread long tasks (over 50 ms). Exact per-tab CPU and RAM need the `chrome.processes` API, which only Chrome Dev/Canary provides.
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
src/popup/                 toolbar dashboard
src/taskmanager/           task manager window
src/options/               settings page
```

## Packaging
`./scripts/package.sh` builds `dist/HushTab-<version>.zip`. Upload that zip to the Opera add-ons store, the Chrome Web Store or Edge Add-ons.
