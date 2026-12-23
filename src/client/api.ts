import type { Inventory } from '../shared/types.ts';

/** これより長く応答がなければ、失敗とみなす。送信中や読み込み中のまま、操作できなくなるのを防ぐ */
const TIMEOUT_MS = 15_000;

export async function fetchInventory(signal: AbortSignal): Promise<Inventory> {
  const response = await fetch('/api/inventory', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as Inventory;
}
