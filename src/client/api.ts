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

export function fetchInventory(signal: AbortSignal): Promise<Inventory> {
  return request('/api/inventory', { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
}

export function postLot(input: LotInput & { operationId: string }): Promise<ReceivedLot> {
  return post('/api/lots', input);
}

export function postShipment(input: ShipmentInput & { operationId: string }): Promise<RegisteredShipment> {
  return post('/api/shipments', input);
}

export function postCancellation(shipmentId: number): Promise<Shipment> {
  return post(`/api/shipments/${shipmentId}/cancel`, {});
}

/** 登録1回分の操作ID。crypto.randomUUID() は、httpsかlocalhostで開いた画面でしか使えない */
export function createOperationId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body: unknown = await response.json();
  if (!response.ok) throw new RefusedError(response.status, (body as ApiError).error);
  return body as T;
}
