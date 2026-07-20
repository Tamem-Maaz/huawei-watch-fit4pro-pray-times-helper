# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**IMPORTANT: Read `docs/LITEWEARABLE_NOTES.md` before writing any JS/HML.** The watch's JerryScript runtime lacks padStart, destructuring, spread, and Promises, and errors inside system-API callbacks are silently swallowed — desktop Node and the DevEco compiler will not catch any of this.

## Project overview

This is a HarmonyOS **liteWearable** (smartwatch) app, bundle ID `com.talpro.praytimeshelper`, built with the Hvigor build system and the legacy JS (not ArkTS/eTS) UI framework. It is a daily prayer checklist: `common/` holds prayer-time calculation, location resolution (live geolocation with persisted fallback), and daily checked-state/settings storage; `pages/index/` renders the checklist (5-prayer list plus a per-prayer detail view; every navigation/toggle goes through a `router.replace` self-reload — see the notes).

## Architecture

- `entry/` is the single module (`moduleType: entry`, deviceType `liteWearable`) declared in `build-profile.json5`.
- `entry/src/main/config.json` is the module manifest: declares the `.MainAbility` ability (a `page`-type ability, JS-based) and its page list.
- `entry/src/main/js/MainAbility/app.js` is the application-lifecycle entry point (`onCreate`/`onDestroy`).
- Pages live under `entry/src/main/js/MainAbility/pages/<page>/`, each with a `.js` (data/lifecycle), `.hml` (markup, Vue-like templating with `{{ }}` bindings), and `.css` file.
- i18n strings are in `entry/src/main/js/MainAbility/i18n/{en-US,ar}.json` and referenced via `this.$t('key')` in JS / `{{ $t('key') }}` in HML.
- Static resources (icons, string resources referenced via `$media:`/`$string:`) live in `entry/src/main/resources/base/`.
- `hvigorfile.ts` (root and per-module) wires up the `@ohos/hvigor-ohos-plugin` legacy app build tasks — do not hand-edit build task wiring here.

## Build system

This project uses Hvigor (HarmonyOS's Gradle-like build tool), driven normally through DevEco Studio. There are no npm-style CLI scripts defined in this repo (`oh-package.json5` has no `scripts` section) — builds/signing/deployment are expected to happen through DevEco Studio's UI or its bundled `hvigorw`/`hvigorw.bat` wrapper (not present in this checkout).

No test framework is wired up yet beyond the `@ohos/hypium` devDependency in the root `oh-package.json5`.

## Important: signing credentials

`build-profile.json5` contains a HarmonyOS signing config with a keystore path and plaintext-looking store/key passwords, filled in by DevEco Studio. It is now **gitignored and untracked** — it was tracked in earlier commits, so those passwords are already exposed in this repo's public git history (that keystore should be treated as compromised; rotating it is the user's call, not something to do unilaterally). `build-profile.json5.example` is the tracked, placeholder-only template showing the expected shape — copy it to `build-profile.json5` and fill in real local values, which DevEco Studio will do automatically on first open/build if the file is missing. Never re-add the real file to git, and flag to the user before copying its contents anywhere.
