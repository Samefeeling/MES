import { describe, expect, it } from 'vitest';
import { hoursTitle, nextCompletionSort, sortCompletions } from '../src/ui/assembly-kpi';
import type { CompletedOrderDay } from '../src/core/assembly-completions';

const row = (job: string, day: string, extra: Partial<CompletedOrderDay> = {}): CompletedOrderDay => ({
  job, day, line: 'Table', partNum: '', description: '', qty: 1, stdHours: 1, due: null, onTime: null, finished: true, people: [], temps: [], confirmedBy: '',
  ...extra,
});

describe('the Completions list sorts by the column pressed', () => {
  const rows = [
    row('SFM2', '2026-12-02', { qty: 5, description: 'Bravo table', due: '2026-12-01', onTime: false }),
    row('SFM10', '2026-12-03', { qty: 50, description: '', due: '2026-12-09', onTime: true }),
    row('SFM1', '2026-12-01', { qty: 20, description: 'alpha chair', due: null }),
  ];
  const jobs = (r: CompletedOrderDay[]) => r.map((d) => d.job);

  it('as read with no sort picked', () => {
    expect(jobs(sortCompletions(rows, null))).toEqual(['SFM2', 'SFM10', 'SFM1']);
  });

  it('figures most first, then turned round; order numbers in number order', () => {
    const qty = nextCompletionSort(null, 'qty');
    expect(qty).toEqual({ key: 'qty', dir: -1 });
    expect(jobs(sortCompletions(rows, qty))).toEqual(['SFM10', 'SFM1', 'SFM2']);
    expect(jobs(sortCompletions(rows, nextCompletionSort(qty, 'qty')))).toEqual(['SFM2', 'SFM1', 'SFM10']);
    expect(jobs(sortCompletions(rows, nextCompletionSort(null, 'job')))).toEqual(['SFM1', 'SFM2', 'SFM10']);
  });

  it('a blank stays last either way round; the description is the one the page shows', () => {
    const byDesc = nextCompletionSort(null, 'description');
    const describe = (d: CompletedOrderDay) => d.description || (d.job === 'SFM10' ? 'Charlie bench' : '');
    expect(jobs(sortCompletions(rows, byDesc, describe))).toEqual(['SFM1', 'SFM2', 'SFM10']);
    expect(jobs(sortCompletions(rows, byDesc))).toEqual(['SFM1', 'SFM2', 'SFM10']);
    expect(jobs(sortCompletions(rows, nextCompletionSort(byDesc, 'description')))).toEqual(['SFM2', 'SFM1', 'SFM10']);
    expect(jobs(sortCompletions(rows, nextCompletionSort(null, 'due')))).toEqual(['SFM2', 'SFM10', 'SFM1']);
  });

  it('MIFOT: Late first', () => {
    expect(jobs(sortCompletions(rows, nextCompletionSort(null, 'mifot')))).toEqual(['SFM2', 'SFM10', 'SFM1']);
  });
});

describe('Used hours says what it adds up', () => {
  it('person-days × 7.5 h, the temps, and the total', () => {
    expect(hoursTitle({ timesheetHours: 0, estimatedHours: 97.5, tempHours: 15 })).toBe(
      '13 person-days × 7.5 h = 97.5 h (days with no timesheet yet)\n+ 15.0 h temporary help\n= 112.5 h',
    );
    expect(hoursTitle({ timesheetHours: 0, estimatedHours: 18.75, tempHours: 0 })).toBe("18.8 h of people's 7.5 h days (days with no timesheet yet; somebody also on another line that day counts here for their share of the day — a line they were alone on at 100% first)");
    expect(hoursTitle({ timesheetHours: 0, estimatedHours: 0, tempHours: 0 })).toBe('No hours');
  });
});
