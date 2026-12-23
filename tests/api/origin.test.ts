import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ApiError } from '../../src/shared/types.ts';
import { dumpDatabase, insertLot, insertShipment } from '../helpers/data.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
  insertLot(server.db, { quantity: 10, remaining: 6 });
  insertShipment(server.db, { allocations: [[1, 4]] });
});

afterEach(async () => {
  await server.stop();
});

/** 入庫、出庫、取消を順に送り、状態コードを返す */
async function writeAll(headers: Record<string, string>): Promise<number[]> {
  const statuses: number[] = [];
  for (const [path, body] of [
    ['/api/lots', { itemId: 'A', quantity: 1, expiresOn: '2026-12-23', staff: '青木' }],
    ['/api/shipments', { itemId: 'A', quantity: 1, staff: '青木' }],
    ['/api/shipments/1/cancel', {}],
  ] as const) {
    const response = await fetch(server.url + path, { method: 'POST', headers, body: JSON.stringify(body) });
    if (response.status === 403) {
      expect(((await response.json()) as ApiError).error).toEqual({
        code: 'cross_origin',
        message: 'ほかのサイトからの操作は受け付けません。',
      });
    }
    statuses.push(response.status);
  }
  return statuses;
}

test.each([
  ['ほかのサイト', () => 'https://example.com'],
  ['同じPCの、別の番号のサーバー', () => 'http://127.0.0.1:1'],
  ['同じ番号の、別の名前', () => server.url.replace('127.0.0.1', 'localhost')],
  ['送り元を隠したページ', () => 'null'],
])('%sからの書き込みは403で断り、何も変えない', async (_, origin) => {
  const before = dumpDatabase(server.db);
  // ほかのサイトは、許可を確かめる要求（プリフライト）なしで、text/plain を送れる
  expect(await writeAll({ Origin: origin(), 'Content-Type': 'text/plain' })).toEqual([403, 403, 403]);
  expect(dumpDatabase(server.db)).toEqual(before);
});

test('このアプリの画面からと、送り元のない要求は受け付ける', async () => {
  expect(await writeAll({ Origin: server.url })).toEqual([201, 201, 200]);
  expect((await writeAll({})).slice(0, 2)).toEqual([201, 201]);
});
