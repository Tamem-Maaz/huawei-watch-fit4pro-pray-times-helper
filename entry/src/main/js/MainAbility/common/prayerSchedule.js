/**
 * Prayer Schedule Data Model
 * 
 * Canonical static data source describing the five daily prayers.
 * Yields items with stable IDs, rakaat counts, and i18n label references.
 */
export const schedule = [
  {
    key: 'fajr',
    nameKey: 'prayerFajr',
    order: 1,
    items: [
      { id: 'fajr-sunnah-before', labelKey: 'sunnahBefore', type: 'sunnah', rakaat: 2 },
      { id: 'fajr-fard', labelKey: 'prayerFajr', type: 'fard', rakaat: 2 }
    ]
  },
  {
    key: 'dhuhr',
    nameKey: 'prayerDhuhr',
    order: 2,
    items: [
      { id: 'dhuhr-sunnah-before', labelKey: 'sunnahBefore', type: 'sunnah', rakaat: 4 },
      { id: 'dhuhr-fard', labelKey: 'prayerDhuhr', type: 'fard', rakaat: 4 },
      { id: 'dhuhr-sunnah-after', labelKey: 'sunnahAfter', type: 'sunnah', rakaat: 2 }
    ]
  },
  {
    key: 'asr',
    nameKey: 'prayerAsr',
    order: 3,
    items: [
      { id: 'asr-fard', labelKey: 'prayerAsr', type: 'fard', rakaat: 4 }
    ]
  },
  {
    key: 'maghrib',
    nameKey: 'prayerMaghrib',
    order: 4,
    items: [
      { id: 'maghrib-fard', labelKey: 'prayerMaghrib', type: 'fard', rakaat: 3 },
      { id: 'maghrib-sunnah-after', labelKey: 'sunnahAfter', type: 'sunnah', rakaat: 2 }
    ]
  },
  {
    key: 'isha',
    nameKey: 'prayerIsha',
    order: 5,
    items: [
      { id: 'isha-fard', labelKey: 'prayerIsha', type: 'fard', rakaat: 4 },
      { id: 'isha-sunnah-after', labelKey: 'sunnahAfter', type: 'sunnah', rakaat: 2 }
    ]
  }
];

export function getSchedule() {
  return schedule;
}

export function getSlot(key) {
  return schedule.find(slot => slot.key === key);
}

export function getItemById(id) {
  let found;
  schedule.forEach(slot => {
    if (found) return;
    const item = slot.items.find(i => i.id === id);
    if (item) {
      found = item;
    }
  });
  return found;
}

function isPositiveInteger(value) {
  return typeof value === 'number' && isFinite(value) && Math.floor(value) === value && value > 0;
}

export function validateSchedule() {
  const errors = [];
  const expectedKeys = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

  if (schedule.length !== 5) errors.push('Schedule must have exactly 5 slots');

  const seenIds = {};

  schedule.forEach((slot, idx) => {
    if (slot.key !== expectedKeys[idx]) {
      errors.push(`Slot ${idx} must be ${expectedKeys[idx]}`);
    }

    let fardCount = 0;
    slot.items.forEach(item => {
      if (!item.id) errors.push(`Item missing id in slot ${slot.key}`);
      else {
        if (seenIds[item.id]) errors.push(`Duplicate id: ${item.id}`);
        seenIds[item.id] = true;
      }

      if (!item.labelKey) errors.push(`Item ${item.id} missing labelKey`);
      if (item.type !== 'fard' && item.type !== 'sunnah') errors.push(`Item ${item.id} has invalid type: ${item.type}`);
      if (item.type === 'fard') fardCount++;

      if (!isPositiveInteger(item.rakaat)) errors.push(`Item ${item.id} has invalid rakaat: ${item.rakaat}`);
    });

    if (fardCount !== 1) errors.push(`Slot ${slot.key} has ${fardCount} fard items, expected exactly 1`);
  });

  return errors;
}

export default {
  schedule,
  getSchedule,
  getSlot,
  getItemById,
  validateSchedule
};
