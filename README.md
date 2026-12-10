# Workout Tracker PWA

A lightweight, zero-dependency, installable mobile Progressive Web App (PWA) for logging hybrid strength, mobility, and cardio schedules backed by a private Google Sheet via a Google Apps Script JSON API.

## Architecture

- **Frontend (this public repo → GitHub Pages):** Static standalone PWA (`index.html`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png`). Contains **zero personal data, Sheet IDs, or API tokens** (enforced by `tests/pwa.test.mjs`).
- **Backend (private Google Apps Script bound to your Google Sheet):** Exposes a token-gated JSON `doPost` endpoint returning schedule, exercise history, personalized UI config (`config`), and handling idempotent writes to `Log` and `Check-Ins`.
- **Offline resilience:** Schedules and in-flight set mutations persist in `localStorage` and auto-sync when connectivity returns.

## JSON API Contract (`doPost`)

All requests use `POST` with `Content-Type: text/plain;charset=utf-8` (CORS simple request — skips `OPTIONS` preflight on Apps Script) and JSON body:

### 1. Fetch Boot State (`action: "getAppState"`)

```json
{ "token": "<API_TOKEN>", "action": "getAppState", "date": "2026-12-10" }
```

Returns `{ "ok": true, "data": { ... } }` with:
- `sheetName`, `scheduleColumnName`, `todayIso`, `todayDay`
- `config` *(optional, private personalization hydrated only after auth)*:
  - `appTitle`
  - `checkinLabels`: `{ painLabel, painShort, bonusLabel, bonusShort, bonusOptions, notePlaceholder }`
  - `cardioModalities`: `string[]`
  - `quickAdHoc`: `[{ name, category, mode, defaultSets, cue }]`
- `scheduleByDay`: `{ Sunday: [...], ..., Saturday: [...] }` where each item has `{ category, name, estMinutes, target, mode: "weighted"|"check"|"cardio", defaultSets, cue }`
- `allExercises`: catalog for the ad-hoc picker
- `historyByExercise`: `{ [exerciseName]: { date, sets: [{ set, weight, reps, duration, notes }] } }`
- `todayLogs`: already-logged rows for `todayIso`
- `recentSessions`: last 14 active dates
- `todayCheckIn`, `lastCheckIn`

### 2. Idempotent Sync (`action: "syncMutations"`)

```json
{
  "token": "<API_TOKEN>",
  "action": "syncMutations",
  "mutations": [
    { "type": "upsert_log", "entry": { "entryId": "...", "timestamp": "...", "date": "YYYY-MM-DD", "day": "Thursday", "category": "...", "exercise": "...", "set": 1, "weight": 175, "reps": 5, "duration": "", "notes": "" } },
    { "type": "delete_log", "entryId": "..." },
    { "type": "upsert_checkin", "checkin": { "entryId": "checkin_YYYY-MM-DD", "timestamp": "...", "date": "YYYY-MM-DD", "day": "Thursday", "pfPain": 1, "bodyweight": "", "snacks": "Done", "notes": "" } }
  ]
}
```

## Making Future UI Tweaks

1. Edit `index.html` (or `manifest.json` / icons). If you change static assets, bump `CACHE_NAME` in `sw.js`.
2. Run the test suite (must pass the zero-PII guardrail before pushing):
   ```bash
   node --test tests/pwa.test.mjs
   ```
3. Push to `main` — GitHub Pages auto-deploys in ~30 seconds.
4. Keep any personal form cues, custom check-in labels, or gym-specific notes strictly in your private Apps Script `Code.gs` (`PERSONAL_UI_CONFIG` / `EXERCISE_CUES`), never in this public repo.
