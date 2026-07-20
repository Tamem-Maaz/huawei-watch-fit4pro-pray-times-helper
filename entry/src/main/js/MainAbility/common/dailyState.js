// dailyState.js

/**
 * dailyState.js
 *
 * Manages the checklist's daily checked/unchecked state.
 * Storage key: 'daily_state_v1'.
 * Rule: Corrupt data (unparsable, missing date, invalid shape) is treated as "nothing saved"
 * and falls back to a fresh state for today. A storage read/write failure is treated the
 * same way for reads (contract guarantees getTodayState() never throws/errors out).
 *
 * Callback-based throughout (callback(error, result)) - this runtime has no
 * Promise/async-await support, see storageAdapter.js for details.
 */

import { getItem as adapterGetItem, setItem as adapterSetItem } from './storageAdapter.js';
const defaultAdapter = { getItem: adapterGetItem, setItem: adapterSetItem };

const STORAGE_KEY_DAILY_STATE = 'daily_state_v1';

// SUSPECTED @system.storage value-length cap (~128 chars) on this
// liteWearable: storing the checked map keyed by full item ids
// ({"date":"2026-07-19","checked":{"dhuhr-sunnah-before":true,...}}) crossed
// ~128 chars at exactly the 5th checked item, and from that point every
// storage.set failed - observed on-device as "only the first 4 items I ever
// check work, later checks do nothing" (the set failure surfaced as
// toggleItem's error, which the UI silently dropped). Fix: persist each item
// as a fixed 2-char code so the whole value stays under ~50 chars even with
// every item checked. The in-memory/public API shape is unchanged (full-id
// keyed `checked` map); only the stored form is compact.
const ID_CODES = {
  'fajr-sunnah-before': 'fb',
  'fajr-fard': 'ff',
  'dhuhr-sunnah-before': 'db',
  'dhuhr-fard': 'df',
  'dhuhr-sunnah-after': 'da',
  'asr-fard': 'af',
  'maghrib-fard': 'mf',
  'maghrib-sunnah-after': 'ma',
  'isha-fard': 'if',
  'isha-sunnah-after': 'ia'
};

const CODE_IDS = {};
const idList = Object.keys(ID_CODES);
for (let i = 0; i < idList.length; i++) {
  CODE_IDS[ID_CODES[idList[i]]] = idList[i];
}

/**
 * Full-id checked map -> concatenated 2-char codes ("fbffdb").
 * Ids without a code (unknown/future items) are dropped from persistence
 * rather than risking an oversized value.
 */
export function compactChecked(checkedMap) {
  let out = '';
  const ids = Object.keys(checkedMap || {});
  for (let i = 0; i < ids.length; i++) {
    if (checkedMap[ids[i]] === true && ID_CODES[ids[i]]) {
      out += ID_CODES[ids[i]];
    }
  }
  return out;
}

/**
 * Concatenated 2-char codes -> full-id checked map. Unknown codes are skipped.
 */
export function expandChecked(codeStr) {
  const map = {};
  if (typeof codeStr !== 'string') {
    return map;
  }
  for (let i = 0; i + 1 < codeStr.length; i += 2) {
    const id = CODE_IDS[codeStr.slice(i, i + 2)];
    if (id) {
      map[id] = true;
    }
  }
  return map;
}

/**
 * Returns today's date as a local YYYY-MM-DD string.
 */
export function todayDateString() {
  const d = new Date();
  const year = d.getFullYear();
  // Manual zero-pad: String.prototype.padStart (ES2017) does not exist in the
  // liteWearable JerryScript runtime and throws a TypeError on-device.
  const month = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  const day = (d.getDate() < 10 ? '0' : '') + d.getDate();
  return `${year}-${month}-${day}`;
}

/**
 * Pure function: takes the raw stored value and today's date string,
 * returns the state to use (either the valid stored state or a fresh state).
 */
export function processDailyState(storedValue, todayStr) {
  const freshState = { date: todayStr, checked: {} };

  if (!storedValue || typeof storedValue !== 'object') {
    return freshState;
  }

  // Compact stored shape: { d: 'YYYY-MM-DD', c: 'fbff...' } (see ID_CODES).
  if (typeof storedValue.d === 'string') {
    if (storedValue.d !== todayStr) {
      return freshState;
    }
    return { date: storedValue.d, checked: expandChecked(storedValue.c) };
  }

  // Legacy full shape { date, checked } - still readable so an already-running
  // day isn't wiped by the upgrade; all writes use the compact shape.
  if (!storedValue.date || typeof storedValue.date !== 'string') {
    return freshState;
  }

  if (!storedValue.checked || typeof storedValue.checked !== 'object') {
    return freshState;
  }

  if (storedValue.date !== todayStr) {
    return freshState;
  }

  return storedValue;
}

/**
 * Factory so tests can inject an in-memory adapter instead of the real
 * @system.storage-backed one. The default export below uses the real adapter.
 */
export function createDailyState(adapter) {
  function getTodayState(callback) {
    adapter.getItem(STORAGE_KEY_DAILY_STATE, (err, storedValue) => {
      // Storage read failure (missing key, transport error, etc.) is treated
      // the same as "nothing saved" — getTodayState() never errors out (FR-009).
      const todayStr = todayDateString();
      callback(processDailyState(err ? null : storedValue, todayStr));
    });
  }

  // Persist in the compact { d, c } shape - keeps the stored value under
  // ~50 chars no matter how many items are checked (see ID_CODES note).
  function persistState(currentState, callback) {
    adapter.setItem(
      STORAGE_KEY_DAILY_STATE,
      { d: currentState.date, c: compactChecked(currentState.checked) },
      callback
    );
  }

  function setItemChecked(itemId, isChecked, callback) {
    getTodayState((currentState) => {
      currentState.checked[itemId] = isChecked;
      persistState(currentState, (err) => {
        if (callback) callback(err);
      });
    });
  }

  function toggleItem(itemId, callback) {
    getTodayState((currentState) => {
      const currentValue = currentState.checked[itemId] === true;
      const newValue = !currentValue;
      currentState.checked[itemId] = newValue;
      persistState(currentState, (err) => {
        callback(err, newValue);
      });
    });
  }

  return { getTodayState, setItemChecked, toggleItem };
}

const defaultInstance = createDailyState(defaultAdapter);

export const getTodayState = defaultInstance.getTodayState;
export const setItemChecked = defaultInstance.setItemChecked;
export const toggleItem = defaultInstance.toggleItem;
