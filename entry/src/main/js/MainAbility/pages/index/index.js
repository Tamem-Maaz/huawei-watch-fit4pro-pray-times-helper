import router from '@system.router';
import app from '@system.app';
import { resolveLocation } from '../../common/location.js';
import { computeTimes } from '../../common/prayerTimes.js';
import { getSchedule } from '../../common/prayerSchedule.js';
import { getTodayState, toggleItem } from '../../common/dailyState.js';
import { buildChecklistRows } from './checklistRows.js';
import { getItem, setItem, deleteItem } from '../../common/storageAdapter.js';

// @system.storage on this liteWearable has a ~128-char value cap AND a small
// total budget (docs/LITEWEARABLE_NOTES.md #5) - every value written by this
// page is therefore kept deliberately tiny. The nav cache carries only the
// resolved LOCATION (3 numbers, <60 chars) across a router.replace page
// recreation, never the built rows array (~1KB+) - rows are cheap to rebuild
// from the static schedule + computeTimes + dailyState.
const LOC_CACHE_KEY = 'nav_loc_v1';

// Storage keys written by older builds' diagnostics (trace logs, rows cache)
// that may still be occupying quota on-device. Deleted once per cold start
// (see onInit).
const STALE_KEYS = [
    'debug_trace_v1',
    'nav_rows_cache_v1',
    'trace_head_v2',
    'trace_slot_v2_0',
    'trace_slot_v2_1',
    'trace_slot_v2_2',
    'trace_slot_v2_3',
    'trace_slot_v2_4',
    'trace_slot_v2_5',
    'trace_slot_v2_6',
    'trace_slot_v2_7',
    'settings_v1'
];

// Frees storage quota by deleting keys this app no longer writes.
// Fire-and-forget: nothing may ever gate on this finishing, because
// storage.delete on a MISSING key is suspected to fire no callback at all on
// this device (cold start hung on "Loading..." when loadData waited for this
// chain) - so each step also has a watchdog timer that forces the chain
// forward if the callback never comes.
function cleanupStaleStorage() {
    const keys = STALE_KEYS;
    let i = 0;
    const deleteNext = () => {
        if (i >= keys.length) {
            return;
        }
        const key = keys[i];
        i++;
        let settled = false;
        const advance = () => {
            if (settled) return;
            settled = true;
            deleteNext();
        };
        setTimeout(advance, 1000);
        try {
            deleteItem(key, advance);
        } catch (e) {
            advance();
        }
    };
    deleteNext();
}

// NOTE: this whole app is callback-based, not Promise/async-await-based - this
// liteWearable JS-FA runtime has no Promise support (confirmed via the bundled
// SDK's lite global.d.ts), so async/await syntax compiles but never actually
// resumes at runtime. See storageAdapter.js for the full explanation.

// English fallbacks in case $t fails at runtime. Prayer/item names went
// missing on-device while bound as {{ $t('strings.' + key) }} in HML;
// resolving every label in JS (with this fallback) and binding plain
// pre-resolved strings removes that whole failure mode from the template.
const FALLBACK_LABELS = {
    prayerFajr: 'Fajr',
    prayerDhuhr: 'Dhuhr',
    prayerAsr: 'Asr',
    prayerMaghrib: 'Maghrib',
    prayerIsha: 'Isha',
    sunnahBefore: 'Sunnah Before',
    sunnahAfter: 'Sunnah After',
    todaysPrayers: "Today's Prayers",
    rakaatWord: 'rakaat'
};

// Small header line telling the user when times are NOT based on a live GPS
// fix. '' for live (renders as nothing - always-present plain binding, no
// `if`, notes #6). 'fallback' is the last real location the watch ever got
// (live fixes are persisted as the fallback in location.js); 'default' is
// the hardcoded ship-with default, i.e. probably nowhere near the user.
// The live-failure code is appended so the header doubles as the diagnostic
// (the debug screen is gone): 601 = no fix, 602 = permission not granted at
// install (notes #3/#4), watchdog = getLocation never called back at all.
function locationSourceText(source, liveError) {
    if (!source || source === 'live') {
        return '';
    }
    const reason = (liveError === undefined || liveError === null) ? '' : ' (' + liveError + ')';
    if (source === 'fallback') {
        return 'last saved location' + reason;
    }
    return 'default location' + reason;
}

