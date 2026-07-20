/**
 * Prayer Times Calculation Module
 * 
 * Computes prayer times using astronomical formulas.
 * 
 * Input `date` must be a valid JavaScript `Date` object representing the
 * calendar day for which to compute times. The module uses the year, month,
 * and day components (in UTC) of this Date object as the basis for the calculation.
 * Other components (hours, minutes) are ignored.
 * 
 * Algorithm source: Standard solar position calculation (PrayTimes.org compatible).
 */

export const CalculationMethod = {
  MWL: { fajrAngle: 18, ishaAngle: 17, asrShadowFactor: 1 },
  ISNA: { fajrAngle: 15, ishaAngle: 15, asrShadowFactor: 1 },
};

// --- Astronomical Helpers ---

// Convert a Date object to Julian Date
export function getJulianDate(date) {
  // Extract year, month, day in UTC to avoid local timezone issues for the nominal date
  let year = date.getUTCFullYear();
  let month = date.getUTCMonth() + 1;
  let day = date.getUTCDate();
  
  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  
  const A = Math.floor(year / 100);
  const B = 2 - A + Math.floor(A / 4);
  
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + B - 1524.5;
}

// Math helpers
export const D2R = Math.PI / 180.0;
export const R2D = 180.0 / Math.PI;

export function fixAngle(angle) {
  return fix(angle, 360.0);
}

export function fixHour(hour) {
  return fix(hour, 24.0);
}

export function fix(a, b) {
  a = a - b * (Math.floor(a / b));
  return (a < 0) ? a + b : a;
}

// Compute sun declination and equation of time
// d is number of days and fraction of days since Jan 1, 2000, 12:00 UT
// JD of Jan 1 2000 12:00 UT is 2451545.0
export function sunPosition(jd) {
  const d = jd - 2451545.0;
  
  // Mean anomaly of the sun
  const g = fixAngle(357.529 + 0.98560028 * d);
  
  // Mean longitude of the sun
  const q = fixAngle(280.459 + 0.98564736 * d);
  
  // Geocentric apparent ecliptic longitude of the sun (adjusted for aberration)
  const l = fixAngle(q + 1.915 * Math.sin(g * D2R) + 0.020 * Math.sin(2 * g * D2R));
  
  // Mean obliquity of the ecliptic
  // const e = 23.439 - 0.00000036 * d;
  
  // Declination of the sun
  const d_sin = Math.sin(23.439 * D2R) * Math.sin(l * D2R);
  const declination = Math.asin(d_sin) * R2D;
  
  // Right ascension of the sun
  const ra_num = Math.cos(23.439 * D2R) * Math.sin(l * D2R);
  const ra_den = Math.cos(l * D2R);
  let ra = Math.atan2(ra_num, ra_den) * R2D;
  ra = fixAngle(ra) / 15.0;
  
  // Equation of time (in hours)
  const eqTime = q / 15.0 - ra;
  
  return { declination, eqTime };
}

// Compute time difference for a given angle
// returns hours difference from solar noon, or null if the angle is never reached that day
export function hourAngle(angle, latitude, declination) {
  const num = -Math.sin(angle * D2R) - Math.sin(latitude * D2R) * Math.sin(declination * D2R);
  const den = Math.cos(latitude * D2R) * Math.cos(declination * D2R);
  const cos_ha = num / den;

  if (cos_ha > 1 || cos_ha < -1) {
    return null;
  }

  return Math.acos(cos_ha) * R2D / 15.0;
}

// Same as hourAngle, but clamps cos_ha into [-1, 1] instead of returning null.
// Used for sunset/Maghrib, which the contract guarantees is always a non-null Date;
// clamping caps the returned hour angle at the day's midnight-sun/polar-night boundary
// rather than reporting "unavailable" for a case that must always resolve.
function hourAngleClamped(angle, latitude, declination) {
  const num = -Math.sin(angle * D2R) - Math.sin(latitude * D2R) * Math.sin(declination * D2R);
  const den = Math.cos(latitude * D2R) * Math.cos(declination * D2R);
  const cos_ha = Math.min(1, Math.max(-1, num / den));
  return Math.acos(cos_ha) * R2D / 15.0;
}

