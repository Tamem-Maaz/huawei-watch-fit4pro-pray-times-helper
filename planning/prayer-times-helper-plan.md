# Prayer Times Helper — Phased Implementation Plan

## Context

The repo is currently the stock HarmonyOS liteWearable (smartwatch) template — a single "hello world" page with no real functionality. The goal is to turn it into a daily prayer tracker: it computes the 5 obligatory (fard) prayer times on-device from location/date, shows a checklist for today (fard + attached sunnah rakaat as separate toggles), fires two local reminders per fard prayer (configurable lead time), shows a full per-item report screen once Isha has passed, and resets the checklist every new day. No history/streaks, no network calls, no manual time entry.

Phases below are scoped to be independently spec-able/buildable (each has its own goal, deliverables, and acceptance criteria) for use with speckit. Later phases depend on earlier ones as noted.

---

## Phase 0 — Data model foundation
**Depends on:** nothing (greenfield)

**Goal:** Define the static fard/sunnah schedule and supporting i18n strings that every later phase reads from.

**Deliverables:**
- `entry/src/main/js/MainAbility/common/prayerSchedule.js` — static table mapping prayer key → ordered list of `{ id, labelKey, type: 'fard'|'sunnah', rakaat }`:

  | Prayer  | Items |
  |---|---|
  | Fajr    | 2 rakaat sunnah (before) → Fajr (fard) |
  | Dhuhr   | 4 rakaat sunnah (before) → Dhuhr (fard) → 2 rakaat sunnah (after) |
  | Asr     | Asr (fard) *(no confirmed sunnah — keep configurable)* |
  | Maghrib | Maghrib (fard) → 2 rakaat sunnah (after) |
  | Isha    | Isha (fard) → 2 rakaat sunnah (after) |

- i18n additions in `i18n/en-US.json` / `i18n/ar.json` for prayer names, sunnah labels, "N rakaat".

**Acceptance criteria:**
- Schedule is data-driven: adding/removing a sunnah item is a config edit, no code change elsewhere.
- Importing the module yields the 5 slots in correct prayer order, each item with a stable `id`.

---

## Phase 1 — Prayer time calculation
**Depends on:** Phase 0 (uses its data shape for prayer keys only)

**Goal:** Pure, testable module that computes today's 5 fard times from location + date.

**Deliverables:**
- `entry/src/main/js/MainAbility/common/prayerTimes.js` — implements standard astronomical formulas (sun declination/equation of time → hour angle for Fajr/Isha twilight angles, solar noon for Dhuhr, shadow-length rule for Asr, sunset for Maghrib). Signature: `computeTimes({ latitude, longitude, date, timezoneOffset, method }) → { fajr, dhuhr, asr, maghrib, isha }` (Date objects). `method` selects twilight angles (default Muslim World League: Fajr 18°, Isha 17°).

**Acceptance criteria:**
- Unit tests (via `@ohos/hypium`) compare output against a manually-checked reference table (e.g. a known Aladhan API result for a fixed date/location) within a few minutes' tolerance.
- Module has no dependency on UI, storage, or device APIs — callable from a plain test.

**Unknowns to resolve in this phase:**
- Confirm timezone handling available in liteWearable JS Date APIs vs. needing an explicit UTC-offset input.

---

## Phase 2 — Daily state & settings storage
**Depends on:** Phase 0

**Goal:** Persist today's checklist toggles and the notification lead-time setting locally, with automatic daily reset.

**Deliverables:**
- `entry/src/main/js/MainAbility/common/dailyState.js` — load/save today's checked items keyed by date string; auto-reinitializes when stored date ≠ today.
- `entry/src/main/js/MainAbility/common/settings.js` — small persisted store for `leadMinutes` (default 15).

**Acceptance criteria:**
- State persists across app restart on the same calendar day.
- On first load of a new day, checklist state resets to all-unchecked automatically (no manual reset action needed).
- `leadMinutes` persists independently of daily state (not cleared on daily reset).

