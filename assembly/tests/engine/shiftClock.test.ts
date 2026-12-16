/**
 * Work laid onto the clock. See `engine/assembly/shift` for why the two are
 * not the same measure.
 */

import { describe, it, expect } from 'vitest';
import {
  BREAKS,
  PRODUCTIVE_MINUTES,
  SHIFT_CLOSE_MINUTE,
  SHIFT_OPEN_MINUTE,
  SHIFT_SPAN_MINUTES,
  WORK_SEGMENTS,
  bookedLabourHours,
  breakAt,
  clockAtWorkMinutes,
  nextWorkingMoment,
  shiftClockAt,
  shiftColumnFraction,
  shiftStartAt,
  workFractionAt,
  workMinutesAtClock,
  workedMinutesBetween,
} from '@/engine/assembly/shift';
import { PRODUCTIVE_HOURS_PER_PERSON } from '@/domain/assembly';
import { formatTime } from '@/lib/time';

/** Thursday 10 Sep 2026. */
const DAY = new Date(2026, 8, 10);
const on = (hour: number, minute = 0) => new Date(2026, 8, 10, hour, minute);
/** Minutes past midnight, as the module counts them. */
const at = (hour: number, minute = 0) => hour * 60 + minute;

describe('the shape of the day', () => {
  it('is 07:00 to 15:30', () => {
    expect(SHIFT_OPEN_MINUTE).toBe(at(7));
    expect(SHIFT_CLOSE_MINUTE).toBe(at(15, 30));
    expect(SHIFT_SPAN_MINUTES).toBe(510);
  });

  it('breaks for lunch only: tea breaks are working time (12/2026)', () => {
    expect(BREAKS.map((b) => [b.from, b.to])).toEqual([[at(12), at(12, 30)]]);
  });

  it('leaves two stretches of work with nothing listed twice', () => {
    expect(WORK_SEGMENTS.map((s) => [s.from, s.to])).toEqual([
      [at(7), at(12)],
      [at(12, 30), at(15, 30)],
    ]);
  });

  /*
   * The load-bearing one. Every duration on this board divides an order's
   * standard hours by PRODUCTIVE_HOURS_PER_PERSON, and every bar is drawn from
   * the clock. Move a break without this holding and the board plans to a
   * different day than it draws.
   */
  it('and they add up to the 8 hours the rest of the board plans with', () => {
    expect(PRODUCTIVE_MINUTES).toBe(480);
    expect(PRODUCTIVE_MINUTES).toBe(PRODUCTIVE_HOURS_PER_PERSON * 60);
  });
});

describe('what time it is after so much work', () => {
  const clock = (worked: number) => {
    const m = clockAtWorkMinutes(worked);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };

  it('starts at 07:00', () => expect(clock(0)).toBe('07:00'));

  it('runs straight through the morning: tea is working time', () => {
    expect(clock(60)).toBe('08:00');
    expect(clock(120)).toBe('09:00');
    expect(clock(135)).toBe('09:15');
  });

  it('steps over lunch rather than through it', () => {
    // 07:00–12:00 is 300 minutes of work, ending at noon; the next minute is after lunch.
    expect(clock(300)).toBe('12:00');
    expect(clock(301)).toBe('12:31');
  });

  it('ends the day at 15:30', () => {
    expect(clock(PRODUCTIVE_MINUTES)).toBe('15:30');
    // Nothing can be worked past the end of the shift.
    expect(clock(PRODUCTIVE_MINUTES + 90)).toBe('15:30');
  });

  it('and refuses to run backwards out of the morning', () => {
    expect(clock(-30)).toBe('07:00');
  });
});

