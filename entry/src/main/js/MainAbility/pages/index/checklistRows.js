/**
 * Checklist Rows Assembly Module
 * 
 * Pure function helper that merges schedule, computed times, and daily state 
 * into a single array of render-ready Checklist Row objects.
 * Contract: Does not mutate inputs, has no side effects, and always returns 
 * rows in schedule order.
 */
// Formats a Date as "HH:MM" without String.prototype.padStart, which does not
// exist in the liteWearable JerryScript runtime.
function formatTimeText(date) {
  if (!date) {
    return '';
  }
  const h = date.getHours();
  const m = date.getMinutes();
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

// Plain object parameter (no destructuring): parameter destructuring is not
// supported by the liteWearable JerryScript runtime and fails on-device.
export function buildChecklistRows(input) {
  const rows = [];

  const schedule = input && input.schedule;
  if (!schedule || !Array.isArray(schedule)) {
    return rows;
  }

  const safeCheckedMap = (input && input.checkedMap) || {};
  const safeTimes = (input && input.times) || {};

  schedule.forEach(slot => {
    const slotKey = slot.key;
    const slotTime = safeTimes[slotKey] || null;

    if (slot.items && Array.isArray(slot.items)) {
      slot.items.forEach(item => {
        const time = item.type === 'fard' ? slotTime : null;
        rows.push({
          id: item.id,
          slotKey: slotKey,
          labelKey: item.labelKey,
          type: item.type,
          rakaat: item.rakaat,
          // Pre-formatted string: Date objects don't survive the lite UI data
          // bridge, and HML binding expressions can't call Date methods.
          timeText: formatTimeText(time),
          checked: !!safeCheckedMap[item.id]
        });
      });
    }
  });

  return rows;
}
