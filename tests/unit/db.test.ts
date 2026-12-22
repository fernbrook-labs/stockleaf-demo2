import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, initializeDatabase, openDatabase, transaction } from '../../src/server/db.ts';
import { dumpDatabase, insertLot, insertShipment } from '../helpers/data.ts';
import { tempDbFile } from '../helpers/temp.ts';

let db: Database;

beforeEach(() => {
  db = openDatabase(tempDbFile());
  initializeDatabase(db);
});

afterEach(() => db.close());

describe('ID', () => {
  test('最後のロットや出庫を消しても、同じIDは再び使われない', () => {
    const lots = [insertLot(db), insertLot(db), insertLot(db)];
    const shipments = lots.map((lotId) => insertShipment(db, { allocations: [[lotId, 1]] }));
    expect([lots, shipments]).toEqual([[1, 2, 3], [1, 2, 3]]);

    db.exec('DELETE FROM allocations WHERE shipment_id = 3; DELETE FROM shipments WHERE id = 3; DELETE FROM lots WHERE id = 3');
    expect(insertLot(db)).toBe(4);
    expect(insertShipment(db, { allocations: [[1, 1]] })).toBe(4);

    db.exec('DELETE FROM allocations; DELETE FROM shipments; DELETE FROM lots');
    const lotId = insertLot(db);
    expect(lotId).toBe(5);
    expect(insertShipment(db, { allocations: [[lotId, 1]] })).toBe(5);
  });
});

describe('DBの制約', () => {
  test('残数は、0から入庫数まで保存できる', () => {
    const id = insertLot(db, { quantity: 5 });
    const update = db.prepare('UPDATE lots SET remaining = ? WHERE id = ?');
    expect(() => update.run(0, id)).not.toThrow();
    expect(() => update.run(5, id)).not.toThrow();
    expect(() => update.run(-1, id)).toThrow('CHECK');
    expect(() => update.run(6, id)).toThrow('CHECK');
  });

  test('存在しない品目と、存在しないロットの内訳は保存できない', () => {
    const lotId = insertLot(db);
    expect(() => insertLot(db, { itemId: 'D' as 'A' })).toThrow('FOREIGN KEY');
    expect(() => insertShipment(db, { itemId: 'D' as 'A', allocations: [[lotId, 1]] })).toThrow('FOREIGN KEY');
    const shipmentId = insertShipment(db, { allocations: [[lotId, 1]] });
    const insert = db.prepare('INSERT INTO allocations (shipment_id, lot_id, quantity) VALUES (?, ?, 1)');
    expect(() => insert.run(shipmentId, 999)).toThrow('FOREIGN KEY');
  });
});

test('トランザクションの途中で失敗すると、何も保存されず、元のエラーが伝わる', () => {
  insertLot(db);
  const before = dumpDatabase(db);
  expect(() =>
    transaction(db, () => {
      insertLot(db);
      db.exec('UPDATE lots SET remaining = 0');
      throw new Error('途中の失敗');
    }),
  ).toThrow('途中の失敗');
  expect(dumpDatabase(db)).toEqual(before);
  expect(db.isTransaction).toBe(false);
  expect(insertLot(db)).toBe(2);
});
