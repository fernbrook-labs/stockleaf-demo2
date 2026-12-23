import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { ITEMS } from '../shared/items.ts';
import type { Allocation, Item, Lot, ReceivedLot, RegisteredShipment, Shipment } from '../shared/types.ts';
import type { LotInput } from '../shared/validation.ts';

// node:sqlite は Node.js の試験的な機能なので、直接の呼び出しはこのファイルに集める
export type Database = DatabaseSync;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS lots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items (id),
    expires_on TEXT NOT NULL, -- YYYY-MM-DD
    quantity INTEGER NOT NULL CHECK (quantity >= 1),
    remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND quantity),
    staff TEXT NOT NULL,
    operation_id TEXT UNIQUE
  ) STRICT;

  CREATE TABLE IF NOT EXISTS shipments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items (id),
    quantity INTEGER NOT NULL CHECK (quantity >= 1),
    staff TEXT NOT NULL,
    shipped_at TEXT NOT NULL, -- UTCのISO 8601形式
    status TEXT NOT NULL DEFAULT 'shipped' CHECK (status IN ('shipped', 'cancelled')),
    operation_id TEXT UNIQUE
  ) STRICT;

  CREATE TABLE IF NOT EXISTS allocations (
    shipment_id INTEGER NOT NULL REFERENCES shipments (id),
    lot_id INTEGER NOT NULL REFERENCES lots (id),
    quantity INTEGER NOT NULL CHECK (quantity >= 1),
    PRIMARY KEY (shipment_id, lot_id)
  ) STRICT;
`;

const LOCK_TIMEOUT_MS = 5000;

/** DBのファイルを開く。フォルダーがなければ作る。 */
export function openDatabase(file: string): Database {
  mkdirSync(path.dirname(file), { recursive: true });
  return new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: LOCK_TIMEOUT_MS });
}

/** 足りない表と品目だけを加える。すでにあるデータは変えない。 */
export function initializeDatabase(db: Database): void {
  transaction(db, () => createTables(db));
}

/**
 * すべてのデータを消して、最初の状態に戻す。IDも1から始まる。
 * ファイルを消すと、動いているサーバーが古いファイルを見続けるので、表を作り直す。
 */
export function resetDatabase(db: Database): void {
  transaction(db, () => {
    db.exec(`
      DROP TABLE IF EXISTS allocations;
      DROP TABLE IF EXISTS shipments;
      DROP TABLE IF EXISTS lots;
      DROP TABLE IF EXISTS items;
    `);
    createTables(db);
  });
}

/**
 * work の書き込みを、すべて保存するか、すべて取り消すかのどちらかにする。
 * 最初に書き込みのロックを取るので、読んだ値はほかのサーバーに変えられない。work は同期関数に限る。
 */
export function transaction<T>(db: Database, work: () => T): T {
  return runBetween(db, 'BEGIN IMMEDIATE', work);
}

/** work で読む内容を、すべて同じ時点のものにする。途中でほかのサーバーが書き込んでも、食い違わない。 */
export function snapshot<T>(db: Database, work: () => T): T {
  return runBetween(db, 'BEGIN', work);
}

function runBetween<T>(db: Database, begin: string, work: () => T): T {
  db.exec(begin);
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function listItems(db: Database): Item[] {
  return db.prepare('SELECT id, name, unit FROM items ORDER BY id').all() as unknown as Item[];
}

/** 残数が1個以上のロットを、期限の早い順に返す。同じ期限なら、IDの小さい順にする。 */
export function listLots(db: Database): Lot[] {
  return db
    .prepare(
      `SELECT id, item_id AS itemId, expires_on AS expiresOn, quantity, remaining, staff
       FROM lots
       WHERE remaining > 0
       ORDER BY expires_on, id`,
    )
    .all() as unknown as Lot[];
}

/** 残数が入庫数と同じロットを1件加える。 */
export function insertLot(db: Database, lot: LotInput, operationId: string | null): ReceivedLot {
  const { itemId, expiresOn, quantity, staff } = lot;
  const row = db
    .prepare(
      `INSERT INTO lots (item_id, expires_on, quantity, remaining, staff, operation_id)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .get(itemId, expiresOn, quantity, quantity, staff, operationId);
  return { id: Number(row!.id), itemId, expiresOn, quantity, staff };
}

