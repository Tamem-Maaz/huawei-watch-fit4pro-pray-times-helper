import storage from '@system.storage';

/**
 * Thin wrapper over @system.storage to isolate the device API.
 *
 * This liteWearable JS-FA runtime has no Promise/async-await support (confirmed
 * via the bundled SDK's lite global.d.ts - only setTimeout/setInterval are
 * declared as globals). Every @system.storage call is plain callback-based
 * (success/fail/complete), so this module is deliberately Node-style
 * callback-based too: callback(error, result). Do NOT wrap these in Promises
 * or call them with async/await - that was the actual root cause of every
 * on-device hang investigated so far.
 */

export function getItem(key, callback) {
  storage.get({
    key: key,
    success: (data) => {
      if (!data) {
        callback(null, null);
        return;
      }
      try {
        callback(null, JSON.parse(data));
      } catch (e) {
        callback(null, data); // If not JSON, return raw (fallback)
      }
    },
    fail: (data, code) => callback(new Error(`Storage get failed: ${code}`)),
    complete: () => {}
  });
}

export function setItem(key, value, callback) {
  const stringValue = typeof value === 'string' ? value : JSON.stringify(value);
  storage.set({
    key: key,
    value: stringValue,
    success: () => callback(null),
    fail: (data, code) => callback(new Error(`Storage set failed: ${code}`)),
    complete: () => {}
  });
}

export function deleteItem(key, callback) {
  storage.delete({
    key: key,
    success: () => callback(null),
    fail: (data, code) => callback(new Error(`Storage delete failed: ${code}`)),
    complete: () => {}
  });
}

// Clears all keys in @system.storage. Intended for test setup/teardown so each
// test starts from a known-empty store; not used by app runtime code.
export function clearStorage(callback) {
  storage.clear({
    success: () => callback(null),
    fail: (data, code) => callback(new Error(`Storage clear failed: ${code}`)),
    complete: () => {}
  });
}