describe('how much work an instant has behind it', () => {
  it('is nothing before the crew clock on', () => {
    expect(workMinutesAtClock(at(6))).toBe(0);
    expect(workMinutesAtClock(at(7))).toBe(0);
  });

  it('counts only the stretches they were on the job', () => {
    expect(workMinutesAtClock(at(9))).toBe(120);
    expect(workMinutesAtClock(at(12))).toBe(300);
    // Lunch buys no capacity.
    expect(workMinutesAtClock(at(12, 10))).toBe(300);
    expect(workMinutesAtClock(at(12, 30))).toBe(300);
    expect(workMinutesAtClock(at(13))).toBe(330);
  });

  it('is a full day by the time the shift closes', () => {
    expect(workMinutesAtClock(at(15, 30))).toBe(PRODUCTIVE_MINUTES);
    expect(workMinutesAtClock(at(23))).toBe(PRODUCTIVE_MINUTES);
  });

  it('and is the exact inverse of the clock, break for break', () => {
    for (let worked = 0; worked <= PRODUCTIVE_MINUTES; worked += 5) {
      expect(workMinutesAtClock(clockAtWorkMinutes(worked)), `${worked} min`)
        .toBe(worked);
    }
  });
});

describe('a day plan turned into a time', () => {
  it('reads off a fraction of the shift the way the planner writes one', () => {
    expect(formatTime(shiftClockAt(DAY, 0))).toBe(formatTime(on(7)));
    // Half a day's work is 240 minutes: 07:00 to 11:00, all before lunch.
    expect(formatTime(shiftClockAt(DAY, 0.5))).toBe(formatTime(on(11)));
    expect(formatTime(shiftClockAt(DAY, 1))).toBe(formatTime(on(15, 30)));
  });

  it('and comes back as the same fraction', () => {
    for (const fraction of [0, 0.1, 0.25, 0.4, 0.6, 0.8, 1]) {
      expect(workFractionAt(shiftClockAt(DAY, fraction)), `${fraction}`)
        .toBeCloseTo(fraction, 2);
    }
  });

  it('gives a moment in a break the work before it and no more', () => {
    expect(workFractionAt(on(12, 20))).toBeCloseTo(300 / PRODUCTIVE_MINUTES, 6);
  });
});

describe('where that lands in the column', () => {
  it('is 0 when the crew clock on and 1 when they leave', () => {
    expect(shiftColumnFraction(on(7))).toBe(0);
    expect(shiftColumnFraction(on(15, 30))).toBe(1);
  });

  it('pins to the edges rather than wandering into the night', () => {
    expect(shiftColumnFraction(on(3))).toBe(0);
    expect(shiftColumnFraction(on(22))).toBe(1);
  });

  /*
   * The measure is the shift as the floor stands in it, not the work in it: an
   * order that stops for lunch still occupies the half hour lunch takes, so
   * the two bars either side of it do not close up over a break nobody worked.
   */
  it('keeps the width a break takes', () => {
    expect(shiftColumnFraction(on(12))).toBeCloseTo(300 / 510, 6);
    expect(shiftColumnFraction(on(12, 30))).toBeCloseTo(330 / 510, 6);
  });

  it('runs the work to the end of the column', () => {
    // Work ends at 15:30, where the column does.
    expect(shiftColumnFraction(on(15, 15))).toBeCloseTo(495 / 510, 6);
    expect(workFractionAt(on(15, 30))).toBe(1);
  });
});

describe('naming the break a bar is sitting in', () => {
  it('names the one covering the moment', () => {
    expect(breakAt(on(12, 29))?.name).toBe('Lunch');
    // Tea breaks are working time.
    expect(breakAt(on(9, 5))).toBeNull();
    expect(breakAt(on(15, 20))).toBeNull();
  });

  it('and nothing while they are working', () => {
    expect(breakAt(on(8))).toBeNull();
    // The moment a break ends they are back on the job.
    expect(breakAt(on(12, 30))).toBeNull();
  });
});

/**
 * The same fraction, asked the other way round.
 *
 * A capacity measure cannot tell the moment they put their tools down from the
 * moment they pick them up again, and on a break boundary those are half an
 * hour apart. Ends ask when work reached the fraction; starts ask when it
 * resumes there.
 */
