import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, dayName } from '../core/days.js';
const at = (...a) => new Date(...a).getTime();
test('the dates between photos', () => {
  const now = at(2026, 0, 1, 0, 5);
  assert.equal(dayName(at(2026, 0, 1, 0, 1), now), '今天');
  assert.equal(dayName(at(2025, 11, 31, 23, 59), now), '昨天');
  assert.equal(dayName(at(2025, 11, 30, 12), now), '2025年12月30日 星期二');
  assert.equal(dayName(at(2026, 7, 3, 12), at(2026, 11, 24)), '8月3日 星期一');
  assert.notEqual(dayKey(at(2026, 7, 3, 23, 59)), dayKey(at(2026, 7, 4, 0, 0)));
});
