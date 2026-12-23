import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase, resetDatabase } from '../../src/server/db.ts';
import type { RegisteredShipment, Shipment } from '../../src/shared/types.ts';
import { startProcess } from '../helpers/command.ts';
import { dumpDatabase, insertLot, insertShipment, remaining } from '../helpers/data.ts';
import { getInventory, postJson } from '../helpers/request.ts';
import { startServer, type TestServer } from '../helpers/server.ts';
import { tempDbFile } from '../helpers/temp.ts';

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.stop();
});

const cancel = (id: number | string, url = server.url) => postJson<Shipment>(`${url}/api/shipments/${id}/cancel`, {});
const ship = (body: object, url = server.url) => postJson<RegisteredShipment>(`${url}/api/shipments`, body);

const ALREADY_CANCELLED = {
  status: 409,
  body: { error: { code: 'already_cancelled', message: 'この出庫はすでに取消済みです。' } },
};

test('仕様書の受け入れ例を、入庫から翌日の取消まで再現する', async () => {
  /** 品目ごとの、配布可能数と期限切れ数 */
  const stock = async () => (await getInventory(server.url)).items.map(({ available, expired }) => [available, expired]);
  for (const [expiresOn, quantity] of [
    ['2026-12-23', 4],
    ['2026-12-22', 3],
    ['2026-12-22', 5],
  ]) {
    await postJson(`${server.url}/api/lots`, { itemId: 'A', expiresOn, quantity, staff: '青木' });
  }
  const shipment = (await ship({ itemId: 'A', quantity: 6, staff: '青木' })).body;
  expect(shipment.allocations.map(({ lotId, quantity }) => [lotId, quantity])).toEqual([
    [2, 3],
    [3, 3],
  ]);
  expect(remaining(server.db)).toEqual(['1:4', '2:0', '3:2']);
  expect(await stock()).toEqual([[6, 0], [0, 0], [0, 0]]);

  server.setNow('2026-12-23T00:00:00+09:00');
  expect(await stock()).toEqual([[4, 2], [0, 0], [0, 0]]);

  expect(await cancel(shipment.id)).toEqual({ status: 200, body: { ...shipment, status: 'cancelled' } });
  expect(remaining(server.db)).toEqual(['1:4', '2:3', '3:5']);
  expect(await stock()).toEqual([[4, 8], [0, 0], [0, 0]]);
  const { lots, shipments } = await getInventory(server.url);
  expect(lots.map(({ id }) => id)).toEqual([2, 3, 1]);
  expect(shipments).toEqual([{ ...shipment, status: 'cancelled' }]);
});

test('取り消した出庫の分だけを、内訳のとおりに戻す', async () => {
  insertLot(server.db, { quantity: 10, remaining: 3 });
  insertLot(server.db, { quantity: 10, remaining: 0 });
  insertLot(server.db, { itemId: 'B', quantity: 10, remaining: 5 });
  insertShipment(server.db, { allocations: [[1, 4], [2, 1]] });
  insertShipment(server.db, { allocations: [[1, 3], [2, 9]] });
  insertShipment(server.db, { itemId: 'B', allocations: [[3, 5]] });
  const before = dumpDatabase(server.db);
  expect((await cancel(2)).status).toBe(200);
  expect(remaining(server.db)).toEqual(['1:6', '2:9', '3:5']);
  const after = dumpDatabase(server.db);
  expect(after.shipments.map(({ status }) => status)).toEqual(['shipped', 'cancelled', 'shipped']);
  expect(after.allocations).toEqual(before.allocations);
});

test('取消済みの出庫をもう一度取り消すと409で断り、何も変えない', async () => {
  insertLot(server.db, { quantity: 10, remaining: 2 });
  insertShipment(server.db, { allocations: [[1, 4]] });
  insertShipment(server.db, { allocations: [[1, 4]] });
  expect((await cancel(1)).status).toBe(200);
  const before = dumpDatabase(server.db);
  expect(await cancel(1)).toEqual(ALREADY_CANCELLED);
  expect(dumpDatabase(server.db)).toEqual(before);
});

test.each(['0', '01', '2', '99999999999999999999', 'x', '1x', '1.0', '1e0', '-1', '１', '%20', '%201'])(
  '出庫がないIDの取消は404で断り、何も変えない（%s）',
  async (id) => {
    insertLot(server.db, { quantity: 10, remaining: 6 });
    insertShipment(server.db, { allocations: [[1, 4]] });
    const before = dumpDatabase(server.db);
    const { status, body } = await cancel(id);
    expect([status, body.error.code]).toEqual([404, 'not_found']);
    expect(dumpDatabase(server.db)).toEqual(before);
  },
);

test('取り消した出庫を同じ操作IDで再送しても、最初の結果を返し、何も変えない', async () => {
  insertLot(server.db, { quantity: 10 });
  const body = { itemId: 'A', quantity: 4, staff: '青木', operationId: 'op-1' };
  const first = await ship(body);
  expect((await cancel(first.body.id)).status).toBe(200);
  const before = dumpDatabase(server.db);
  expect(await ship(body)).toEqual({ status: 200, body: first.body });
  expect(dumpDatabase(server.db)).toEqual(before);
});

