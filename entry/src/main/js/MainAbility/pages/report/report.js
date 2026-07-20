import router from '@system.router';
import { resolveLocation } from '../../common/location.js';
import { computeTimes } from '../../common/prayerTimes.js';
import { getTodayState } from '../../common/dailyState.js';
import { getSchedule } from '../../common/prayerSchedule.js';
import { buildChecklistRows } from '../index/checklistRows.js';

const FALLBACK_LABELS = {
    prayerFajr: 'Fajr',
    prayerDhuhr: 'Dhuhr',
    prayerAsr: 'Asr',
    prayerMaghrib: 'Maghrib',
    prayerIsha: 'Isha',
    sunnahBefore: 'Sunnah Before',
    sunnahAfter: 'Sunnah After',
    reportTitle: 'Daily Report',
    shortSunnahBefore: 'B',
    shortSunnahAfter: 'A',
    locationNeeded: 'Location required to compute times. Please set a location.',
    timesUnavailable: 'Unable to compute prayer times.'
};

function todayAsUtcMidnight() {
    const localNow = new Date();
    return new Date(Date.UTC(localNow.getFullYear(), localNow.getMonth(), localNow.getDate()));
}

export default {
    data: {
        pageState: 'loading',
        reasonKey: '',
        errorText: '',
        titleText: '',
        slots: []
    },

    onInit() {
        this.pageInited = true;
        this.titleText = this.resolveLabel('reportTitle');
        this.loadReport();
    },

    onShow() {
        if (this.pageInited) {
            this.pageInited = false;
            return;
        }
        this.loadReport();
    },

    resolveLabel(key) {
        let s = '';
        try {
            if (typeof this.$t === 'function') {
                s = this.$t('strings.' + key);
            }
        } catch (e) {
            s = '';
        }
        if (typeof s !== 'string' || !s || s === 'strings.' + key) {
            s = FALLBACK_LABELS[key] || key;
        }
        return s;
    },

    loadReport() {
        this.pageState = 'loading';
        const self = this;

        resolveLocation((loc) => {
            if (!loc) {
                self.reasonKey = 'locationNeeded';
                self.errorText = self.resolveLabel(self.reasonKey);
                self.pageState = 'error';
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
                self.reasonKey = 'timesUnavailable';
                self.errorText = self.resolveLabel(self.reasonKey);
                self.pageState = 'error';
                return;
            }

            getTodayState((todayState) => {
                let step = 'start';
                try {
                    const checkedMap = todayState.checked || {};
                    const schedule = getSchedule();

                    step = 'buildRows';
                    // buildChecklistRows stays the single source of truth for
                    // checked-state per item; this page just regroups its
                    // flat, schedule-ordered output by slotKey into one
                    // before/fard/after summary line per prayer.
                    const allRows = buildChecklistRows({ schedule: schedule, times: times, checkedMap: checkedMap });

                    step = 'groupSlots';
                    const slotOrder = [];
                    const slotMap = {};
                    for (let i = 0; i < allRows.length; i++) {
                        const row = allRows[i];
                        let slot = slotMap[row.slotKey];
                        if (!slot) {
                            slot = {
                                slotKey: row.slotKey,
                                beforeNone: true,
                                beforeDone: false,
                                beforeMissed: false,
                                beforeLabel: '',
                                fardLabel: '',
                                fardDone: false,
                                fardMissed: false,
                                afterNone: true,
                                afterDone: false,
                                afterMissed: false,
                                afterLabel: ''
                            };
                            slotMap[row.slotKey] = slot;
                            slotOrder.push(slot);
                        }
                        if (row.type === 'sunnah' && row.labelKey === 'sunnahBefore') {
                            slot.beforeNone = false;
                            slot.beforeDone = row.checked;
                            slot.beforeMissed = !row.checked;
                            slot.beforeLabel = self.resolveLabel('shortSunnahBefore') + ' · ' + row.rakaat;
                        } else if (row.type === 'sunnah' && row.labelKey === 'sunnahAfter') {
                            slot.afterNone = false;
                            slot.afterDone = row.checked;
                            slot.afterMissed = !row.checked;
                            slot.afterLabel = self.resolveLabel('shortSunnahAfter') + ' · ' + row.rakaat;
                        } else {
                            slot.fardLabel = self.resolveLabel(row.labelKey) + ' · ' + row.rakaat;
                            slot.fardDone = row.checked;
                            slot.fardMissed = !row.checked;
                        }
                    }

                    self.slots = slotOrder;
                    self.pageState = 'ready';
                } catch (e) {
                    self.reasonKey = 'timesUnavailable';
                    self.errorText = 'Rows error @' + step + ': ' + (e && e.message ? e.message : e);
                    self.pageState = 'error';
                }
            });
        });
    },

    goBack() {
        router.replace({ uri: 'pages/index/index' });
    },

    onSwipe(e) {
        if (e && e.direction === 'right') {
            this.goBack();
        }
    }
};