export function asrAngle(shadowFactor, latitude, declination) {
  const diff = Math.abs(latitude - declination);
  const angle = Math.atan(1.0 / (shadowFactor + Math.tan(diff * D2R))) * R2D;
  return angle;
}

function createDate(baseDate, hoursOffset, timezoneOffset) {
  if (hoursOffset === null || isNaN(hoursOffset)) return null;
  const d = new Date(baseDate.getTime());
  // hoursOffset is local time (hours); convert to the UTC instant it represents.
  const utcHours = hoursOffset - timezoneOffset;
  const h = Math.floor(utcHours);
  const m = Math.floor((utcHours - h) * 60);
  const s = Math.floor(((utcHours - h) * 60 - m) * 60);
  d.setUTCHours(h, m, s, 0);
  return d;
}

// Plain object parameter (no destructuring): parameter destructuring is not
// supported by the liteWearable JerryScript runtime and fails on-device.
export function computeTimes(input) {
  const latitude = input && input.latitude;
  const longitude = input && input.longitude;
  const date = input && input.date;
  const timezoneOffset = input && input.timezoneOffset;
  const method = input && input.method;
  // Input validation
  if (typeof latitude !== 'number' || latitude < -90 || latitude > 90 || isNaN(latitude)) {
    throw new RangeError('Invalid latitude');
  }
  if (typeof longitude !== 'number' || longitude < -180 || longitude > 180 || isNaN(longitude)) {
    throw new RangeError('Invalid longitude');
  }
  if (!(date instanceof Date) || isNaN(date.getTime())) {
    throw new TypeError('Invalid date');
  }

  // Base UTC midnight for the requested date
  const baseDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  
  // Get calculation method
  const config = CalculationMethod[method] || CalculationMethod.MWL;
  
  // Astronomical values
  const jd = getJulianDate(baseDate);
  // Refined JD taking into account longitude to calculate around local noon
  const noon_jd = jd + (12 - longitude / 15.0) / 24.0;
  
  const sunPos = sunPosition(noon_jd);
  const declination = sunPos.declination;
  const eqTime = sunPos.eqTime;
  
  // Dhuhr
  // Dhuhr is at solar noon (12:00 local mean time minus equation of time)
  // local time of Dhuhr = 12 + timezoneOffset - longitude/15 - eqTime
  const dhuhrTime = 12 + timezoneOffset - (longitude / 15.0) - eqTime;
  
  // Maghrib (sunset, sun 0.833 degrees below horizon) — always non-null per contract
  const maghribHa = hourAngleClamped(0.833, latitude, declination);
  const maghribTime = dhuhrTime + maghribHa;


  // Fajr
  const fajrHa = hourAngle(config.fajrAngle, latitude, declination);
  const fajrTime = fajrHa !== null ? dhuhrTime - fajrHa : null;
  
  // Isha
  const ishaHa = hourAngle(config.ishaAngle, latitude, declination);
  const ishaTime = ishaHa !== null ? dhuhrTime + ishaHa : null;
  
  // Asr
  const asrA = asrAngle(config.asrShadowFactor, latitude, declination);
  const asrHa = hourAngle(-asrA, latitude, declination);
  const asrTime = asrHa !== null ? dhuhrTime + asrHa : null;

  return {
    fajr: createDate(baseDate, fajrTime, timezoneOffset),
    dhuhr: createDate(baseDate, dhuhrTime, timezoneOffset),
    asr: createDate(baseDate, asrTime, timezoneOffset),
    maghrib: createDate(baseDate, maghribTime, timezoneOffset),
    isha: createDate(baseDate, ishaTime, timezoneOffset)
  };
}