test.each([
  ['残数を戻すところ', 'BEFORE UPDATE ON lots WHEN NEW.id = 2'],
  ['状態を変えるところ', 'BEFORE UPDATE ON shipments'],
])('%sで失敗すると500になり、何も変えない。直ったあとに取り消せる', async (_, event) => {
  insertLot(server.db, { quantity: 4, remaining: 0 });
  insertLot(server.db, { quantity: 4, remaining: 2 });
  insertShipment(server.db, { allocations: [[1, 4], [2, 2]] });
  const before = dumpDatabase(server.db);
  server.db.exec(`CREATE TRIGGER fail ${event} BEGIN SELECT RAISE(FAIL, 'テストのための失敗'); END`);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await cancel(1)).status).toBe(500);
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
  expect(dumpDatabase(server.db)).toEqual(before);

  server.db.exec('DROP TRIGGER fail');
  expect((await cancel(1)).status).toBe(200);
  expect(remaining(server.db)).toEqual(['1:4', '2:4']);
});

test('1つのサーバーに同じ取消を同時に送ると、1件だけ成功し、数量は1回分だけ戻る', async () => {
  insertLot(server.db, { quantity: 10, remaining: 2 });
  insertShipment(server.db, { allocations: [[1, 4]] });
  const responses = await Promise.all([cancel(1), cancel(1)]);
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(remaining(server.db)).toEqual(['1:6']);
});

// 1つのプロセスの中では、DBの処理が順番に進み、競合が起きない。別々のプロセスから同じDBに書き込んで確かめる
describe('同じDBにつながる、別々のサーバー', () => {
  const env = { STOCKLEAF_NOW: '2026-12-22T09:00:00+09:00' };
  let dbFile: string;
  let servers: Awaited<ReturnType<typeof startProcess>>[];
  let db: ReturnType<typeof openDatabase>;

  beforeEach(async () => {
    dbFile = tempDbFile();
    servers = await Promise.all([startProcess({ dbFile, env }), startProcess({ dbFile, env })]);
    db = openDatabase(dbFile);
  });

  afterEach(async () => {
    db.close();
    await Promise.all(servers.map(({ stop }) => stop()));
  });

  test('同じ取消を同時に送ると、1件だけ成功し、数量は1回分だけ戻る', async () => {
    // 競合は毎回起きるとは限らないので、繰り返す
    for (let round = 0; round < 20; round++) {
      resetDatabase(db);
      insertLot(db, { quantity: 10, remaining: 2 });
      insertShipment(db, { allocations: [[1, 4]] });
      const responses = await Promise.all(servers.map(({ url }) => cancel(1, url)));
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)).toEqual(ALREADY_CANCELLED);
      expect(remaining(db)).toEqual(['1:6']);
      expect(dumpDatabase(db).shipments).toMatchObject([{ status: 'cancelled' }]);
    }
  });

  test('出庫と取消を同時に繰り返しても、残数と内訳が食い違わない', async () => {
    insertLot(db, { quantity: 9 });
    insertLot(db, { quantity: 7 });
    await Promise.all(
      Array.from({ length: 40 }, async (_, index) => {
        const { url } = servers[index % 2]!;
        const { status, body } = await ship({ itemId: 'A', quantity: 1 + (index % 5), staff: '青木' }, url);
        if (status === 201 && index % 3 > 0) expect((await cancel(body.id, url)).status).toBe(200);
      }),
    );
    const { lots, shipments, allocations } = dumpDatabase(db);
    const shipped = new Set(shipments.filter(({ status }) => status === 'shipped').map(({ id }) => id));
    expect(shipped.size).toBeGreaterThan(0);
    expect(shipped.size).toBeLessThan(shipments.length);
    for (const lot of lots) {
      const taken = allocations
        .filter((allocation) => allocation.lot_id === lot.id && shipped.has(allocation.shipment_id))
        .reduce((sum, { quantity }) => sum + Number(quantity), 0);
      expect(Number(lot.quantity) - Number(lot.remaining)).toBe(taken);
    }
  });

  test('再起動しても、残数、内訳、取消済みの状態が変わらない', async () => {
    insertLot(db, { quantity: 9 });
    insertLot(db, { quantity: 7 });
    const [first] = servers;
    for (const quantity of [4, 6]) await ship({ itemId: 'A', quantity, staff: '青木' }, first!.url);
    await cancel(2, first!.url);
    const before = await getInventory(first!.url);
    expect(before.shipments.map(({ status }) => status)).toEqual(['cancelled', 'shipped']);

    await Promise.all(servers.map(({ stop }) => stop()));
    servers = [await startProcess({ dbFile, env })];
    expect(await getInventory(servers[0]!.url)).toEqual(before);
    expect((await cancel(2, servers[0]!.url)).status).toBe(409);
  });
});
