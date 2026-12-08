// Air temperature and humidity at the plant now, from Open-Meteo (free, no
// key, no cookies sent). Stamped on every SOC event so settings can later be
// compared with the weather; the cooling-tower water temperatures join them
// once that project logs them.
import type { SocWeather } from '../core/soc';
import { dewPoint } from '../core/soc';

/** Resero Minto, NSW. */
export const PLANT = { latitude: -34.03, longitude: 150.85 };

export function openMeteoUrl(at = PLANT): string {
  return (
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${at.latitude}&longitude=${at.longitude}` +
    '&current=temperature_2m,relative_humidity_2m,dew_point_2m&timezone=Australia%2FSydney'
  );
}

/** Open-Meteo's answer → SocWeather; null when it holds no current values. */
export function parseOpenMeteo(body: unknown): SocWeather | null {
  const cur = (body as { current?: Record<string, unknown> } | null)?.current;
  if (!cur) return null;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const t = num(cur.temperature_2m);
  const rh = num(cur.relative_humidity_2m);
  if (t === null && rh === null) return null;
  return {
    airTemp: t,
    rh,
    dewPoint: num(cur.dew_point_2m) ?? dewPoint(t, rh),
    at: typeof cur.time === 'string' ? cur.time : new Date().toISOString(),
    source: 'open-meteo',
  };
}

let cache: { at: number; value: SocWeather | null } | null = null;

/** The weather now, cached ten minutes; null when the site cannot be
 *  reached (offline, or blocked by the page's security policy). */
export async function weatherNow(fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<SocWeather | null> {
  if (cache && now - cache.at < 10 * 60_000) return cache.value;
  try {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 6000) : null;
    const res = await fetchImpl(openMeteoUrl(), { signal: ctl?.signal, credentials: 'omit' });
    if (timer) clearTimeout(timer);
    const value = res.ok ? parseOpenMeteo(await res.json()) : null;
    cache = { at: now, value };
    return value;
  } catch {
    return null;
  }
}
