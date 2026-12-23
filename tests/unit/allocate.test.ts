import { expect, test } from 'vitest';
import { allocate } from '../../src/server/allocate.ts';

const LOTS = [
  { id: 2, expiresOn: '2026-12-22', remaining: 3 },
  { id: 3, expiresOn: '2026-12-22', remaining: 5 },
  { id: 1, expiresOn: '2026-12-23', remaining: 4 },
];

test.each([
  [1, [[2, 1]]],
  [3, [[2, 3]]],
  [4, [[2, 3], [3, 1]]],
  [6, [[2, 3], [3, 3]]],
  [8, [[2, 3], [3, 5]]],
  [12, [[2, 3], [3, 5], [1, 4]]],
])('%i個を、渡された順に、足りるところまで取り出す', (quantity, expected) => {
  expect(allocate(LOTS, quantity)?.map(({ lotId, quantity }) => [lotId, quantity])).toEqual(expected);
});

test('取り出したロットの期限を添える', () => {
  expect(allocate(LOTS, 9)).toEqual([
    { lotId: 2, expiresOn: '2026-12-22', quantity: 3 },
    { lotId: 3, expiresOn: '2026-12-22', quantity: 5 },
    { lotId: 1, expiresOn: '2026-12-23', quantity: 1 },
  ]);
});

test('1個でも足りなければ、何も取り出さない', () => {
  expect(allocate(LOTS, 13)).toBeNull();
  expect(allocate([], 1)).toBeNull();
});
