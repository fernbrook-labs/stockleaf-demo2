import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { startServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await server.stop();
});

test('今日の日付と3つの品目を返す', async () => {
  const response = await fetch(`${server.url}/api/inventory`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    today: '2026-12-22',
    items: [
      { id: 'A', name: 'パックごはん', unit: '個' },
      { id: 'B', name: 'さば缶', unit: '個' },
      { id: 'C', name: '野菜スープ', unit: '個' },
    ],
  });
});

test('サーバーを動かしたまま時刻を変えると、日本時間の0時に日付が変わる', async () => {
  const today = async () => {
    const response = await fetch(`${server.url}/api/inventory`);
    return ((await response.json()) as { today: string }).today;
  };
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
