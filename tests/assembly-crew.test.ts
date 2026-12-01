import { describe, it, expect } from 'vitest';
import { planLanes, planPlacements } from '../src/core/assembly-crew';
import { crewFromPlan } from '../src/dal/sharepoint/assembly';

const laneOf = (line: string): string | null => {
  const key = line.toUpperCase();
  if (key === 'FACTORY_GENERAL' || key === 'GENERAL') return null;
  if (key === 'FOAMING' || key === 'UPL_GLUING') return 'UPL_GLUING';
  return key;
};
const days = ['2026-11-30', '2026-12-01', '2026-12-02'];

describe('planned staffing from the board plan', () => {
  it('a lane dragged by the supervisor wins, whatever order they are on', () => {
    const lanes = planLanes({
      people: [{ id: '1', placed: 'Foaming' }],
      crew: { crew: { J1: [{ workerId: '1', fromDay: null, toDayExclusive: null }] }, containers: { TABLE: ['J1'] }, lastSeen: {} },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect(lanes.get('1')).toBe('UPL_GLUING');
  });

  it('otherwise the line of the order they are crewed on: hand placement, else its completions', () => {
    const lanes = planLanes({
      people: [
        { id: '1', placed: '' },
        { id: '2', placed: '' },
      ],
      crew: {
        crew: {
          J1: [{ workerId: '1', fromDay: null, toDayExclusive: null }],
          J2: [{ workerId: '2', fromDay: null, toDayExclusive: null }],
        },
        containers: { TABLE: ['J1'] },
        lastSeen: {},
      },
      days,
      laneOf,
      lineOfJob: (job) => (job === 'J2' ? 'ASSY' : null),
    });
    expect(lanes.get('1')).toBe('TABLE');
    expect(lanes.get('2')).toBe('ASSY');
  });

  it('with no drag and no order that day, the lane the board first put them on (first Skill)', () => {
    const lanes = planLanes({
      people: [
        { id: '1', placed: '', initial: 'Foaming' },
        { id: '2', placed: '', initial: 'TABLE' },
        { id: '3', placed: '', initial: 'FACTORY_GENERAL' },
      ],
      crew: {
        // Person 2 is on an Assembly order for two of the three days.
        crew: { J1: [{ workerId: '2', fromDay: '2026-12-01', toDayExclusive: null }] },
        containers: { ASSY: ['J1'] },
        lastSeen: {},
      },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect(lanes.get('1')).toBe('UPL_GLUING');
    expect(lanes.get('2')).toBe('ASSY');
    expect(lanes.get('3')).toBeNull();
  });

  it('on no order and no lane with no Skill, or in General, is not on shift', () => {
    const lanes = planLanes({
      people: [
        { id: '1', placed: '' },
        { id: '2', placed: 'FACTORY_GENERAL' },
      ],
      crew: { crew: {}, containers: {}, lastSeen: {} },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect(lanes.get('1')).toBeNull();
    expect(lanes.get('2')).toBeNull();
  });

  it('a crew window outside the period, or an order closed before it, places nobody', () => {
    const lanes = planLanes({
      people: [
        { id: '1', placed: '' },
        { id: '2', placed: '' },
      ],
      crew: {
        crew: {
          J1: [{ workerId: '1', fromDay: '2026-11-20', toDayExclusive: '2026-11-30' }],
          J2: [{ workerId: '2', fromDay: null, toDayExclusive: null }],
        },
        containers: { TABLE: ['J1', 'J2'] },
        lastSeen: { J2: '2026-11-25' },
      },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect(lanes.get('1')).toBeNull();
    expect(lanes.get('2')).toBeNull();
  });

  it('over several days, the line they are on most', () => {
    const lanes = planLanes({
      people: [{ id: '1', placed: '' }],
      crew: {
        crew: {
          J1: [{ workerId: '1', fromDay: '2026-11-30', toDayExclusive: '2026-12-01' }],
          J2: [{ workerId: '1', fromDay: '2026-12-01', toDayExclusive: null }],
        },
        containers: { TABLE: ['J1'], ASSY: ['J2'] },
        lastSeen: {},
      },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect(lanes.get('1')).toBe('ASSY');
  });
});

describe('crewFromPlan', () => {
  it('reads crew windows, legacy whole-order crews, hand placements and lastSeen; the pool is no line', () => {
    const crew = crewFromPlan({
      containers: { __pool__: ['J9'], TABLE: ['J1'], ASSY: [] },
      assembly: {
        orderCrewAssignments: { J1: [{ workerId: 7, fromDay: '2026-11-30', toDayExclusive: null }, null] },
        orderWorkers: { J1: ['99'], J2: ['8'] },
        lastSeen: { J1: '2026-12-01', J2: 'not a day' },
      },
    });
    expect(crew.crew).toEqual({
      J1: [{ workerId: '7', fromDay: '2026-11-30', toDayExclusive: null }],
      J2: [{ workerId: '8', fromDay: null, toDayExclusive: null }],
    });
    expect(crew.containers).toEqual({ TABLE: ['J1'] });
    expect(crew.lastSeen).toEqual({ J1: '2026-12-01' });
  });

  it('says what put each person on their lane: a drag, an order, or the Skills placement', () => {
    const plan = planPlacements({
      people: [
        { id: '1', placed: 'TABLE' },
        { id: '2', placed: '', initial: 'TABLE' },
        { id: '3', placed: '', initial: 'TABLE' },
        { id: '4', placed: '' },
      ],
      crew: { crew: { J1: [{ workerId: '3', fromDay: null, toDayExclusive: null }] }, containers: { ASSY: ['J1'] }, lastSeen: {} },
      days,
      laneOf,
      lineOfJob: () => null,
    });
    expect([...plan.values()]).toEqual([
      { lane: 'TABLE', how: 'dragged' },
      { lane: 'TABLE', how: 'skills' },
      { lane: 'ASSY', how: 'order' },
      { lane: null, how: null },
    ]);
  });
});
