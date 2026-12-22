import type { Database } from '../../src/server/db.ts';
import type { ItemId } from '../../src/shared/items.ts';

interface LotData {
  id?: number;
  itemId?: ItemId;
  expiresOn?: string;
  quantity?: number;
  remaining?: number;
  staff?: string;
}

/** APIを通さずに、ロットを1件入れてIDを返す。 */
export function insertLot(db: Database, data: LotData = {}): number {
  const { id = null, itemId = 'A', expiresOn = '2026-12-31', quantity = 10, remaining = quantity, staff = '青木' } = data;
  const row = db
    .prepare(
      'INSERT INTO lots (id, item_id, expires_on, quantity, remaining, staff) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    )
    .get(id, itemId, expiresOn, quantity, remaining, staff);
  return Number(row!.id);
}

interface ShipmentData {
  id?: number;
  itemId?: ItemId;
  staff?: string;
  shippedAt?: string;
  status?: 'shipped' | 'cancelled';
  /** ロットIDと、そこから取り出した数量 */
  allocations: [lotId: number, quantity: number][];
}

/** APIを通さずに、出庫と内訳を入れてIDを返す。ロットの残数は変えない。 */
export function insertShipment(db: Database, data: ShipmentData): number {
  const { id = null, itemId = 'A', staff = '青木', shippedAt = '2026-12-22T00:00:00.000Z', status = 'shipped' } = data;
  const total = data.allocations.reduce((sum, [, quantity]) => sum + quantity, 0);
  const row = db
    .prepare(
      'INSERT INTO shipments (id, item_id, quantity, staff, shipped_at, status) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    )
    .get(id, itemId, total, staff, shippedAt, status);
  const shipmentId = Number(row!.id);
  const insert = db.prepare('INSERT INTO allocations (shipment_id, lot_id, quantity) VALUES (?, ?, ?)');
  for (const [lotId, quantity] of data.allocations) insert.run(shipmentId, lotId, quantity);
  return shipmentId;
}

/** 4つの表の、すべての行を返す。操作の前後で比べるために使う。 */
export function dumpDatabase(db: Database) {
  const all = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();
  return {
    items: all('items'),
    lots: all('lots'),
    shipments: all('shipments'),
    allocations: all('allocations'),
  };
}
