/**
 * Location Resolution Module
 *
 * Resolves the user's location by first attempting live @system.geolocation,
 * and falling back to a persisted manual fallback location if live location
 * is unavailable or fails, and finally to a hardcoded default if no fallback
 * has ever been configured. The fallback location is stored under the
 * 'fallback_location_v1' key.
 *
 * Callback-based throughout (callback(location)) - this runtime has no
 * Promise/async-await support, see storageAdapter.js for details. Live
 * geolocation itself is genuinely callback-based on-device (@system.geolocation),
 * so this was never actually the blocker - our old Promise wrapper was.
 */
import defaultGeolocation from '@system.geolocation';
import { getItem, setItem } from './storageAdapter.js';

const STORAGE_KEY_FALLBACK_LOCATION = 'fallback_location_v1';
const LIVE_GEOLOCATION_ENABLED = true;

// Used only when neither live geolocation nor a configured fallback is
// available, so the app always has something usable to show instead of
// an immediate "location needed" error.
const DEFAULT_LOCATION = { latitude: 41.0082, longitude: 28.9784, timezoneOffset: 3 }; // Istanbul

export function createLocationModule(geolocationAdapter = defaultGeolocation) {
  /**
   * PROGRESSIVE resolution - the callback fires up to TWICE:
   *
   * 1. Immediately, with the persisted fallback (or DEFAULT_LOCATION) and
   *    liveError:'searching', so the UI can render without waiting for GPS.
   * 2. Later, with either the live fix (source:'live') once GNSS delivers,
   *    or the same fallback again carrying the real failure code.
   *
   * A GNSS cold start on this watch routinely needs longer than a few
   * seconds: the old single-shot version used timeout:5000 and EVERY live
   * attempt died with code 800, which the official @system.geolocation
   * reference defines as "operation timed out due to poor network condition
   * or GNSS unavailability" (the API's own default timeout is 30000ms).
   * Never errors out, and never calls back with null.
   * @param {(location: { latitude: number, longitude: number, timezoneOffset: number, source: string, liveError?: * }) => void} callback
   */
  function resolveLocation(callback) {
    if (!LIVE_GEOLOCATION_ENABLED) {
      getFallbackOrDefault(callback);
      return;
    }

    // Settle-once guard for the live leg: success/fail/watchdog, whichever
    // comes first, delivers the second (final) answer. The watchdog exists
    // because getLocation's callbacks can simply never fire on this engine
    // (silent swallowed errors, docs/LITEWEARABLE_NOTES.md #2).
    let liveDone = false;

    // Fast first answer; suppressed in the (unlikely) case a live fix
    // already landed before the storage read finished.
    getFallbackOrDefault((loc) => {
      if (!liveDone) {
        callback(loc);
      }
    }, 'searching');

    const settleLive = (loc) => {
      if (liveDone) {
        return;
      }
      liveDone = true;
      callback(loc);
    };
    setTimeout(() => {
      if (liveDone) {
        return;
      }
      getFallbackOrDefault(settleLive, 'watchdog');
    }, 35000);

    try {
      geolocationAdapter.getLocation({
        timeout: 30000,
        success: (data) => {
          // A "successful" fix with non-numeric coordinates is treated as a
          // failure - never let garbage flow into computeTimes as if it were
          // a real live location.
          if (!data || typeof data.latitude !== 'number' || typeof data.longitude !== 'number' ||
            isNaN(data.latitude) || isNaN(data.longitude)) {
            getFallbackOrDefault(settleLive, 'bad-data');
            return;
          }
          // getTimezoneOffset() returns minutes behind UTC (negative for zones ahead
          // of UTC); computeTimes() expects hours ahead of UTC, hence the /-60.
          const timezoneOffset = data.timezoneOffset !== undefined ? data.timezoneOffset : (-new Date().getTimezoneOffset() / 60);
          const live = {
            latitude: data.latitude,
            longitude: data.longitude,
            timezoneOffset: timezoneOffset,
            source: 'live'
          };
          // Persist every good live fix as the fallback (fire-and-forget):
          // future GPS failures then reuse the user's last real location
          // instead of the hardcoded DEFAULT_LOCATION.
          setFallbackLocation(live, () => {});
          settleLive(live);
        },
        // 601 permission rejected; 602 permission not declared;
        // 800 timed out (poor network/GNSS); 801 location disabled;
        // 802 previous call still pending.
        fail: (data, code) => getFallbackOrDefault(settleLive, code),
        complete: () => {}
      });
    } catch (e) {
      getFallbackOrDefault(settleLive, 'exception');
    }
  }

  function getFallbackOrDefault(callback, liveErrorCode) {
    getFallbackLocation((fallback) => {
      const loc = fallback || DEFAULT_LOCATION;
      callback({
        latitude: loc.latitude,
        longitude: loc.longitude,
        timezoneOffset: loc.timezoneOffset,
        source: fallback ? 'fallback' : 'default',
        liveError: liveErrorCode
      });
    });
  }

  /**
   * Internal helper to read the fallback location.
   * @param {(location: object | null) => void} callback
   */
  function getFallbackLocation(callback) {
    getItem(STORAGE_KEY_FALLBACK_LOCATION, (err, storedValue) => {
      if (err || !storedValue || typeof storedValue !== 'object' ||
        typeof storedValue.latitude !== 'number' || typeof storedValue.longitude !== 'number') {
        callback(null);
        return;
      }
      callback(storedValue);
    });
  }

  /**
   * Persists the given values as the fallback location.
   */
  // Plain object parameter (no destructuring): parameter destructuring is not
  // supported by the liteWearable JerryScript runtime and fails on-device.
  function setFallbackLocation(input, callback) {
    const latitude = input && input.latitude;
    const longitude = input && input.longitude;
    const timezoneOffset = input && input.timezoneOffset;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      if (callback) callback(new Error('Invalid latitude/longitude'));
      return;
    }

    const config = {
      latitude: latitude,
      longitude: longitude,
      timezoneOffset: typeof timezoneOffset === 'number' ? timezoneOffset : (-new Date().getTimezoneOffset() / 60)
    };

    setItem(STORAGE_KEY_FALLBACK_LOCATION, config, (err) => {
      if (callback) callback(err);
    });
  }

  return { resolveLocation, setFallbackLocation, getFallbackLocation };
}

// Export the default singleton instances for app use
const defaultModule = createLocationModule();
export const resolveLocation = defaultModule.resolveLocation;
export const setFallbackLocation = defaultModule.setFallbackLocation;
