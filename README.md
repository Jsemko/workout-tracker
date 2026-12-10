# Workout Tracker PWA

A lightweight, zero-dependency, installable mobile Progressive Web App (PWA) for logging hybrid strength, mobility, and cardio schedules backed by a private Google Sheet via a Google Apps Script JSON API.

## Architecture

- **Frontend (this repo / GitHub Pages):** Static standalone PWA (`index.html`, `manifest.json`, `sw.js`, PNG icons). Contains **no personal data, Sheet IDs, or API tokens**.
- **Backend (private Google Apps Script bound to your Google Sheet):** Exposes a token-gated JSON `doPost` endpoint (`Content-Type: text/plain` CORS-simple requests) supporting `getAppState` and idempotent `syncMutations`.
- **Offline resilience:** Schedules and in-flight set logs persist in `localStorage` and flush automatically when connectivity returns.

## Connecting Your Own Google Sheet

1. Open the deployed PWA URL on your phone or desktop.
2. Enter your Apps Script Web App `/exec` URL and your private `API_TOKEN` (stored locally in `localStorage` only).
3. On Android Chrome, tap **Menu → Install app** for a frameless standalone app with no browser address bar.

## Running Tests

```bash
node --test tests/pwa.test.mjs
```