/** 操作IDで登録済みの入庫を探す。 */
export function findLot(db: Database, operationId: string): ReceivedLot | undefined {
  return db
    .prepare('SELECT id, item_id AS itemId, expires_on AS expiresOn, quantity, staff FROM lots WHERE operation_id = ?')
    .get(operationId) as unknown as ReceivedLot | undefined;
}

/** 出庫と内訳を加え、内訳のとおりにロットの残数を減らす。 */
export function insertShipment(
  db: Database,
  shipment: Omit<RegisteredShipment, 'id'>,
  operationId: string | null,
): RegisteredShipment {
  const { itemId, quantity, staff, shippedAt, allocations } = shipment;
  const row = db
    .prepare(
      `INSERT INTO shipments (item_id, quantity, staff, shipped_at, operation_id)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .get(itemId, quantity, staff, shippedAt, operationId);
  const id = Number(row!.id);

  const insertAllocation = db.prepare('INSERT INTO allocations (shipment_id, lot_id, quantity) VALUES (?, ?, ?)');
  const reduce = db.prepare('UPDATE lots SET remaining = remaining - ? WHERE id = ?');
  for (const allocation of allocations) {
    insertAllocation.run(id, allocation.lotId, allocation.quantity);
    reduce.run(allocation.quantity, allocation.lotId);
  }
  return { id, itemId, quantity, staff, shippedAt, allocations };
}

/** 出庫と、その内訳。内訳は期限の早い順に並べ、同じ期限ならロットIDの小さい順にする */
const SHIPMENT_COLUMNS = `
  id, item_id AS itemId, quantity, staff, shipped_at AS shippedAt,
  (
    SELECT json_group_array(
      json_object('lotId', lots.id, 'expiresOn', lots.expires_on, 'quantity', allocations.quantity)
      ORDER BY lots.expires_on, lots.id
    )
    FROM allocations JOIN lots ON lots.id = allocations.lot_id
    WHERE allocations.shipment_id = shipments.id
  ) AS allocations
`;

/** 操作IDで登録済みの出庫を探す。 */
export function findShipment(db: Database, operationId: string): RegisteredShipment | undefined {
  const row = db.prepare(`SELECT ${SHIPMENT_COLUMNS} FROM shipments WHERE operation_id = ?`).get(operationId);
  return row && toShipment<RegisteredShipment>(row);
}

/** 取消済みを含むすべての出庫を、新しい順に返す。同じ時刻なら、IDの大きい順にする。 */
export function listShipments(db: Database): Shipment[] {
  return db
    .prepare(`SELECT ${SHIPMENT_COLUMNS}, status FROM shipments ORDER BY shipped_at DESC, id DESC`)
    .all()
    .map((row) => toShipment<Shipment>(row));
}

export function findShipmentById(db: Database, id: number): Shipment | undefined {
  const row = db.prepare(`SELECT ${SHIPMENT_COLUMNS}, status FROM shipments WHERE id = ?`).get(id);
  return row && toShipment<Shipment>(row);
}

/** 出庫を取消済みにし、内訳のとおりにロットの残数を戻す。 */
export function revertShipment(db: Database, id: number): void {
  db.prepare("UPDATE shipments SET status = 'cancelled' WHERE id = ?").run(id);
  db.prepare(
    `UPDATE lots SET remaining = remaining + allocations.quantity
     FROM allocations
     WHERE allocations.lot_id = lots.id AND allocations.shipment_id = ?`,
  ).run(id);
}

function toShipment<T extends RegisteredShipment>(row: Record<string, SQLOutputValue>): T {
  return { ...row, allocations: JSON.parse(row.allocations as string) as Allocation[] } as unknown as T;
}

function createTables(db: Database): void {
  db.exec(SCHEMA);
  const insert = db.prepare('INSERT INTO items (id, name, unit) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING');
  for (const item of ITEMS) insert.run(item.id, item.name, item.unit);
}
