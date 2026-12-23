import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Database, openDatabase, resetDatabase } from '../../src/server/db.ts';
import type { ReceivedLot, RegisteredShipment } from '../../src/shared/types.ts';
import { startProcess } from '../helpers/command.ts';
import { dumpDatabase, insertLot } from '../helpers/data.ts';
import { getInventory, postJson } from '../helpers/request.ts';
import { startServer, type TestServer } from '../helpers/server.ts';
import { tempDbFile } from '../helpers/temp.ts';

const VALID = { itemId: 'A', quantity: 4, staff: '青木' };

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.stop();
});

const ship = (body: unknown, url = server.url) => postJson<RegisteredShipment>(`${url}/api/shipments`, body);

/** 「ロットID:数量」の並び */
const picked = ({ allocations }: RegisteredShipment) => allocations.map(({ lotId, quantity }) => `${lotId}:${quantity}`);

/** 「ロットID:残数」の並び */
const remaining = (db: Database) => dumpDatabase(db).lots.map((lot) => [lot.id, lot.remaining].join(':'));

describe('引き当て', () => {
  test('仕様書の例のとおり、期限の早いロットから取り出し、1件の出庫に内訳を記録する', async () => {
    for (const [expiresOn, quantity] of [
      ['2026-12-23', 4],
      ['2026-12-22', 3],
      ['2026-12-22', 5],
    ]) {
      await postJson<ReceivedLot>(`${server.url}/api/lots`, { ...VALID, expiresOn, quantity });
    }
    const shipped = await ship({ ...VALID, quantity: 6, staff: '\u3000青木 ' });
    expect(shipped).toEqual({
      status: 201,
      body: {
        id: 1,
        ...VALID,
        quantity: 6,
        shippedAt: '2026-12-22T00:00:00.000Z',
        allocations: [
          { lotId: 2, expiresOn: '2026-12-22', quantity: 3 },
          { lotId: 3, expiresOn: '2026-12-22', quantity: 3 },
        ],
      },
    });

    const { shipments, allocations } = dumpDatabase(server.db);
    expect(shipments).toEqual([
      {
        id: 1,
        item_id: 'A',
        quantity: 6,
        staff: '青木',
        shipped_at: '2026-12-22T00:00:00.000Z',
        status: 'shipped',
        operation_id: null,
      },
    ]);
    expect(allocations).toEqual([
      { shipment_id: 1, lot_id: 2, quantity: 3 },
      { shipment_id: 1, lot_id: 3, quantity: 3 },
    ]);
    expect(remaining(server.db)).toEqual(['1:4', '2:0', '3:2']);

    const inventory = await getInventory(server.url);
    expect(inventory.items.map(({ available, expired }) => [available, expired])).toEqual([
      [6, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(inventory.lots.map(({ id }) => id)).toEqual([3, 1]);
    expect(inventory.shipments).toEqual([{ ...shipped.body, status: 'shipped' }]);
  });

  test('同じ期限なら、IDを数値で比べて小さい順に取り出す', async () => {
    insertLot(server.db, { id: 10, quantity: 3 });
    insertLot(server.db, { id: 9, quantity: 3 });
    expect(picked((await ship(VALID)).body)).toEqual(['9:3', '10:1']);
  });

  test('期限が今日のロットは、日本時間の翌日0時から取り出さない', async () => {
    insertLot(server.db, { expiresOn: '2026-12-22', quantity: 8 });
    server.setNow('2026-12-22T23:59:59.999+09:00');
    expect((await ship(VALID)).status).toBe(201);
    server.setNow('2026-12-23T00:00:00.000+09:00');
    expect((await ship(VALID)).status).toBe(409);
    expect(remaining(server.db)).toEqual(['1:4']);
  });
});

describe('在庫の不足', () => {
  test('1個でも足りなければ409で断り、何も変えない。配布可能数と同じなら成功する', async () => {
    insertLot(server.db, { expiresOn: '2026-12-21', quantity: 9 });
    insertLot(server.db, { expiresOn: '2026-12-22', quantity: 7, remaining: 2 });
    insertLot(server.db, { expiresOn: '2026-12-23', quantity: 3 });
    insertLot(server.db, { itemId: 'B', quantity: 8 });
    const shortage = (quantity: string) => ({
      status: 409,
      body: { error: { code: 'insufficient_stock', message: '配布可能な在庫が不足しています。', fields: { quantity } } },
    });
    const before = dumpDatabase(server.db);
    expect(await ship({ ...VALID, quantity: 6 })).toEqual(shortage('いま出庫できるパックごはんは、5個までです。'));
    expect(dumpDatabase(server.db)).toEqual(before);

    expect(picked((await ship({ ...VALID, quantity: 5 })).body)).toEqual(['2:2', '3:3']);
    // 期限切れの在庫だけが残っている
    expect(await ship({ ...VALID, quantity: 1 })).toEqual(shortage('いま出庫できるパックごはんはありません。'));
    expect(remaining(server.db)).toEqual(['1:9', '2:0', '3:0', '4:8']);
  });

  test('ある品目が足りなくても、ほかの品目は出庫できる', async () => {
    insertLot(server.db, { itemId: 'A', quantity: 3 });
    insertLot(server.db, { itemId: 'B', quantity: 4 });
    expect((await ship(VALID)).status).toBe(409);
    expect(picked((await ship({ ...VALID, itemId: 'B' })).body)).toEqual(['2:4']);
    expect(remaining(server.db)).toEqual(['1:3', '2:0']);
  });
});

describe('無効な要求は400で断り、データを変えない', () => {
  beforeEach(() => {
    insertLot(server.db, { quantity: 999 });
  });

  test.each([
    ['品目', 'itemId', ['D', 'a', '', 1, null, ['A'], undefined]],
    ['数量', 'quantity', [0, 1000, -1, 1.5, '5', true, null, undefined]],
    ['担当者名', 'staff', ['', ' \u3000', 'あ'.repeat(21), '🍚'.repeat(21), 'a\0b', 'a\ud800', 1, null, ['青木'], undefined]],
    ['操作ID', 'operationId', ['', 'x'.repeat(101), 'a\0b', 1, null]],
  ])('%s', async (_, field, values) => {
    const before = dumpDatabase(server.db);
    for (const value of values) {
      const { status, body } = await ship({ ...VALID, [field]: value });
      expect([value, status, body.error.code]).toEqual([value, 400, 'invalid_input']);
      expect(Object.keys(body.error.fields!)).toEqual([field]);
    }
    expect(dumpDatabase(server.db)).toEqual(before);
  });

  test('誤りがある項目のすべてに、直し方を付ける', async () => {
    const { status, body } = await ship({});
    expect(status).toBe(400);
    expect(body.error.fields).toEqual({
      itemId: '品目を選んでください。',
      quantity: '数量は、1〜999の整数で入力してください。',
      staff: '担当者名を入力してください。',
    });
  });

  test.each(['', '{', 'null', '[]', '"text"'])('JSONのオブジェクトではない %j', async (text) => {
    const before = dumpDatabase(server.db);
    const { status, body } = await ship(text);
    expect([status, body.error.code]).toEqual([400, 'invalid_body']);
    expect(dumpDatabase(server.db)).toEqual(before);
  });

  test('境界の値は受け付ける', async () => {
    expect((await ship({ ...VALID, quantity: 999, staff: '🍚'.repeat(20) })).status).toBe(201);
    insertLot(server.db, { quantity: 1 });
    expect((await ship({ ...VALID, quantity: 1, staff: '青' })).status).toBe(201);
    expect(remaining(server.db)).toEqual(['1:0', '2:0']);
  });
});

describe('途中で失敗したときは500になり、何も変えない', () => {
  test.each([
    ['内訳の保存', 'BEFORE INSERT ON allocations'],
    ['2つ目のロットの残数を減らすところ', 'BEFORE UPDATE ON lots WHEN NEW.id = 2'],
  ])('%s', async (_, event) => {
    insertLot(server.db, { quantity: 3 });
    insertLot(server.db, { quantity: 3 });
    const before = dumpDatabase(server.db);
    server.db.exec(`CREATE TRIGGER fail ${event} BEGIN SELECT RAISE(FAIL, 'テストのための失敗'); END`);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await ship({ ...VALID, operationId: 'op-1' })).status).toBe(500);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(dumpDatabase(server.db)).toEqual(before);

    server.db.exec('DROP TRIGGER fail');
    expect((await ship({ ...VALID, operationId: 'op-1' })).status).toBe(201);
    expect(remaining(server.db)).toEqual(['1:0', '2:2']);
  });
});

describe('操作ID', () => {
  test('同じ操作IDで再送すると、在庫を使い切ったあとでも、最初の結果を返す', async () => {
    insertLot(server.db, { expiresOn: '2026-12-23', quantity: 1 });
    insertLot(server.db, { expiresOn: '2026-12-22', quantity: 3 });
    const first = await ship({ ...VALID, operationId: 'op-1' });
    expect(first.status).toBe(201);
    expect(picked(first.body)).toEqual(['2:3', '1:1']);
    const before = dumpDatabase(server.db);

    expect(await ship({ ...VALID, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    server.setNow('2026-12-24T00:00:00+09:00');
    expect(await ship({ ...VALID, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    expect(await ship({ quantity: 0, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    expect(dumpDatabase(server.db)).toEqual(before);
  });

  test('操作IDがない要求と、操作IDが違う要求は、毎回新しい出庫になる', async () => {
    insertLot(server.db, { quantity: 16 });
    for (const change of [{}, {}, { operationId: 'op-1' }, { operationId: 'op-2' }]) {
      expect((await ship({ ...VALID, ...change })).status).toBe(201);
    }
    expect(remaining(server.db)).toEqual(['1:0']);
    expect(dumpDatabase(server.db).shipments).toHaveLength(4);
  });

  test('不足で断られた操作IDは、在庫が増えたあとの再送で使える', async () => {
    expect((await ship({ ...VALID, operationId: 'op-1' })).status).toBe(409);
    insertLot(server.db, { quantity: 4 });
    expect((await ship({ ...VALID, operationId: 'op-1' })).status).toBe(201);
    expect(remaining(server.db)).toEqual(['1:0']);
  });

  test('入庫と同じ操作IDでも、別の操作として登録する', async () => {
    const lot = { ...VALID, expiresOn: '2026-12-23', operationId: 'op-1' };
    expect((await postJson<ReceivedLot>(`${server.url}/api/lots`, lot)).status).toBe(201);
    expect((await ship({ ...VALID, operationId: 'op-1' })).status).toBe(201);
    expect(remaining(server.db)).toEqual(['1:0']);
  });
});

describe('同時の要求', () => {
  test('1つのサーバーに、残りを超える出庫を同時に送ると、1件だけ成功する', async () => {
    insertLot(server.db, { quantity: 5 });
    const responses = await Promise.all([ship(VALID), ship(VALID)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(remaining(server.db)).toEqual(['1:1']);
    expect(dumpDatabase(server.db).shipments).toHaveLength(1);
  });

  // 1つのプロセスの中では、DBの処理が順番に進み、競合が起きない。別々のプロセスから同じDBに書き込んで確かめる
  describe('同じDBにつながる、別々のサーバー', () => {
    let servers: Awaited<ReturnType<typeof startProcess>>[];
    let db: Database;

    beforeEach(async () => {
      const options = { dbFile: tempDbFile(), env: { STOCKLEAF_NOW: '2026-12-22T09:00:00+09:00' } };
      servers = await Promise.all([startProcess(options), startProcess(options)]);
      db = openDatabase(options.dbFile);
    });

    afterEach(async () => {
      db.close();
      await Promise.all(servers.map(({ stop }) => stop()));
    });

    test('残り5個に4個ずつ送ると、1件は成功、1件は409になり、残り1個、出庫1件になる', async () => {
      // 競合は毎回起きるとは限らないので、繰り返す
      for (let round = 0; round < 20; round++) {
        resetDatabase(db);
        insertLot(db, { quantity: 5 });
        const responses = await Promise.all(servers.map(({ url }) => ship(VALID, url)));
        expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
        expect(remaining(db)).toEqual(['1:1']);
        const { shipments, allocations } = dumpDatabase(db);
        expect(shipments).toHaveLength(1);
        expect(allocations).toEqual([{ shipment_id: 1, lot_id: 1, quantity: 4 }]);
      }
    });

    test('同じ操作IDを同時に送ると、在庫は1回分だけ減り、どの応答も同じ成功になる', async () => {
      insertLot(db, { quantity: 40 });
      const operationIds = Array.from({ length: 10 }, (_, index) => `op-${index}`);
      const responses = await Promise.all(
        [1, 2, 3].flatMap(() =>
          operationIds.flatMap((operationId) =>
            servers.map(async ({ url }) => ({ operationId, ...(await ship({ ...VALID, operationId }, url)) })),
          ),
        ),
      );
      for (const operationId of operationIds) {
        const results = responses.filter((response) => response.operationId === operationId);
        expect(results.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
        expect(results.map(({ body }) => body)).toEqual(Array(6).fill(results[0]!.body));
      }
      expect(remaining(db)).toEqual(['1:0']);
      expect(dumpDatabase(db).shipments).toHaveLength(10);
    });
  });
});
