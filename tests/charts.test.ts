import { describe, it, expect } from 'vitest';
import {
  inkOn,
  renderOutputRejectChart,
  renderParetoByShiftChart,
  renderParetoChart,
  renderParetoStackedChart,
  renderStackedBarsH,
  renderStackedLineChart,
  renderEfficiencyTrend,
  niceStep,
} from '../src/ui/charts';

describe('output/reject bar chart', () => {
  it('renders an svg with bars for each bucket', () => {
    const svg = renderOutputRejectChart([
      { label: 'Day', good: 120, reject: 4 },
      { label: 'Afternoon', good: 95, reject: 7 },
      { label: 'Night', good: 110, reject: 2 },
    ]);
    expect(svg).toMatch(/^<svg/);
    expect((svg.match(/<rect /g) ?? []).length).toBeGreaterThanOrEqual(6); // 3 good + 3 reject
    expect(svg).toContain('Day');
    expect(svg).toContain('Night');
  });

  it('survives empty buckets and zero totals', () => {
    expect(renderOutputRejectChart([]).startsWith('<svg')).toBe(true);
    const svg = renderOutputRejectChart([{ label: 'x', good: 0, reject: 0 }]);
    expect(svg).toMatch(/^<svg/);
  });
});

describe('reject Pareto chart', () => {
  it('renders sorted bars and a cumulative-% overlay reaching 100', () => {
    const svg = renderParetoChart([
      { label: 'D02', value: 3 },
      { label: 'D01', value: 10 },
      { label: 'D05', value: 2 },
    ]);
    expect(svg).toMatch(/^<svg/);
    // 3 bars + the cumulative line endpoint at 100% (right-axis label).
    expect((svg.match(/<rect /g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(svg).toContain('100%'); // cumulative reaches 100
    expect(svg).toContain('D01');
  });

  it('drops zero-value codes and survives an all-empty set', () => {
    const svg = renderParetoChart([{ label: 'D01', value: 0 }]);
    expect(svg).toMatch(/^<svg/);
  });
});

describe('reject Pareto stacked by shift', () => {
  it('stacks Day/Afternoon/Night segments, sorts by total, reaches 100%', () => {
    const svg = renderParetoByShiftChart([
      { label: 'D02', day: 1, afternoon: 1, night: 1 }, // total 3
      { label: 'D01', day: 4, afternoon: 3, night: 3 }, // total 10
      { label: 'D05', day: 0, afternoon: 2, night: 0 }, // total 2
    ]);
    expect(svg).toMatch(/^<svg/);
    // D01 has 3 non-zero shift segments, D02 3, D05 1 → ≥7 bar rects.
    expect((svg.match(/<rect /g) ?? []).length).toBeGreaterThanOrEqual(7);
    expect(svg).toContain('100%');
    // Shift legend present.
    expect(svg).toContain('Day');
    expect(svg).toContain('Afternoon');
    expect(svg).toContain('Night');
  });

  it('survives an all-zero / empty set', () => {
    expect(renderParetoByShiftChart([]).startsWith('<svg')).toBe(true);
    const svg = renderParetoByShiftChart([
      { label: 'D01', day: 0, afternoon: 0, night: 0 },
    ]);
    expect(svg).toMatch(/^<svg/);
  });
});

describe('stacked bars with a line — the operator output chart', () => {
  const opts = {
    segmentColors: ['#2a78d6', '#eda100'],
    segmentLabels: ['125T', '550T'],
    overlayLabel: 'Yield %',
    overlayColor: '#0f172a',
    overlayAsPercent: true,
  };

  it('starts the % axis at the floor it is given', () => {
    const svg = renderStackedLineChart([{ label: '10-06', segments: [10, 5], overlay: 98 }], { ...opts, overlayFloor: 92 });
    expect(svg).toContain('>92%<');
    expect(svg).toContain('>100%<');
    expect(svg).not.toContain('>0%<');
  });

  it('prints each bar’s total and gives a hover title to a bar that is not a control', () => {
    const svg = renderStackedLineChart(
      [{ label: '10-06', segments: [10, 5], overlay: 98, title: '10-06 · 15 good' }],
      { ...opts, labelTotals: true },
    );
    expect(svg).toContain('>15</text>');
    expect(svg).toContain('<title>10-06 · 15 good</title>');
    expect(svg).not.toContain('chart-hit');
  });

  it('wraps a legend too long for one row and moves the plot down', () => {
    const many = Array.from({ length: 10 }, (_, i) => `Press ${i + 1}`);
    const svg = renderStackedLineChart([{ label: 'a', segments: many.map(() => 1), overlay: null }], {
      ...opts,
      segmentColors: many.map(() => '#2a78d6'),
      segmentLabels: many,
    });
    expect(Number(/height="(\d+)"/.exec(svg)![1])).toBeGreaterThan(240);
  });

  it('picks white ink on dark fills and dark ink on light ones', () => {
    expect(inkOn('#1e3a8a')).toBe('#fff');
    expect(inkOn('#eda100')).toBe('#1e293b');
  });
});

describe('horizontal stacked bars — the stoppage ranking', () => {
  const rows = [
    { label: 'Phong Xuan', segments: [0, 0, 1, 4], end: '2.5 h over', clickKey: 'Phong Xuan', title: 'Phong Xuan — 5' },
    { label: 'Edin Kulelija', segments: [1, 0, 0, 2], end: '2.0 h over' },
  ];
  const svg = renderStackedBarsH(rows, {
    segmentColors: ['#2a78d6', '#c2410c', '#f59e0b', '#dc2626'],
    segmentLabels: ['Startup > 1 h', 'Die setup > 4 h', 'Insert / colour > 0.5 h', 'Breakdown'],
  });

  it('draws a row per name with its end label', () => {
    expect(svg).toContain('>Phong Xuan</text>');
    expect(svg).toContain('>2.5 h over</text>');
    expect(svg).toContain('>Edin Kulelija</text>');
  });

  it('counts in whole numbers on the axis', () => {
    const ticks = [...svg.matchAll(/text-anchor="middle">(\d+(?:\.\d+)?)<\/text>/g)].map((m) => m[1]);
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.every((t) => !t.includes('.'))).toBe(true);
  });

  it('makes a row with a click key a control that names what clicking does', () => {
    expect(svg).toContain('data-bucket="Phong Xuan" role="button" tabindex="0"><title>Phong Xuan — 5</title>');
  });
});

describe('efficiency trend with stacked hour bars', () => {
  it('niceStep rounds up to 1 / 2 / 2.5 / 5 × 10ⁿ', () => {
    expect(niceStep(37)).toBe(50);
    expect(niceStep(21)).toBe(25);
    expect(niceStep(100)).toBe(100);
    expect(niceStep(0.3)).toBe(0.5);
  });

  it('draws one rect per non-zero layer per point and a right axis in hours', () => {
    const g = renderEfficiencyTrend(
      ['W1', 'W2'],
      [
        { name: 'A', color: '#2a78d6', values: [80, 90] },
        { name: 'Total', color: '#1e293b', values: [85, 95], bold: true },
      ],
      90,
      { width: 600, height: 300 },
      [
        { name: 'A', color: '#2a78d6', values: [100, 120] },
        { name: 'B', color: '#eb6834', values: [60, 0] },
      ],
    );
    expect((g.svg.match(/<rect /g) ?? []).length).toBe(3);
    expect(g.svg).toMatch(/> ?\d+ h<\/text>/);
    expect(g.svg).toContain('stroke-width="3"');
  });

  it('the right axis ends at or above the tallest stack, on the left axis grid', () => {
    const g = renderEfficiencyTrend(
      ['W1'],
      [{ name: 'Total', color: '#000', values: [100] }],
      90,
      { width: 600, height: 300 },
      [
        { name: 'A', color: '#111', values: [170] },
        { name: 'B', color: '#222', values: [130] },
      ],
    );
    const hours = [...g.svg.matchAll(/>(\d+(?:\.\d)?) h<\/text>/g)].map((m) => Number(m[1]));
    const percents = [...g.svg.matchAll(/>(\d+)%<\/text>/g)];
    expect(Math.max(...hours)).toBeGreaterThanOrEqual(300);
    expect(hours.length).toBe(percents.length);
  });

  it('without bars draws no rect and no hour axis', () => {
    const g = renderEfficiencyTrend(['W1', 'W2'], [{ name: 'A', color: '#000', values: [80, 90] }], 90, { width: 600, height: 300 });
    expect(g.svg).not.toContain('<rect');
    expect(g.svg).not.toMatch(/ h<\/text>/);
  });

  it("names each series' figure for the whole range at its end, under the range's heading", () => {
    const g = renderEfficiencyTrend(
      ['Mon', 'Tue'],
      [
        { name: 'Assembly', color: '#0a0', values: [60, 133], endValue: 88 },
        { name: 'Total', color: '#000', values: [80, 70], endValue: 75, bold: true },
      ],
      90,
      { width: 700, height: 300 },
      [],
      '23/11 – 29/11',
    );
    expect(g.svg).toContain('>Assembly 88%</text>');
    expect(g.svg).toContain('>Total 75%</text>');
    expect(g.svg).not.toContain('Assembly 133%');
    expect(g.svg).toContain('>23/11 – 29/11</text>');
  });
});

describe('stacked Pareto: a catch-all bar goes last', () => {
  it('draws "Other dies" after every ranked die whatever its size, and makes the bars clickable', () => {
    const svg = renderParetoStackedChart(
      [
        { label: '280', segments: [298], clickKey: 'die:280' },
        { label: 'Other dies', segments: [119], clickKey: 'die:*', last: true },
        { label: '174', segments: [113], clickKey: 'die:174' },
        { label: '211', segments: [27], clickKey: 'die:211' },
      ],
      [{ label: 'D10', color: '#2a78d6' }],
    );
    const labels = [...svg.matchAll(/text-anchor="middle">([^<]+)<\/text>/g)].map((m) => m[1]).filter((t) => /^(280|174|211|Other dies)$/.test(t));
    expect(labels).toEqual(['280', '174', '211', 'Other dies']);
    expect([...svg.matchAll(/data-bucket="([^"]+)"/g)].map((m) => m[1])).toEqual(['die:280', 'die:174', 'die:211', 'die:*']);
  });
});
