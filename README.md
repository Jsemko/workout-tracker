# Workout Tracker PWA (v3.0)

A lightweight, zero-dependency, installable mobile Progressive Web App (PWA) for logging hybrid strength, mobility, and cardio schedules backed by a private Google Sheet via a zero-PII Google Apps Script JSON API.

## Architecture

- **Frontend (this public repo → GitHub Pages):** Modular native ES modules with zero build step (`index.html`, `styles.css`, `sw.js`, `manifest.json`, `src/{app,api,domain,sync,timer,charts,render}.js`). Contains **zero personal data, Sheet IDs, or API tokens** (enforced across all files by `tests/pwa.test.mjs`).
- **Backend (`backend/Code.gs` → bound to your private Google Sheet):** Zero-PII token-gated JSON `doPost` API (`apiVersion: 3`). All personal UI config (`gyms`, check-in labels, cardio modalities, band options, RIR options, quick ad-hoc chips) lives in your private Sheet's `Config` tab, and all exercise rules (`Mode`, `Sets`, `Tags`, `Form Cue`, `Load Basis`, `Unilateral`) live in `Sheet1`.
- **Single-source normalized client store:** `getAppState` returns compact columnar tuples for `Log`, `Cardio`, and `Check-Ins`. The PWA overlays in-flight offline mutations onto one canonical store so Feed, History, Trends, and Weekly Analytics stay consistent immediately and 7-day switching is instant (0ms / offline).
- **Race-free offline sync (`src/sync.js`):** Every queued mutation receives a monotonic `_seq` acknowledged individually (preventing positional-slice data loss during in-flight edits), with debounced field editing and `visibilitychange` / `pagehide` / `online` flushing.

## Google Sheet Schema (Private Workbook)

- **`Sheet1` (Schedule & Exercise Catalog):** `Category | Exercise Name | Number of times a week Target | Day Of Week | Estimated time | Mode | Sets | Tags | Form Cue | Load Basis | Unilateral`
- **`Log` (Strength, Core, Mobility):** `Entry ID | Timestamp | Date | Day | Category | Exercise | Set | Weight (lb) | Reps | Duration (s) | Notes | Gym | RIR / Feel`
- **`Cardio` (Aerobic Sessions):** `Entry ID | Timestamp | Date | Day | Session Type | Modality | Duration (min) | Avg HR | Output / Load | Distance (mi) | HR Drift % | Gym | Notes`
- **`Check-Ins` (Daily Recovery):** `Entry ID | Timestamp | Date | Day | Pain (0-10) | Bodyweight (lb) | Bonus Target | Notes | Readiness / Back Feel`
- **`Config` (Private Personalization):** `Section | Key | Value | Extra 1 | Extra 2 | Extra 3`

## JSON API Contract (`doPost`)

All requests use `POST` with `Content-Type: text/plain;charset=utf-8` (CORS simple request — skips `OPTIONS` preflight on Apps Script):

1. **`action: "getAppState"`:** `{ "token": "<API_TOKEN>", "action": "getAppState", "date": "YYYY-MM-DD" }`
   Returns `apiVersion: 3`, `config`, `categoryOrder`, `allExercises` (with `days` / `dayModes`), compact tuple arrays `logs`, `priorLastLogs`, `cardio`, `checkIns`, plus `logsTruncated` / `windowStartIso`.
2. **`action: "getDateSlice"`:** `{ "token": "<API_TOKEN>", "action": "getDateSlice", "date": "YYYY-MM-DD" }`
   Targeted historical fetch when backfilling dates older than `windowStartIso`.
3. **`action: "syncMutations"`:** Batched idempotent writes (`upsert_log`, `delete_log`, `upsert_cardio`, `delete_cardio`, `upsert_checkin`) with single-RPC bulk appends and bottom-up deletions.

## Development & Deployment

1. Edit files under `src/`, `styles.css`, `index.html`, or `backend/Code.gs`. Bump `CACHE_NAME` in `sw.js` when modifying cached assets.
2. Run the full unit, contract, and zero-PII test suite:
   ```bash
   node --test tests/*.test.mjs
   ```
3. Push to `main` — GitHub Pages auto-deploys in ~30 seconds.
4. When `backend/Code.gs` changes, paste it into **Extensions → Apps Script** in your private Google Sheet and deploy a new Web App version (**Deploy → Manage deployments → Edit → New version → Deploy**).
