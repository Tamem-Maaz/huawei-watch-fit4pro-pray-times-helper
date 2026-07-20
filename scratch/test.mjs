import fs from 'fs';
import { getSchedule, getSlot, getItemById } from '../entry/src/main/js/MainAbility/common/prayerSchedule.js';

const enUs = JSON.parse(fs.readFileSync('./entry/src/main/js/MainAbility/i18n/en-US.json', 'utf8'));
const ar = JSON.parse(fs.readFileSync('./entry/src/main/js/MainAbility/i18n/ar.json', 'utf8'));

const schedule = getSchedule();

// 1. Slot order
const expectedKeys = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const keys = schedule.map(s => s.key);
if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) throw new Error('Slot order mismatch');

// 2. Within-slot item order (sunnah -> fard -> sunnah)
// 3. One fard per slot
for (const slot of schedule) {
  const fards = slot.items.filter(i => i.type === 'fard');
  if (fards.length !== 1) throw new Error(`Slot ${slot.key} has ${fards.length} fards`);
  
  const fardIndex = slot.items.findIndex(i => i.type === 'fard');
  for (let i = 0; i < fardIndex; i++) {
    if (!slot.items[i].id.includes('sunnah-before')) throw new Error(`Before fard should be sunnah-before: ${slot.items[i].id}`);
  }
  for (let i = fardIndex + 1; i < slot.items.length; i++) {
    if (!slot.items[i].id.includes('sunnah-after')) throw new Error(`After fard should be sunnah-after: ${slot.items[i].id}`);
  }
}

// 4. Id stability & uniqueness
const allIds = schedule.flatMap(s => s.items.map(i => i.id));
const uniqueIds = new Set(allIds);
if (allIds.length !== uniqueIds.size) throw new Error('Duplicate IDs found');

// 5. Counts (fajr 2, dhuhr 3, asr 1, maghrib 2, isha 2)
const counts = { fajr: 2, dhuhr: 3, asr: 1, maghrib: 2, isha: 2 };
for (const slot of schedule) {
  if (slot.items.length !== counts[slot.key]) throw new Error(`Slot ${slot.key} has wrong count`);
}

// 6. Rakaat present
for (const id of allIds) {
  const item = getItemById(id);
  if (!Number.isInteger(item.rakaat) || item.rakaat <= 0) throw new Error(`Item ${id} invalid rakaat`);
}

// 7. Label resolution
const allNameKeys = schedule.map(s => s.nameKey);
const allLabelKeys = schedule.flatMap(s => s.items.map(i => i.labelKey));
const keysToCheck = [...new Set([...allNameKeys, ...allLabelKeys, 'rakaat'])];

for (const k of keysToCheck) {
  if (!enUs.strings[k]) throw new Error(`Missing key ${k} in en-US`);
  if (!ar.strings[k]) throw new Error(`Missing key ${k} in ar`);
}

// 9. Asr edge case
const asrSlot = getSlot('asr');
if (asrSlot.items.length !== 1 || asrSlot.items[0].type !== 'fard') throw new Error('Asr edge case failed');

console.log('All validations passed');
