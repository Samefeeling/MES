// Is this device's clock right? Every shift date, half-hour and "now" on the
// sheet comes from it: an iPad an hour out, or on another time zone, files its
// entries under the wrong half-hour or the wrong shift, and nothing else in
// the app would ever say so. SharePoint's answers carry the server's time in
// their Date header, which is what the clock is held against.

/** The plant: dates and shifts are its local time. */
export const PLANT_TIME_ZONE = 'Australia/Sydney';
/** Further out than this is worth telling somebody about. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;

let skewMs: number | null = null;

/** Hold the clock against one answer's Date header. */
export function noteServerDate(header: string | null | undefined, now: number = Date.now()): void {
  const at = header ? Date.parse(header) : NaN;
  if (Number.isFinite(at)) skewMs = now - at;
}

/** This device's clock minus the server's, ms; null until something answered. */
export const clockSkewMs = (): number | null => skewMs;

export function _resetClockForTests(): void {
  skewMs = null;
}

/** Minutes east of UTC that `zone` is on at `at`. */
export function zoneOffsetMin(zone: string, at: Date): number | null {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value;
    const m = /GMT(?:([+-])(\d{2}):?(\d{2})?)?/.exec(part ?? '');
    if (!m) return null;
    return m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  } catch {
    return null;
  }
}

/** What is wrong with this device's clock, in a sentence; '' when nothing is. */
export function clockProblem(
  now: Date = new Date(),
  skew: number | null = skewMs,
  deviceOffsetMin: number = -now.getTimezoneOffset(),
): string {
  if (skew != null && Math.abs(skew) > CLOCK_TOLERANCE_MS) {
    const min = Math.round(Math.abs(skew) / 60_000);
    const by = min >= 120 ? `${Math.round(min / 60)} hours` : `${min} minutes`;
    return `This device's clock is ${by} ${skew > 0 ? 'fast' : 'slow'}`;
  }
  const plant = zoneOffsetMin(PLANT_TIME_ZONE, now);
  if (plant != null && plant !== deviceOffsetMin) {
    const h = (deviceOffsetMin - plant) / 60;
    return `This device is on another time zone (${h > 0 ? '+' : '−'}${Math.abs(h)} h from the plant)`;
  }
  return '';
}
