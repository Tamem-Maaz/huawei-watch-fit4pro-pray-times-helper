# Pray Times Helper

A daily prayer checklist app for the **Huawei Watch Fit 4 Pro**, built as a native HarmonyOS liteWearable application. It computes the five daily prayer times astronomically from the wearer's location, and gives them a simple tap-to-check list — split into Fajr, Dhuhr + Asr, and Maghrib + Isha groupings — plus a daily summary report.

- **Bundle ID:** `com.talpro.praytimeshelper`
- **Vendor:** TalPro
- **Platform:** HarmonyOS liteWearable (Watch Fit 4 Pro and compatible devices)
- **Languages:** English, Arabic

## Features

- **Astronomical prayer-time calculation** — Fajr, Dhuhr, Asr, Maghrib, and Isha computed locally from latitude/longitude/timezone using standard solar-position formulas (PrayTimes.org-compatible), with configurable calculation methods (`MWL`, `ISNA`).
- **Progressive location resolution** — attempts live GPS (`@system.geolocation`) with a generous cold-start timeout, renders instantly from the last known/persisted location while GPS is still searching, and falls back to a hardcoded default (Istanbul) only if no fix has ever been obtained.
- **Per-prayer checklist** — each prayer's Sunnah (before/after) and Fard rak'ahs are tracked independently, with daily state that resets each calendar day.
- **Daily report** — a rollup view summarizing what was completed vs. missed across the day.
- **Offline-first** — no network dependency; everything after the initial location fix runs entirely on-device.
- **Bilingual UI** — full English and Arabic string resources.

## Tech stack

| Layer | Technology |
|---|---|
| Platform | HarmonyOS (`liteWearable` device profile, `apiType: faMode`) |
| UI framework | Legacy JS-FA framework — HML (Vue-like templating) + CSS + JS, **not** ArkTS/eTS |
| JS runtime | JerryScript (an ES5.1-class embedded engine with partial ES6) — see [`docs/LITEWEARABLE_NOTES.md`](docs/LITEWEARABLE_NOTES.md) |
| Build system | Hvigor (`@ohos/hvigor-ohos-plugin`), driven through DevEco Studio |
| Package manager | `ohpm` (`oh-package.json5` / `oh-package-lock.json5`) |
| SDK | `compatibleSdkVersion 5.1.1(19)`, `targetSdkVersion 6.1.0(23)` |
| System APIs used | `@system.geolocation`, `@system.storage`, `@system.router`, `@system.brightness`, `@system.vibrator` |

## Architecture

```
entry/src/main/js/MainAbility/
├── app.js                   # Application lifecycle (onCreate/onDestroy), keeps screen awake
├── common/
│   ├── prayerTimes.js       # Astronomical calculation (Julian date, sun position, hour angles)
│   ├── prayerSchedule.js    # Canonical 5-prayer / rak'ah data model + self-validation
│   ├── location.js          # Live GPS → persisted fallback → hardcoded default resolution
│   ├── dailyState.js        # Per-day checked-state persistence (resets daily)
│   └── storageAdapter.js    # Thin JSON (de)serialization wrapper over @system.storage
├── i18n/
│   ├── en-US.json
│   └── ar.json
└── pages/
    ├── index/                # Main checklist screen (5-prayer carousel + per-prayer detail)
    │   ├── index.js
    │   ├── index.hml
    │   ├── index.css
    │   └── checklistRows.js  # Builds display rows from schedule + times + checked state
    └── report/                # Daily summary/report screen
        ├── report.js
        ├── report.hml
        └── report.css
```

There is a single module, `entry` (`moduleType: entry`), with one ability, `.MainAbility` — a JS `page`-type ability declared in `entry/src/main/config.json`, listing both pages (`pages/index/index`, `pages/report/report`).

**Navigation model:** every state change on the checklist screen — including a single checkbox toggle — is implemented as a full `router.replace()` back to the page's own URI. This isn't an accident of design; it's a deliberate workaround for a confirmed on-device freeze when reassigning a mounted `<list>`'s bound array from inside its own tap handler. See section 4b of the platform notes for the full rationale.

## Getting started

This project has no CLI build scripts (`oh-package.json5` defines no `scripts`) — it is built and deployed through **DevEco Studio**:

