import { afterEach, describe, expect, it } from 'vitest';
import { _resetClockForTests, clockProblem, clockSkewMs, noteServerDate, zoneOffsetMin } from '../src/core/clock';

afterEach(_resetClockForTests);

describe('the device clock', () => {
  const summer = new Date('2026-12-01T00:00:00Z');
  const winter = new Date('2026-07-01T00:00:00Z');

  it('follows daylight saving at the plant', () => {
    expect(zoneOffsetMin('Australia/Sydney', summer)).toBe(660);
    expect(zoneOffsetMin('Australia/Sydney', winter)).toBe(600);
    expect(zoneOffsetMin('UTC', winter)).toBe(0);
    expect(zoneOffsetMin('No/Where', winter)).toBeNull();
  });

  it('is held against the server Date header', () => {
    noteServerDate('Tue, 01 Dec 2026 00:00:00 GMT', summer.getTime() + 90_000);
    expect(clockSkewMs()).toBe(90_000);
    noteServerDate(null);
    noteServerDate('rubbish');
    expect(clockSkewMs()).toBe(90_000);
  });

  it('says what is wrong, and nothing within five minutes', () => {
    expect(clockProblem(summer, 4 * 60_000, 660)).toBe('');
    expect(clockProblem(summer, null, 660)).toBe('');
    expect(clockProblem(summer, 12 * 60_000, 660)).toBe("This device's clock is 12 minutes fast");
    expect(clockProblem(summer, -3 * 3600_000, 660)).toBe("This device's clock is 3 hours slow");
    // Brisbane: the same time in winter, an hour out all summer.
    expect(clockProblem(summer, 0, 600)).toBe('This device is on another time zone (−1 h from the plant)');
    expect(clockProblem(winter, 0, 600)).toBe('');
  });
});
