import { schedule, validateSchedule } from '../entry/src/main/js/MainAbility/common/prayerSchedule.js';

// 1. Initial validation
let errors = validateSchedule();
if (errors.length > 0) throw new Error(`Initial validation failed: ${errors.join(', ')}`);

// 2. Add a deliberately malformed entry
schedule[2].items.push({ id: 'asr-sunnah-after', type: 'invalid', rakaat: -1 }); // Missing labelKey, invalid type, invalid rakaat
errors = validateSchedule();
if (errors.length === 0) throw new Error('Validation failed to catch malformed entry');
console.log('Caught malformed entry errors:', errors);

// 3. Revert malformed
schedule[2].items.pop();

// 4. Add valid entry
schedule[2].items.push({ id: 'asr-sunnah-after', labelKey: 'sunnahAfter', type: 'sunnah', rakaat: 2 });
errors = validateSchedule();
if (errors.length > 0) throw new Error(`Validation failed on valid entry: ${errors.join(', ')}`);

// 5. Revert valid
schedule[2].items.pop();

console.log('US2 Validations passed');
