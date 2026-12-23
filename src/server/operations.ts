import { isExpired, toJstDate } from '../shared/dates.ts';
import { type ItemId, ITEMS } from '../shared/items.ts';
import type { Lot, ReceivedLot, RegisteredShipment, Shipment } from '../shared/types.ts';
import { isOperationId, validateLot, validateShipment } from '../shared/validation.ts';
import { allocate } from './allocate.ts';
import {
  type Database,
  findLot,
  findShipment,
  findShipmentById,
  insertLot,
  insertShipment,
  listLots,
  revertShipment,
  transaction,
} from './db.ts';

/** いまの時刻を返す。テストと STOCKLEAF_NOW で差し替える。 */
export type Clock = () => Date;

type Body = Record<string, unknown>;

interface Registered<T> {
  /** 同じ操作IDで登録済みだったときは false */
  created: boolean;
  result: T;
}

/** 要求を断る理由。そのまま応答になる */
export class RequestError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;

  constructor(status: 400 | 403 | 404 | 409, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function receiveLot(db: Database, clock: Clock, body: Body): Registered<ReceivedLot> {
  return registerOnce(db, body, findLot, (operationId) => {
    const { values, fields } = validateLot(body, toJstDate(clock()));
    if (fields) throw invalidInput(fields);
    return insertLot(db, values, operationId);
  });
}

/** 配布できるロットから、期限の早い順に取り出す。足りなければ、何も変えずに断る。 */
export function ship(db: Database, clock: Clock, body: Body): Registered<RegisteredShipment> {
  return registerOnce(db, body, findShipment, (operationId) => {
    const { values, fields } = validateShipment(body);
    if (fields) throw invalidInput(fields);

    const now = clock();
    const today = toJstDate(now);
    const lots = listLots(db).filter((lot) => lot.itemId === values.itemId && !isExpired(lot.expiresOn, today));
    const allocations = allocate(lots, values.quantity);
    if (!allocations) throw insufficientStock(values.itemId, lots);
    return insertShipment(db, { ...values, shippedAt: now.toISOString(), allocations }, operationId);
  });
}

/** 出庫を取り消し、内訳のとおりに元のロットへ戻す。できるのは、1件の出庫につき一度だけ。 */
export function cancelShipment(db: Database, id: number): Shipment {
  return transaction(db, () => {
    const shipment = findShipmentById(db, id);
    if (!shipment) throw new RequestError(404, 'not_found', '指定された出庫は見つかりませんでした。');
    if (shipment.status === 'cancelled') {
      throw new RequestError(409, 'already_cancelled', 'この出庫はすでに取消済みです。');
    }
    revertShipment(db, id);
    return { ...shipment, status: 'cancelled' };
  });
}

/** 同じ操作IDで登録済みなら、最初の結果を返す。なければ register で登録する。どちらも1つのトランザクションで行う。 */
function registerOnce<T>(
  db: Database,
  body: Body,
  find: (db: Database, operationId: string) => T | undefined,
  register: (operationId: string | null) => T,
): Registered<T> {
  const operationId = readOperationId(body);
  return transaction(db, () => {
    // 検証より先に確かめる。日付が変わったあとや、在庫を使い切ったあとの再送にも、最初の結果を返すため
    const registered = operationId === null ? undefined : find(db, operationId);
    return registered ? { created: false, result: registered } : { created: true, result: register(operationId) };
  });
}

function readOperationId({ operationId }: Body): string | null {
  if (operationId === undefined) return null;
  if (isOperationId(operationId)) return operationId;
  throw invalidInput({ operationId: '操作IDは、1〜100文字の文字列で指定してください。' });
}

function invalidInput(fields: Record<string, string>): RequestError {
  return new RequestError(400, 'invalid_input', '入力に誤りがあります。各項目の説明に沿って直してください。', fields);
}

function insufficientStock(itemId: ItemId, lots: Lot[]): RequestError {
  const { name } = ITEMS.find(({ id }) => id === itemId)!;
  const available = lots.reduce((sum, { remaining }) => sum + remaining, 0);
  return new RequestError(409, 'insufficient_stock', '配布可能な在庫が不足しています。', {
    // 画面で品目を変えても、次に送るまで残る。どの品目の数かが分かるように、名前を入れる
    quantity: available ? `いま出庫できる${name}は、${available}個までです。` : `いま出庫できる${name}はありません。`,
  });
}
