import type { ApiError, Inventory, ReceivedLot, RegisteredShipment, Shipment } from '../shared/types.ts';
import type { LotInput, ShipmentInput } from '../shared/validation.ts';

/** これより長く応答がなければ、失敗とみなす。送信中や読み込み中のまま、操作できなくなるのを防ぐ */
const TIMEOUT_MS = 15_000;

/** サーバーが理由を付けて断った。通信の失敗や時間切れと違い、この要求では登録されていないことが確かである */
export class RefusedError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;

  constructor(status: number, { message, fields = {} }: ApiError['error']) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export async function fetchInventory(signal: AbortSignal): Promise<Inventory> {
  const { body } = await request<Inventory>('/api/inventory', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  return body;
}

export async function postLot(input: LotInput & { operationId: string }): Promise<ReceivedLot> {
  const { body } = await post<ReceivedLot>('/api/lots', input);
  return body;
}

/**
 * 出庫を登録し、いまの状態を付けて返す。
 * 再送には、最初の登録結果がHTTP 200で返る。そのあと取り消されていることがあるので、履歴で確かめる。
 * 確かめられなければ、応答が失われたときと同じ「結果が分からない」失敗にする。
 */
export async function postShipment(input: ShipmentInput & { operationId: string }): Promise<Shipment> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const { status, body } = await post<RegisteredShipment>('/api/shipments', input, signal);
  if (status === 201) return { ...body, status: 'shipped' };
  const latest = await fetchInventory(signal).catch(() => null);
  const shipment = latest?.shipments.find(({ id }) => id === body.id);
  if (!shipment) throw new Error('再送した出庫の、いまの状態を確かめられない');
  return shipment;
}

export async function postCancellation(shipmentId: number): Promise<void> {
  await post<Shipment>(`/api/shipments/${shipmentId}/cancel`, {});
}

/** 登録1回分の操作ID。crypto.randomUUID() は、httpsかlocalhostで開いた画面でしか使えない */
export function createOperationId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Success<T> {
  status: number;
  body: T;
}

function post<T>(path: string, body: unknown, signal = AbortSignal.timeout(TIMEOUT_MS)): Promise<Success<T>> {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

async function request<T>(path: string, init: RequestInit): Promise<Success<T>> {
  const response = await fetch(path, init);
  const body: unknown = await response.json();
  if (!response.ok) throw new RefusedError(response.status, (body as ApiError).error);
  return { status: response.status, body: body as T };
}
