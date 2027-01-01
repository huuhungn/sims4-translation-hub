import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, buildCalendar, formatDay, heatLevel, hubDay, isDay } from '../lib/activity-calendar';

test('a moment belongs to the day it has in Vietnam', () => {
  assert.equal(hubDay(new Date('2026-12-31T16:59:59Z')), '2026-12-31');
  assert.equal(hubDay(new Date('2026-12-31T17:00:00Z')), '2027-01-01');
});

test('days are added across a year and only real days are accepted', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(formatDay('2027-01-02'), '02/01/2027');
  for (const day of ['2026-02-30', '2026-13-01', '9999-12-31', '0000-01-01', '26-1-1', '', undefined, ['2026-01-01']]) assert.equal(isDay(day), false, String(day));
  assert.equal(isDay('2028-02-29'), true);
});

test('the calendar starts on a Monday, ends today and keeps a count on its day', () => {
  // 2027-01-01 is a Friday.
  const weeks = buildCalendar([{ day: '2026-12-28', count: 100 }, { day: '2027-01-01', count: 4 }, { day: '2020-01-01', count: 9 }], '2027-01-01', 3);
  assert.deepEqual(weeks.map((week) => week.length), [7, 7, 5]);
  assert.equal(weeks[0][0].day, '2026-12-14');
  assert.deepEqual(weeks[2][0], { day: '2026-12-28', count: 100, level: 4 });
  assert.deepEqual(weeks[2][4], { day: '2027-01-01', count: 4, level: 1 });
});

test('every edit is visible and only the busiest days are darkest', () => {
  assert.equal(heatLevel(0, 40_000), 0);
  assert.equal(heatLevel(1, 40_000), 1);
  assert.equal(heatLevel(3_500, 40_000), 2);
  assert.equal(heatLevel(40_000, 40_000), 4);
  assert.equal(heatLevel(0, 0), 0);
});
