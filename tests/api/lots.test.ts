import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ApiError, Inventory, ReceivedLot } from '../../src/shared/types.ts';
import { startProcess } from '../helpers/command.ts';
import { dumpDatabase } from '../helpers/data.ts';
import { startServer, type TestServer } from '../helpers/server.ts';
import { tempDbFile } from '../helpers/temp.ts';

const VALID = { itemId: 'A', quantity: 4, expiresOn: '2026-12-23', staff: '青木' };

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.stop();
});

async function post(body: unknown, url = server.url) {
  const response = await fetch(`${url}/api/lots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as ReceivedLot & ApiError };
}

const lots = () => dumpDatabase(server.db).lots;

async function getInventory() {
  return (await (await fetch(`${server.url}/api/inventory`)).json()) as Inventory;
}

test('入庫数と同じ残数のロットを1件加え、集計と一覧に反映する', async () => {
  expect(await post({ ...VALID, staff: '\u3000青木 ' })).toEqual({ status: 201, body: { id: 1, ...VALID } });

  const inventory = await getInventory();
  expect(inventory.lots).toEqual([{ id: 1, ...VALID, remaining: 4 }]);
  expect(inventory.items.map(({ available, expired }) => [available, expired])).toEqual([
    [4, 0],
    [0, 0],
    [0, 0],
  ]);
});

test('同じ内容の入庫も別のロットにし、合計には999個の上限がない', async () => {
  const body = { ...VALID, quantity: 999 };
  expect((await post(body)).body.id).toBe(1);
  expect((await post(body)).body.id).toBe(2);
  const { items, lots } = await getInventory();
  expect(lots.map(({ id, remaining }) => [id, remaining])).toEqual([
    [1, 999],
    [2, 999],
  ]);
  expect(items[0]!.available).toBe(1998);
});

describe('無効な要求は400で断り、データを変えない', () => {
  test.each([
    ['品目', 'itemId', ['D', 'a', '', 1, null, ['A'], undefined]],
    ['数量', 'quantity', [0, 1000, -1, 1.5, '5', true, null, undefined]],
    ['期限', 'expiresOn', ['2026-12-21', '2027-12-23', '2027-02-29', '2026/12/22', '2026-1-2', 20261223, null, undefined]],
    ['担当者名', 'staff', ['', ' \u3000', 'あ'.repeat(21), '🍚'.repeat(21), 'a\0b', 'a\ud800', 1, null, ['青木'], undefined]],
    ['操作ID', 'operationId', ['', 'x'.repeat(101), 'a\0b', 1, null]],
  ])('%s', async (_, field, values) => {
    for (const value of values) {
      const { status, body } = await post({ ...VALID, [field]: value });
      expect([value, status, body.error.code]).toEqual([value, 400, 'invalid_input']);
      expect(Object.keys(body.error.fields!)).toEqual([field]);
    }
    expect(lots()).toEqual([]);
  });

  test('誤りがある項目のすべてに、直し方を付ける', async () => {
    expect(await post({ operationId: 'op-1' })).toEqual({
      status: 400,
      body: {
        error: {
          code: 'invalid_input',
          message: '入力に誤りがあります。各項目の説明に沿って直してください。',
          fields: {
            itemId: '品目を選んでください。',
            quantity: '数量は、1〜999の整数で入力してください。',
            expiresOn: '期限は、2026年12月22日から2027年12月22日までの日付を入力してください。',
            staff: '担当者名を入力してください。',
          },
        },
      },
    });
    expect(lots()).toEqual([]);
  });

  test.each(['', '{', 'null', '[]', '"text"', '1', 'true'])('JSONのオブジェクトではない %j', async (text) => {
    const { status, body } = await post(text);
    expect(status).toBe(400);
    expect(body.error).toEqual({
      code: 'invalid_body',
      message: '送られた内容を読み取れませんでした。JSONのオブジェクトで送ってください。',
    });
    expect(lots()).toEqual([]);
  });
});

test('境界の値を受け付け、担当者名は前後の空白だけを除いて、文字を変えずに保存する', async () => {
  const names = ['青', 'あ'.repeat(20), '🍚'.repeat(20), '<b>青木 花子</b>&"\''];
  for (const staff of names) expect((await post({ ...VALID, staff: `\u3000 ${staff} \u3000` })).status).toBe(201);
  expect((await post({ ...VALID, quantity: 1 })).status).toBe(201);
  expect(lots().map(({ staff }) => staff)).toEqual([...names, '青木']);
});

test('期限の範囲は、日本時間の0時に1日ずれる', async () => {
  const statuses = async () => {
    const result = [];
    for (const expiresOn of ['2026-12-22', '2026-12-23', '2027-12-22', '2027-12-23']) {
      result.push((await post({ ...VALID, expiresOn })).status);
    }
    return result;
  };
  server.setNow('2026-12-22T23:59:59.999+09:00');
  expect(await statuses()).toEqual([201, 201, 201, 400]);
  server.setNow('2026-12-23T00:00:00.000+09:00');
  expect(await statuses()).toEqual([400, 201, 201, 201]);
});

describe('操作ID', () => {
  test('同じ操作IDで再送すると、ロットを増やさず、最初の結果を返す', async () => {
    const first = await post({ ...VALID, operationId: 'op-1' });
    expect(first).toEqual({ status: 201, body: { id: 1, ...VALID } });
    server.db.exec('UPDATE lots SET remaining = 1');
    const before = lots();

    // 内容が違っても、日付が変わって期限が過去になっても、最初の結果を返す
    expect(await post({ ...VALID, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    server.setNow('2026-12-24T00:00:00+09:00');
    expect(await post({ ...VALID, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    expect(await post({ quantity: 0, operationId: 'op-1' })).toEqual({ status: 200, body: first.body });
    expect(lots()).toEqual(before);
  });

  test('操作IDがない要求と、操作IDが違う要求は、毎回新しい登録になる', async () => {
    for (const change of [{}, {}, { operationId: 'x' }, { operationId: 'x'.repeat(100) }]) {
      expect((await post({ ...VALID, ...change })).status).toBe(201);
    }
    expect(lots()).toHaveLength(4);
  });

  test('登録に至らなかった操作IDは、再送するときに使える', async () => {
    expect((await post({ ...VALID, quantity: 0, operationId: 'op-1' })).status).toBe(400);
    server.db.exec(`CREATE TRIGGER fail AFTER INSERT ON lots BEGIN SELECT RAISE(FAIL, 'テストのための失敗'); END`);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await post({ ...VALID, operationId: 'op-1' })).status).toBe(500);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(lots()).toEqual([]);

    server.db.exec('DROP TRIGGER fail');
    expect((await post({ ...VALID, operationId: 'op-1' })).status).toBe(201);
    expect(lots()).toHaveLength(1);
  });

  test('同時に再送しても、ロットは1件だけ増え、どの応答も同じ成功になる', async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, () => post({ ...VALID, operationId: 'op-1' })));
    expect(responses.map(({ status }) => status).sort()).toEqual([...Array<number>(9).fill(200), 201]);
    expect(responses.map(({ body }) => body)).toEqual(Array(10).fill({ id: 1, ...VALID }));
    expect(lots()).toHaveLength(1);
  });

  // 1つのプロセスの中では、DBの処理が順番に進み、競合が起きない。別々のプロセスから同じDBに書き込んで確かめる
  test('別々のサーバーに同時に再送しても、操作IDごとに1件だけ増える', async () => {
    const options = { dbFile: tempDbFile(), env: { STOCKLEAF_NOW: '2026-12-22T09:00:00+09:00' } };
    const servers = await Promise.all([startProcess(options), startProcess(options)]);
    try {
      const operationIds = Array.from({ length: 10 }, (_, index) => `op-${index}`);
      const requests = [1, 2, 3].flatMap(() =>
        operationIds.flatMap((operationId) =>
          servers.map(async ({ url }) => ({ operationId, ...(await post({ ...VALID, operationId }, url)) })),
        ),
      );
      const responses = await Promise.all(requests);
      const inventory = (await (await fetch(`${servers[0].url}/api/inventory`)).json()) as Inventory;
      expect(inventory.lots).toHaveLength(10);
      for (const operationId of operationIds) {
        const results = responses.filter((response) => response.operationId === operationId);
        expect(results.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
        expect(new Set(results.map(({ body }) => body.id)).size).toBe(1);
      }
    } finally {
      await Promise.all(servers.map(({ stop }) => stop()));
    }
  });
});