// Countdown text for an upcoming prayer ("45 min" / "1h 05m"). Recomputed
// on every page entry, so it refreshes on every tap/navigation; no timer
// keeps it live while the screen just sits there (a mounted-<list> update
// from a timer is untested territory on this engine - see notes #1c).
function formatRemaining(diffMs) {
    let mins = Math.ceil(diffMs / 60000);
    if (mins < 1) {
        mins = 1;
    }
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0) {
        return h + 'h ' + (m < 10 ? '0' : '') + m + 'm';
    }
    return m + ' min';
}

// prayerTimes.js derives the calendar day from the Date's UTC year/month/day.
// Build a UTC-midnight Date from *local* y/m/d so "today" matches today's
// local calendar day, not whatever day it currently is in UTC.
function todayAsUtcMidnight() {
    const localNow = new Date();
    return new Date(Date.UTC(localNow.getFullYear(), localNow.getMonth(), localNow.getDate()));
}

export default {
    data: {
        // 'loading' | 'error' | 'ready' (5-prayer list) | 'detail' (one prayer's items)
        pageState: 'loading',
        errorText: '',
        titleText: '',
        locationText: '',
        // The single prayer currently centered in the main-screen carousel -
        // see buildFocusView. Flattened fields (focusLabel, not a nested
        // focus.label), matching every other row-field binding in this file.
        focusLabel: '',
        focusTimeDisplay: '',
        focusRemainText: '',
        focusIsNext: false,
        focusShowDoneTile: false,
        focusShowIdleTile: false,
        // Page-position dots (index 0..4 = Fajr..Isha). Exactly one true at a
        // time - five separate always-explicit bools rather than an array,
        // since these five dots are fixed, static elements in index.hml, not
        // a `for` loop (notes #6/#1c: `for` is only proven on list-item).
        dot0Active: false,
        dot1Active: false,
        dot2Active: false,
        dot3Active: false,
        dot4Active: false,
        detailItems: [],
        detailListVisible: true,
        detailLabel: '',
        detailTimeText: '',
        // Populated by router.replace({ params }) when navigateTo() sends us
        // back to this same page - plain strings only (see LOC_CACHE_KEY
        // note above for why _allRows itself travels via storage instead).
        // navTarget === '' means this is a true cold entry (first launch or
        // app resume), never a navigateTo() replace.
        // ...
        navTarget: '',
        detailSlotKey: '',
        // Which prayer the carousel should center on this render - '' means
        // "no preference yet", resolved in buildFocusView to whichever
        // prayer is isNext, or Fajr if none is (see buildFocusView).
        focusSlotKey: '',
        reportEntryText: ''
    },
    onInit() {
        // onShow fires once right after onInit on EVERY page creation -
        // including the fresh page each navigateTo() router.replace creates.
        // Without this flag, that first onShow stomped the warm fast-path
        // render with a full loadData() ("Loading..." on every tap). Only a
        // LATER onShow (true background -> foreground resume) should reload.
        this._initialShowPending = true;
        this.titleText = this.resolveLabel('todaysPrayers');
        this.reportEntryText = this.resolveLabel('viewReport');
        if (this.navTarget) {
            // Warm entry via navigateTo(): navTarget/detailSlotKey (plain
            // strings) came through router params; the resolved location was
            // written to storage right before the replace fired (see
            // navigateTo()). Recompute times from it (pure math, fast) and
            // rebuild rows from schedule + dailyState - skips only
            // resolveLocation, the one genuinely slow step.
            getItem(LOC_CACHE_KEY, (err, loc) => {
                if (err || !loc || typeof loc.la !== 'number') {
                    this.loadData();
                    return;
                }
                let times;
                try {
                    times = computeTimes({
                        latitude: loc.la,
                        longitude: loc.lo,
                        timezoneOffset: loc.tz,
                        date: todayAsUtcMidnight()
                    });
                } catch (e) {
                    this.loadData();
                    return;
                }
                this._loc = loc;
                this.locationText = locationSourceText(loc.s, loc.e);
                this.renderFromState(times);
            });
            return;
        }
        // Cold entry: kick off stale-key cleanup in the background (never
        // block on it - see cleanupStaleStorage) and load immediately.
        cleanupStaleStorage();
        this.loadData();
    },
    onShow() {
        // First onShow after onInit: onInit's own path (warm render or
        // loadData) is already running - doing anything here double-loads.
        if (this._initialShowPending) {
            this._initialShowPending = false;
            return;
        }
        // True app resume (background -> foreground): re-run the full
        // pipeline so location/times/checked-state are fresh. navTarget and
        // detailSlotKey are unchanged on this same instance, so
        // applyNavTarget() lands back on the view the user was looking at.
        this.loadData();
    },

    // Resolve an i18n string key in JS instead of in the HML template.
    // Guarded: if $t is missing, throws, or returns the key unchanged,
    // fall back to a hardcoded English label so text is never blank.
    resolveLabel(key) {
        let s = '';
        try {
            if (typeof this.$t === 'function') {
                s = this.$t('strings.' + key);
            }
        } catch (e) {
            s = '';
        }
        // $t may return a non-string (object/undefined) without throwing on
        // this engine - anything that isn't a usable string falls back.
        if (typeof s !== 'string' || !s || s === 'strings.' + key) {
            s = FALLBACK_LABELS[key] || key;
        }
        return s;
    },

    // Plain concatenation, no {count}-templated $t string at all: on-device,
    // $t('strings.rakaat') was observed to already consume/strip a {count}
    // placeholder via its own native templating before this code ever saw the
    // result, so the old manual indexOf/slice substitution silently found
    // nothing to replace and rendered the bare word with no number. This
    // mirrors report.js's rakaat display, which never had that bug because it
    // never routes the count through $t's templating at all - just a plain,
    // non-templated word (resolveLabel('rakaatWord')) concatenated with the
    // number in JS.
    resolveRakaat(count) {
        return count + ' ' + this.resolveLabel('rakaatWord');
    },

    // Derives the 5 main-screen cards (one per fard prayer) from the cached
    // full row set, including whether every item of that prayer (fard +
    // sunnahs) is checked - drives the green "all done" dot on the card.
    // Plain loops only: findIndex/find are JerryScript landmines.
    buildPrayerCards() {
        const cards = [];
        const rows = this._allRows;
        if (!rows) {
            return cards;
        }
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (row.type === 'fard') {
                let allDone = true;
                for (let j = 0; j < rows.length; j++) {
                    if (rows[j].slotKey === row.slotKey && !rows[j].checked) {
                        allDone = false;
                        break;
                    }
                }
                cards.push({
                    slotKey: row.slotKey,
                    label: row.label,
                    // Always a non-empty plain string - the HML binds it with
                    // NO `if` wrapper. Conditional text bindings on row fields
                    // ({{ if="row.timeText" }}) never rendered on-device even
                    // though the field had a value; plain pre-resolved fields
                    // are the one binding form proven to work (same failure
                    // mode and fix as the $t labels, notes #6).
                    timeDisplay: row.timeText ? row.timeText : '--:--',
                    allDone: allDone,
                    remainText: '',
                    // Always an explicit bool on every card (never left implicit/
                    // conditional) - see the status-dot pattern note above; this
                    // is the field the "next up" highlight in index.hml binds via
                    // show, so exactly one card must end up true.
                    isNext: false,
                    // Three mutually-exclusive, always-explicit booleans (exactly
                    // one true per card) driving which of the three fully
                    // statically-classed tile variants index.hml shows. Computed
                    // below once isNext is final - kept as separate plain bools
                    // rather than a compound `row.allDone && !row.isNext` inside
                    // a `show` expression, since only single-negation expressions
                    // are proven reliable in this engine's bindings (notes #6).
                    showDoneTile: false,
                    showIdleTile: false
                });
            }
        }
        // Countdown on every prayer still ahead of now; prayers already
        // passed today show nothing on the right. Cards are in schedule
        // (chronological) order, so the first one still ahead of now is the
        // very next prayer - only that one gets isNext.
        const slotMillis = this._slotMillis || {};
        const now = new Date().getTime();
        let nextFound = false;
        for (let k = 0; k < cards.length; k++) {
            const ms = slotMillis[cards[k].slotKey] || 0;
            if (ms > now) {
                cards[k].remainText = formatRemaining(ms - now);
                if (!nextFound) {
                    cards[k].isNext = true;
                    nextFound = true;
                }
            }
        }
        for (let m = 0; m < cards.length; m++) {
            cards[m].showDoneTile = cards[m].allDone && !cards[m].isNext;
            cards[m].showIdleTile = !cards[m].allDone && !cards[m].isNext;
        }
        return cards;
    },

    // Resolves which single card the carousel should center this render,
    // plus its neighbors for swipe paging and which of the 5 fixed position
    // dots is lit. Priority for the initial/resolved index: the requested
    // slotKey (from a swipe) > whichever card isNext > Fajr (index 0) as the
    // last-resort default. Returns a flat, always-fully-populated object
    // (never a partial one) so index.hml's bindings never see undefined.
    // Plain loops only: findIndex/find are JerryScript landmines.
    buildFocusView(cards, requestedSlotKey) {
        const view = {
            slotKey: '',
            label: '',
            timeDisplay: '',
            remainText: '',
            isNext: false,
            showDoneTile: false,
            showIdleTile: false,
            prevSlotKey: '',
            nextSlotKey: '',
            isFirst: true,
            dot0: false,
            dot1: false,
            dot2: false,
            dot3: false,
            dot4: false
        };
        if (!cards || cards.length === 0) {
            return view;
        }
        let idx = -1;
        if (requestedSlotKey) {
            for (let i = 0; i < cards.length; i++) {
                if (cards[i].slotKey === requestedSlotKey) {
                    idx = i;
                    break;
                }
            }
        }
        if (idx === -1) {
            for (let i = 0; i < cards.length; i++) {
                if (cards[i].isNext) {
                    idx = i;
                    break;
                }
            }
        }
        if (idx === -1) {
            idx = 0;
        }
        const card = cards[idx];
        view.slotKey = card.slotKey;
        view.label = card.label;
        view.timeDisplay = card.timeDisplay;
        view.remainText = card.remainText;
        view.isNext = card.isNext;
        view.showDoneTile = card.showDoneTile;
        view.showIdleTile = card.showIdleTile;
        view.prevSlotKey = idx > 0 ? cards[idx - 1].slotKey : '';
        view.nextSlotKey = idx < cards.length - 1 ? cards[idx + 1].slotKey : '';
        view.isFirst = idx === 0;
        if (idx === 0) {
            view.dot0 = true;
        } else if (idx === 1) {
            view.dot1 = true;
        } else if (idx === 2) {
            view.dot2 = true;
        } else if (idx === 3) {
            view.dot3 = true;
        } else if (idx === 4) {
            view.dot4 = true;
        }
        return view;
    },

    // resolveLocation's callback fires up to TWICE (see location.js): first
    // instantly with the fallback/default so the screen renders without
    // waiting for GPS, then again when the live GNSS attempt concludes.
    loadData() {
        this.pageState = 'loading';

        resolveLocation((loc) => {
            if (!loc) {
                this.errorText = 'Location unavailable';
                this.pageState = 'error';
                return;
            }

            // Same coordinates and source as the view already on screen: only
            // the live-attempt status changed (searching -> a failure code).
            // Update the header line alone - no re-render needed. Never taken
            // while pageState is 'loading' (e.g. an app-resume reload with
            // unchanged coordinates still must render the view).
            const prev = this._loc;
            if (this.pageState !== 'loading' && prev &&
                prev.la === loc.latitude && prev.lo === loc.longitude && prev.s === loc.source) {
                this._loc.e = loc.liveError;
                this.locationText = locationSourceText(loc.source, loc.liveError);
                // Persist the concluded status into the nav cache too: by the
                // time a slow GPS attempt fails, the user may have navigated
                // and THIS page instance is destroyed - updating only its own
                // fields would leave every future warm entry showing the
                // cached 'searching' forever.
                try {
                    setItem(LOC_CACHE_KEY, this._loc, () => {});
                } catch (e2) {
                    // best-effort
                }
                return;
            }

            let times;
            try {
                times = computeTimes({
                    latitude: loc.latitude,
                    longitude: loc.longitude,
                    timezoneOffset: loc.timezoneOffset,
                    date: todayAsUtcMidnight()
                });
            } catch (e) {
                this.errorText = 'Times error: ' + (e && e.message ? e.message : e);
                this.pageState = 'error';
                return;
            }

            // Compact form kept for the warm-entry nav cache (see LOC_CACHE_KEY).
            // `s` carries the source so warm entries keep showing the same
            // location-origin line without re-resolving.
            this._loc = {
                la: loc.latitude,
                lo: loc.longitude,
                tz: loc.timezoneOffset,
                s: loc.source,
                e: loc.liveError
            };
            this.locationText = locationSourceText(loc.source, loc.liveError);
            if (this.pageState === 'loading') {
                this.renderFromState(times);
                return;
            }
            // Live fix arrived AFTER a view was already rendered from the
            // fallback: refresh through navigateTo() - a full page recreation
            // (the proven repaint path) whose warm entry re-reads the updated
            // loc cache, rather than mutating a mounted view in place.
            this.navigateTo(this.navTarget || 'ready', this.detailSlotKey || '', this.focusSlotKey || '');
        });
    },

    // Shared tail of both entry paths (cold loadData() above, warm onInit
    // via the loc cache): read today's checked state, build/label the rows,
    // and render whatever view navTarget asks for.
    renderFromState(times) {
        getTodayState((todayState) => {
            // Any uncaught throw inside a system-API callback is silently
            // swallowed on this engine (docs/LITEWEARABLE_NOTES.md #2) and
            // leaves the page stuck on "Loading..." forever. Catch, log,
            // and land on the error screen instead of hanging.
            // `step` marks how far we got, so the error screen names the
            // exact failing statement, not just "TypeError".
            let step = 'start';
            try {
                const checkedMap = todayState.checked || {};
                const schedule = getSchedule();

                step = 'buildRows';
                // Kept as a plain (non-`data`) instance field, not exposed to any
                // list binding directly - it's just the source rows sliced into
                // the two views actually rendered (5-prayer list, one prayer's
                // detail items), which keeps every on-screen list small.
                this._allRows = buildChecklistRows({ schedule, times, checkedMap });
                step = 'labels';
                // Pre-resolve every display string here so HML only ever binds
                // plain row fields ({{ row.label }}), never $t expressions.
                for (let i = 0; i < this._allRows.length; i++) {
                    this._allRows[i].label = this.resolveLabel(this._allRows[i].labelKey);
                    this._allRows[i].rakaatText = this.resolveRakaat(this._allRows[i].rakaat);
                }
                step = 'slotTimes';
                // Epoch millis per slot, for the next-prayer countdown in
                // buildPrayerCards (rows only carry pre-formatted strings).
                this._slotMillis = {};
                const slotKeys = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
                for (let s = 0; s < slotKeys.length; s++) {
                    const t = times[slotKeys[s]];
                    this._slotMillis[slotKeys[s]] = (t && typeof t.getTime === 'function') ? t.getTime() : 0;
                }
                step = 'show';
                this.applyNavTarget();
            } catch (e) {
                this.errorText = 'Rows error @' + step + ': ' + (e && e.message ? e.message : e);
                this.pageState = 'error';
            }
        });
    },

    // Prayers list (pageState 'ready') only navigates to a detail view on tap -
    // it never reassigns its own bound array from inside its own click handler,
    // which is what caused the whole-watch freezes on the old single flat list.
    // Fresh plain copies of one prayer's rows - a NEW array of NEW objects
    // every time, so each render of the detail list starts from clean data
    // (mirrors what a fresh page entry does, the one update path proven to
    // work repeatedly on this engine).
    buildDetailItems(slotKey) {
        const items = [];
        if (!this._allRows) {
            return items;
        }
        for (let i = 0; i < this._allRows.length; i++) {
            const row = this._allRows[i];
            if (row.slotKey === slotKey) {
                items.push({
                    id: row.id,
                    slotKey: row.slotKey,
                    type: row.type,
                    label: row.label,
                    timeText: row.timeText,
                    rakaatText: row.rakaatText,
                    checked: row.checked
                });
            }
        }
        return items;
    },

    // Renders whatever view this.navTarget/this.detailSlotKey ask for, using
    // the already-built this._allRows (both entry paths funnel through
    // renderFromState, which sets it before calling here). Never fetches
    // anything - pure render-from-state, so it's safe to call repeatedly.
    applyNavTarget() {
        if (this.navTarget === 'detail' && this.detailSlotKey && this._allRows) {
            const items = this.buildDetailItems(this.detailSlotKey);
            if (items.length > 0) {
                let fardItem = null;
                for (let i = 0; i < items.length; i++) {
                    if (items[i].type === 'fard') {
                        fardItem = items[i];
                        break;
                    }
                }
                this._detailSlotKey = this.detailSlotKey;
                this.detailLabel = fardItem ? fardItem.label : '';
                this.detailTimeText = fardItem ? fardItem.timeText : '';
                this.detailItems = items;
                this.detailListVisible = true;
                this.pageState = 'detail';
                return;
            }
        }
        const cards = this.buildPrayerCards();
        const view = this.buildFocusView(cards, this.focusSlotKey);
        this.focusSlotKey = view.slotKey;
        this.focusLabel = view.label;
        this.focusTimeDisplay = view.timeDisplay;
        this.focusRemainText = view.remainText;
        this.focusIsNext = view.isNext;
        this.focusShowDoneTile = view.showDoneTile;
        this.focusShowIdleTile = view.showIdleTile;
        this.dot0Active = view.dot0;
        this.dot1Active = view.dot1;
        this.dot2Active = view.dot2;
        this.dot3Active = view.dot3;
        this.dot4Active = view.dot4;
        // Internal only (not data-bound) - onMainSwipe reads these to decide
        // where a left/right swipe should navigate, mirroring _detailSlotKey/
        // _allRows below as plain instance fields outside any HML binding.
        this._focusPrevSlotKey = view.prevSlotKey;
        this._focusNextSlotKey = view.nextSlotKey;
        this._focusIsFirst = view.isFirst;
        this.pageState = 'ready';
    },

    // Every navigation (list -> detail, detail -> list, and every single
    // checkbox toggle) goes through here instead of just reassigning
    // pageState in place. router.replace({ uri: THIS SAME PAGE, params })
    // tears the page down and recreates it - a real fresh page entry, not
    // just a list/element remount. That distinction matters: in-place row
    // mutation, list.slice() reassignment, if/else AND show bindings, and
    // even a full unmount/remount of just the <list> element all silently
    // stopped updating/binding after ~4 changes in one running page instance
    // (see docs/LITEWEARABLE_NOTES.md #1c). A real page teardown+recreate is
    // the one thing observed to work repeatedly - this routes every state
    // change through that path instead.
    //
    // The location cache is written FIRST, and router.replace only fires
    // from inside that write's callback - this guarantees the value is
    // durable before the page tears itself down. Only the location (3
    // numbers) is cached, never the rows array - see LOC_CACHE_KEY.
    navigateTo(navTarget, slotKey, focusKey) {
        const doReplace = () => {
            try {
                router.replace({
                    uri: 'pages/index/index',
                    params: {
                        navTarget: navTarget,
                        detailSlotKey: slotKey || '',
                        focusSlotKey: focusKey || ''
                    }
                });
            } catch (e) {
                this.errorText = 'Navigation failed: ' + (e && e.message ? e.message : e);
                this.pageState = 'error';
            }
        };
        if (!this._loc) {
            // No resolved location to cache (shouldn't happen once a view is
            // showing) - the fresh page will just take the full loadData path.
            doReplace();
            return;
        }
        try {
            // A failed cache write is fine: the fresh page falls back to the
            // full loadData pipeline instead of the warm path.
            setItem(LOC_CACHE_KEY, this._loc, () => {
                doReplace();
            });
        } catch (e) {
            doReplace();
        }
    },

    openReport() {
        const doReplace = () => {
            try {
                router.replace({ uri: 'pages/report/report' });
            } catch (e) {
                this.errorText = 'Navigation failed: ' + (e && e.message ? e.message : e);
                this.pageState = 'error';
            }
        };
        if (!this._loc) {
            doReplace();
            return;
        }
        try {
            setItem(LOC_CACHE_KEY, this._loc, () => {
                doReplace();
            });
        } catch (e) {
            doReplace();
        }
    },

    selectPrayer(slotKey) {
        if (!slotKey || !this._allRows) {
            return;
        }
        this.navigateTo('detail', slotKey);
    },

    backToPrayers() {
        // Carries the prayer we were viewing details for back into the
        // carousel as its focus, so "back" lands on the same tile instead of
        // resetting to whichever prayer is next.
        this.navigateTo('ready', '', this._detailSlotKey || '');
    },

    // Swipe left-to-right anywhere on the detail screen goes back, matching
    // the standard watch-app back gesture.
    onDetailSwipe(e) {
        if (e && e.direction === 'right') {
            this.backToPrayers();
        }
    },

    // The main screen is a one-at-a-time carousel over the 5 fard prayers.
    // Swipe left = next prayer, swipe right = previous prayer - except on
    // Fajr (the first/leftmost), where there's no previous prayer and no
    // parent screen either, so a right swipe there closes the app instead,
    // matching the platform convention of a back-swipe at the root exiting.
    // @system.app.terminate() is the lite/wearable JS-FA equivalent of
    // featureAbility.terminateSelf(); wrapped in try/catch like every other
    // system API call in this app (notes #2 - failures are silent, so a
    // throw here must never leave the page stuck).
    onMainSwipe(e) {
        if (!e) {
            return;
        }
        if (e.direction === 'left') {
            if (this._focusNextSlotKey) {
                this.navigateTo('ready', '', this._focusNextSlotKey);
            }
            return;
        }
        if (e.direction === 'right') {
            if (this._focusIsFirst) {
                try {
                    app.terminate();
                } catch (e2) {
                    // best-effort - nothing sensible to show if this fails
                }
                return;
            }
            if (this._focusPrevSlotKey) {
                this.navigateTo('ready', '', this._focusPrevSlotKey);
            }
        }
    },

    handleToggleItem(id) {
        if (!id) {
            return;
        }

        toggleItem(id, (err, newValue) => {
            if (err) {
                // A failed storage write was previously swallowed here
                // (`if (err) return;`) - which is exactly how the daily-state
                // size-cap bug (dailyState.js ID_CODES note) stayed invisible
                // as "tapping does nothing". Always surface it.
                this.errorText = 'Save failed: ' + (err.message || err);
                this.pageState = 'error';
                return;
            }
            // No local row mutation needed: the fresh page instance rebuilds
            // rows from dailyState storage, which this toggle just wrote
            // (navigateTo only fires from inside toggleItem's callback).
            this.navigateTo('detail', this._detailSlotKey);
        });
    }
};