1. Open the project root in DevEco Studio.
2. Let it resolve dependencies via `ohpm` (`oh-package.json5`).
3. Select the `entry` module and a liteWearable target/emulator (or a connected Watch Fit 4 Pro in developer mode).
4. Build and run through DevEco's standard run/debug flow, or its bundled `hvigorw`/`hvigorw.bat` wrapper.

> **Note:** the emulator/previewer does **not** reproduce this device's real runtime behavior for several classes of bugs (unsupported JS features, silently swallowed callback errors, `<list>` rendering quirks). Anything non-trivial should be verified on real hardware — see the platform notes below.

### Installing on a real watch

DevEco Studio's "Run"/"Debug" over a paired Bluetooth watch can be unreliable for liteWearable, so the practical path is a manual sideload via the companion phone:

1. **Build the HAP** in DevEco Studio (`Build > Make Module 'entry'`, or the equivalent signed-release build). This produces an `entry-*.hap` file under the module's `build/outputs/hap/` directory.
2. **Install the DevEco Testing Assistant** on the phone that's paired with the watch, using the APK bundled in this repo at [`docs/com.huawei.deveco.assistant.apk`](docs/com.huawei.deveco.assistant.apk) (sideload it directly, since it isn't distributed via an app store for this purpose).
3. **Copy the built `.hap`** onto the phone, into the `haps` folder the Assistant app watches/exposes (e.g. via USB transfer, or any file-sharing method you'd normally use to move a file onto the phone).
4. **Open the DevEco Testing Assistant app** on the phone, locate the copied HAP, and install it to the connected watch from there — the Assistant handles pushing it over to the paired liteWearable device.
5. Once installed, the app icon appears on the watch like any other app.

This sideload path is also the only way to test anything the platform notes below call out as **not** reproducible in the emulator/previewer.

### Before writing any JS or HML

Read [`docs/LITEWEARABLE_NOTES.md`](docs/LITEWEARABLE_NOTES.md) first. It documents hard-won, on-device-confirmed constraints of this specific runtime/device profile that neither Node nor the DevEco compiler will catch, including:

- Unsupported JS features (`padStart`, destructuring, spread, `Promise`/`async`-`await`)
- Why errors thrown inside `@system.*` callbacks are silently swallowed
- `<list>`/`<list-item>` virtualization pitfalls (a naive reassignment can freeze the *entire watch*)
- `@system.storage`'s ~128-character per-value cap and small overall quota
- HML data-binding limits (no method calls in bindings, no dynamic `$t()` keys, `class` can't be data-bound)
- Why `@system.notification` and `@system.fetch` don't work as expected on this device profile

## Permissions

Only one permission is requested, and only one is supported on this device profile:

```json
{
  "name": "ohos.permission.LOCATION",
  "usedScene": { "ability": [".MainAbility"], "when": "always" }
}
```

There is no runtime permission dialog on liteWearable — grants are resolved at install time.

## Internationalization

UI strings live in `entry/src/main/js/MainAbility/i18n/{en-US,ar}.json` and are referenced via `this.$t('strings.key')` in JS and `{{ $t('strings.key') }}` in HML. Dynamic/concatenated `$t()` keys are avoided by design (they silently render blank on-device) — display strings are always pre-resolved in JS with a hardcoded-English fallback before being bound.

## Testing

`@ohos/hypium` is present as a devDependency, but no test suite is wired up yet. Given the runtime's quirks, the effective testing strategy is:

1. Smoke-test pure logic (e.g. `prayerTimes.js`, `prayerSchedule.js`) in Node for fast iteration — this validates correctness, not JerryScript compatibility.
2. Grep for known-unsupported patterns before flashing (see §7 of the platform notes for the exact regex).
3. Verify on real hardware; treat the emulator as necessary but not sufficient.

## Security note

`build-profile.json5` holds a HarmonyOS signing configuration (keystore path, store/key passwords) filled in by DevEco Studio, and is **gitignored** — it is never committed. Use `build-profile.json5.example` (tracked, placeholder-only) as the template: copy it to `build-profile.json5` and fill in your real local values, or let DevEco Studio regenerate it automatically. **Do not** copy the real file's contents elsewhere or re-add it to git.

> This file was tracked in earlier commits of this repository, and its real store/key passwords are exposed in the public git history. That keystore should be treated as compromised.

## License

No license has been specified for this project yet. All rights reserved by default unless a license file is added.
