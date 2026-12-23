import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Inventory } from '../../src/shared/types.ts';
import { openDatabase } from '../../src/server/db.ts';
import { ship } from '../../src/server/operations.ts';
import { insertLot, insertSampleLots, insertShipment } from '../helpers/data.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await server.stop();
});

async function getInventory(): Promise<Inventory> {
  const response = await fetch(`${server.url}/api/inventory`);
  expect(response.status).toBe(200);
  return (await response.json()) as Inventory;
}

test('DBが空なら、今日の日付と、在庫が0の3品目を返す', async () => {
  const response = await fetch(`${server.url}/api/inventory`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    today: '2026-12-22',
    items: [
      { id: 'A', name: 'パックごはん', unit: '個', available: 0, expired: 0 },
      { id: 'B', name: 'さば缶', unit: '個', available: 0, expired: 0 },
      { id: 'C', name: '野菜スープ', unit: '個', available: 0, expired: 0 },
    ],
    lots: [],
    shipments: [],
  });
});

test('残数を配布可能と期限切れに分けて合計し、残数のあるロットを期限とIDの順に返す', async () => {
  insertSampleLots(server.db, { yesterday: '2026-12-21', today: '2026-12-22', tomorrow: '2026-12-23' });
  const { items, lots } = await getInventory();
  expect(items.map(({ id, available, expired }) => [id, available, expired])).toEqual([
    ['A', 6, 1],
    ['B', 8, 0],
    ['C', 0, 0],
  ]);
  expect(lots).toEqual([
    { id: 11, itemId: 'A', expiresOn: '2026-12-21', quantity: 10, remaining: 1, staff: '青木' },
    { id: 12, itemId: 'A', expiresOn: '2026-12-22', quantity: 10, remaining: 2, staff: '青木' },
    { id: 9, itemId: 'B', expiresOn: '2026-12-23', quantity: 10, remaining: 8, staff: '<b>太郎</b>&"' },
    { id: 10, itemId: 'A', expiresOn: '2026-12-23', quantity: 10, remaining: 4, staff: '青木' },
  ]);
});

test('取消済みを含むすべての出庫を、新しい順に、内訳を付けて返す。同じ時刻ならIDの大きい順', async () => {
  insertLot(server.db, { id: 1, expiresOn: '2026-12-23', remaining: 0 });
  insertLot(server.db, { id: 10, expiresOn: '2026-12-22', remaining: 0 });
  insertLot(server.db, { id: 9, expiresOn: '2026-12-22' });
  insertShipment(server.db, { id: 9, allocations: [[1, 4]] });
  insertShipment(server.db, { id: 10, allocations: [[1, 1], [10, 3], [9, 2]], status: 'cancelled' });
  insertShipment(server.db, { id: 11, allocations: [[1, 1]], shippedAt: '2026-12-21T23:59:59.999Z' });
  insertShipment(server.db, { id: 2, itemId: 'B', allocations: [[9, 1]], shippedAt: '2026-12-22T00:00:00.001Z' });
  const { shipments } = await getInventory();
  expect(shipments.map(({ id }) => id)).toEqual([2, 10, 9, 11]);
  expect(shipments[1]).toEqual({
    id: 10,
    itemId: 'A',
    quantity: 6,
    staff: '青木',
    shippedAt: '2026-12-22T00:00:00.000Z',
    status: 'cancelled',
    allocations: [
      { lotId: 9, expiresOn: '2026-12-22', quantity: 2 },
      { lotId: 10, expiresOn: '2026-12-22', quantity: 3 },
      { lotId: 1, expiresOn: '2026-12-23', quantity: 1 },
    ],
  });
  expect(shipments[2]!.status).toBe('shipped');
});

test('読み取りの途中で別のサーバーが出庫しても、在庫と履歴が食い違わない', async () => {
  insertLot(server.db, { quantity: 100 });
  const other = openDatabase(server.dbFile);
  other.exec('PRAGMA busy_timeout = 0');
  const prepare = server.db.prepare.bind(server.db);
  // どの読み取りの直前にも、別の接続から1個ずつの出庫を割り込ませる。ロックで断られたら、あきらめる
  vi.spyOn(server.db, 'prepare').mockImplementation((sql) => {
    try {
      ship(other, () => new Date('2026-12-22T09:00:00+09:00'), { itemId: 'A', quantity: 1, staff: '青木' });
    } catch (error) {
      expect(String(error)).toContain('database is locked');
    }
    return prepare(sql);
  });
  const { items, lots, shipments } = await getInventory();
  other.close();
  expect(shipments.length).toBeGreaterThan(0);
  expect(lots[0]!.remaining).toBe(100 - shipments.length);
  expect(items[0]!.available).toBe(100 - shipments.length);
});

test('期限の当日は23:59:59.999まで配布可能で、日本時間の0時に期限切れになる。残数は変わらない', async () => {
  insertLot(server.db, { id: 1, itemId: 'A', expiresOn: '2026-12-22', remaining: 5 });
  const summary = async () => {
    const { items, lots } = await getInventory();
    return { available: items[0]!.available, expired: items[0]!.expired, remaining: lots.map((lot) => lot.remaining) };
  };
  server.setNow('2026-12-22T23:59:59.999+09:00');
  expect(await summary()).toEqual({ available: 5, expired: 0, remaining: [5] });
  server.setNow('2026-12-23T00:00:00.000+09:00');
  expect(await summary()).toEqual({ available: 0, expired: 5, remaining: [5] });
});

test('サーバーを動かしたまま時刻を変えると、日本時間の0時に日付が変わる', async () => {
  const today = async () => (await getInventory()).today;
  server.setNow('2026-12-22T23:59:59.999+09:00');
  expect(await today()).toBe('2026-12-22');
  server.setNow('2026-12-23T00:00:00.000+09:00');
  expect(await today()).toBe('2026-12-23');
});

describe('失敗の応答', () => {
  test.each([
    ['GET', '/api/unknown'],
    ['GET', '/api'],
    ['POST', '/api/unknown'],
  ])('%s %s は404になる', async (method, path) => {
    const response = await fetch(server.url + path, { method });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: 'not_found', message: '指定された場所は見つかりませんでした。' },
    });
  });

  test('予期しないエラーは500になり、内部の情報を含まない', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.db.exec('DROP TABLE allocations; DROP TABLE shipments; DROP TABLE lots; DROP TABLE items');
    const response = await fetch(`${server.url}/api/inventory`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'サーバーで問題が起きました。時間をおいて、もう一度お試しください。' },
    });
    expect(String(log.mock.calls[0]?.[0])).toContain('no such table');
  });
});