**Unknowns to resolve in this phase:**
- Confirm which local storage API is available on liteWearable JS (e.g. `@ohos.data.preferences` equivalent) — pick whatever this SDK/device type actually exposes.

---

## Phase 3 — Checklist UI (index page)
**Depends on:** Phases 0, 1, 2

**Goal:** Main screen showing today's fard+sunnah checklist, backed by the modules above.

**Deliverables:**
- `pages/index/index.js` — on `onInit`/`onShow`: get device location (fallback to a stored manual lat/long/timezone config if geolocation isn't available on this device type), compute today's times via `prayerTimes.js`, merge with `prayerSchedule.js`, load checked state from `dailyState.js`, expose `toggleItem(id)`.
- `pages/index/index.hml` / `.css` — one row per fard/sunnah item, prayer-time label on fard rows, checkbox/toggle indicator, grouped by prayer slot.

**Acceptance criteria:**
- All 5 fard + their sunnah items render for today in correct order.
- Tapping a row toggles and persists its done state immediately.
- Restarting the app same-day preserves toggle state; simulating a date change resets it.

**Unknowns to resolve in this phase:**
- Confirm geolocation API availability on liteWearable JS; if unavailable, the manual-location fallback becomes required rather than optional.

---

## Phase 4 — Daily report screen
**Depends on:** Phases 0, 1, 2, 3

**Goal:** Full per-item done/missed breakdown, available only after today's Isha time has passed.

**Deliverables:**
- New page `pages/report/report.js` / `.hml` / `.css`, registered in `entry/src/main/config.json`'s `abilities[0].pages`.
- Reads today's items + checked state (read-only) via `dailyState.js` and `prayerSchedule.js`; renders every fard/sunnah row grouped by prayer slot with a done/missed indicator (no aggregate-only counts).
- "View today's report" entry point added to the index page, shown once current time ≥ today's computed Isha time.
- i18n additions: report screen title, done/missed labels.

**Acceptance criteria:**
- Entry point is hidden/disabled before Isha and appears once Isha has passed.
- Report lists every item from today's schedule with its correct done/missed state, matching what was toggled on the index page.
- Opening the report page directly before Isha shows an "available after Isha" state rather than partial/incorrect data.

---

## Phase 5 — Notifications
**Depends on:** Phases 1, 2 (times + leadMinutes setting)

**Goal:** Two local reminders per fard prayer: one at prayer time, one `leadMinutes` earlier (configurable, default 15).

**Deliverables:**
- `entry/src/main/js/MainAbility/common/notifications.js` — schedules, per fard prayer, an on-time alert and a `prayerTime - leadMinutes` "upcoming prayer" alert, using whichever local alarm/notification API this liteWearable JS SDK exposes; reschedules all daily against freshly computed times.
- Minimal settings UI (row on index page or a small settings page) to view/change `leadMinutes`, backed by `settings.js`.
- i18n additions: notification text for both alert types.

**Acceptance criteria:**
- Changing `leadMinutes` changes the lead-reminder offset on next scheduling pass.
- Both notifications fire at their correct computed times in manual device/emulator testing.
- Notifications reschedule correctly after a day rolls over (no stale times reused).

**Unknowns to resolve in this phase:**
- Confirm the actual local notification/alarm API available for liteWearable JS ability type; this is the primary technical risk of the whole plan and should be spiked early within this phase before committing to a scheduling design.

---

## Build/verify (applies across phases)

- No existing test tooling beyond the `@ohos/hypium` devDependency; add unit tests for the pure `prayerTimes.js` calculation (Phase 1) — this is the only phase suited to automated testing given the rest is device-API/UI-driven.
- Manual verification per phase via DevEco Studio's liteWearable emulator, per each phase's acceptance criteria above.

## Suggested phase order

0 → 1 → 2 → 3 → 4 → 5 (Phase 5's core risk — notification API availability — is worth spiking as soon as Phase 1/2 land, in parallel with Phase 3/4 UI work, since it's the least certain part of the plan).