describe('when work can start again', () => {
  it('is the moment itself while they are on the job', () => {
    expect(nextWorkingMoment(on(10, 30))).toEqual(on(10, 30));
  });

  it('is the end of the break they are standing in', () => {
    expect(nextWorkingMoment(on(12, 11))).toEqual(on(12, 30));
  });

  it('is seven in the morning before anybody is in', () => {
    expect(nextWorkingMoment(on(4))).toEqual(on(7));
    expect(nextWorkingMoment(on(7))).toEqual(on(7));
  });

  it('is the end of the day once the day is over', () => {
    expect(nextWorkingMoment(on(15, 40))).toEqual(on(15, 30));
    expect(nextWorkingMoment(on(20))).toEqual(on(15, 30));
  });

  it('parts from the finishing time on a break boundary and nowhere else', () => {
    // Five hours in: they stop at 12:00, and the next order has 12:30.
    expect(formatTime(shiftClockAt(DAY, 300 / PRODUCTIVE_MINUTES))).toBe(formatTime(on(12)));
    expect(formatTime(shiftStartAt(DAY, 300 / PRODUCTIVE_MINUTES))).toBe(formatTime(on(12, 30)));
    // Mid-stretch the two are the same moment, which is what a hand-over is.
    expect(shiftStartAt(DAY, 0.5)).toEqual(shiftClockAt(DAY, 0.5));
  });
});

/**
 * The hours a shift's entry books, which is what Efficiency is divided by.
 *
 * Not an allowance: `crewSize × 8` is what the crew could have given the
 * order and this is what it took, so an order picked up for the last two hours
 * of the day books two hours a head and not a full shift.
 */
describe('the labour hours a booking consumes', () => {
  const NEXT_DAY = new Date(2026, 8, 11);

  it('runs from Start production to Save entry, times the crew', () => {
    // 07:30 to 11:30 is four hours on the clock, all of it work (tea is
    // working time): 4 hours each for two people.
    expect(bookedLabourHours(DAY, on(7, 30), on(11, 30), 2)).toBe(8);
  });

  it('steps over the breaks inside it', () => {
    expect(workedMinutesBetween(on(8, 30), on(9, 30))).toBe(60);
    expect(workedMinutesBetween(on(11, 30), on(13, 0))).toBe(60);
    // A span entirely inside a break bought no time at all.
    expect(workedMinutesBetween(on(12, 5), on(12, 20))).toBe(0);
  });

  it('starts at 07:00 on every day after the order was confirmed', () => {
    // The order started yesterday; today it was simply already running, and
    // there is no second Start production to press.
    const started = new Date(2026, 8, 9, 13, 0);
    expect(bookedLabourHours(DAY, started, on(12, 0), 1)).toBe(5);
    // Counting from the last entry instead would bill the order for the night.
    expect(bookedLabourHours(DAY, started, on(12, 0), 1)).toBeLessThan(24);
  });

  it('can book no more than the shift held, however late the entry is saved', () => {
    // A form left open on the bench until the evening — or overnight.
    expect(bookedLabourHours(DAY, on(7), on(22), 1)).toBe(PRODUCTIVE_HOURS_PER_PERSON);
    expect(bookedLabourHours(DAY, on(7), new Date(2026, 8, 11, 6), 1)).toBe(
      PRODUCTIVE_HOURS_PER_PERSON,
    );
  });

  it('books nothing for a day with nobody on it, or one saved before it began', () => {
    expect(bookedLabourHours(DAY, on(7), on(15), 0)).toBe(0);
    expect(bookedLabourHours(DAY, on(13), on(11), 2)).toBe(0);
    // An order confirmed tomorrow has no hours on today's shift.
    expect(bookedLabourHours(DAY, NEXT_DAY, on(15), 2)).toBe(0);
  });

  it('never exceeds the crew hours the same day would be allowed', () => {
    const booked = bookedLabourHours(DAY, on(7), on(15, 30), 3);
    expect(booked).toBe(3 * PRODUCTIVE_HOURS_PER_PERSON);
  });
});
