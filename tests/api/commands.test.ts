import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, test } from 'vitest';
import { ROOT } from '../../src/server/config.ts';
import { initializeDatabase, openDatabase } from '../../src/server/db.ts';
import { toJstDate } from '../../src/shared/dates.ts';
import type { Inventory } from '../../src/shared/types.ts';
import { runCommand, startProcess } from '../helpers/command.ts';
import { dumpDatabase, insertLot, insertShipment } from '../helpers/data.ts';
import { tempDbFile } from '../helpers/temp.ts';

const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function start(dbFile: string, env?: Record<string, string>) {
  const server = await startProcess({ dbFile, ...(env && { env }) });
  cleanups.push(server.stop);
  return server;
}

function openWithData(dbFile: string) {
  const db = openDatabase(dbFile);
  cleanups.push(() => db.close());
  initializeDatabase(db);
  const first = insertLot(db, { quantity: 5, remaining: 2 });
  const second = insertLot(db, { itemId: 'B', quantity: 3 });
  insertShipment(db, { allocations: [[first, 3]] });
  insertShipment(db, { itemId: 'B', status: 'cancelled', allocations: [[second, 1]] });
  return db;
}

async function getInventory(url: string): Promise<Inventory> {
  const response = await fetch(`${url}/api/inventory`);
  expect(response.status).toBe(200);
  return (await response.json()) as Inventory;
}

describe('起動', () => {
  test('DBのファイルもフォルダーもなくても、初期化して起動する', async () => {
    const before = toJstDate(new Date());
    const { url } = await start(tempDbFile());
    const inventory = await getInventory(url);
    expect(inventory.items).toHaveLength(3);
    expect([before, toJstDate(new Date())]).toContain(inventory.today);
  });

  test('同じ新しいDBに、2つのサーバーを同時に起動できる', async () => {
    const dbFile = tempDbFile();
    const servers = await Promise.all([start(dbFile), start(dbFile)]);
    for (const { url } of servers) expect((await getInventory(url)).items).toHaveLength(3);
  });

  // 期待する結果は、テストの前に npm run build を実行したかどうかで変わる
  test('画面をビルドしていないときだけ、先にビルドするよう示す', async () => {
    const built = existsSync(path.join(ROOT, 'dist'));
    const { url, output, stop } = await start(tempDbFile());
    // 応答が返り、終了するまで待てば、起動の知らせはすべて届いている
    await getInventory(url);
    await stop();
    expect(output.stdout.includes('npm run build を実行してから')).toBe(!built);
  });

  test('STOCKLEAF_NOW の誤りは、理由を表示して起動せず、DBも作らない', async () => {
    const dbFile = tempDbFile();
    const result = await runCommand('start', { dbFile, env: { STOCKLEAF_NOW: '2026-12-23' } });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('STOCKLEAF_NOW の値「2026-12-23」が正しくありません');
    expect(result.stderr).not.toContain('at ');
    expect(existsSync(dbFile)).toBe(false);
  });

  test('ポートが使用中のときは、別の番号を指定するよう表示して終わる', async () => {
    const { url } = await start(tempDbFile());
    const port = new URL(url).port;
    const result = await runCommand('start', { dbFile: tempDbFile(), env: { PORT: port } });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`ポート${port}は、ほかのプログラムが使っています。PORT で別の番号を指定してください。`);
    expect(result.stderr).not.toContain('EADDRINUSE');
  });
});

describe('db:init', () => {
  test('DBを作る', async () => {
    const dbFile = tempDbFile();
    const result = await runCommand('db:init', { dbFile });
    expect(result).toEqual({ code: 0, stdout: `DBを初期化しました: ${dbFile}\n`, stderr: '' });
    const db = openDatabase(dbFile);
    cleanups.push(() => db.close());
    expect(dumpDatabase(db)).toMatchObject({ items: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], lots: [], shipments: [] });
  });

  test('すでにあるデータは消えない', async () => {
    const dbFile = tempDbFile();
    const db = openWithData(dbFile);
    const before = dumpDatabase(db);
    expect((await runCommand('db:init', { dbFile })).code).toBe(0);
    expect(dumpDatabase(db)).toEqual(before);
  });
});

describe('db:reset', () => {
  test('サーバーを動かしたまま最初の状態に戻し、次の取得に反映される', async () => {
    const dbFile = tempDbFile();
    const { url } = await start(dbFile);
    const db = openWithData(dbFile);
    db.exec(`UPDATE items SET name = '変更した名前' WHERE id = 'A'; INSERT INTO items VALUES ('D', '追加した品目', '個')`);
    expect((await getInventory(url)).items).toHaveLength(4);

    expect((await runCommand('db:reset', { dbFile })).code).toBe(0);

    expect((await getInventory(url)).items.map((item) => item.name)).toEqual(['パックごはん', 'さば缶', '野菜スープ']);
    expect(dumpDatabase(db)).toMatchObject({ lots: [], shipments: [], allocations: [] });
    const lotId = insertLot(db);
    expect(lotId).toBe(1);
    expect(insertShipment(db, { allocations: [[lotId, 1]] })).toBe(1);
  });

  test('ほかの接続が書き込んでいる間は、終わるのを待つ', async () => {
    const dbFile = tempDbFile();
    const db = openWithData(dbFile);
    db.exec('BEGIN IMMEDIATE');
    const reset = runCommand('db:reset', { dbFile });
    expect(await Promise.race([reset, sleep(1000, '待っている')])).toBe('待っている');

    db.exec('COMMIT');
    expect((await reset).code).toBe(0);
    expect(dumpDatabase(db)).toMatchObject({ lots: [], shipments: [], allocations: [] });
  });
});
