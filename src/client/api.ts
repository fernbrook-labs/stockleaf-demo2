import type { Inventory } from '../shared/types.ts';

export async function fetchInventory(signal?: AbortSignal): Promise<Inventory> {
  const response = await fetch('/api/inventory', { signal: signal ?? null });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as Inventory;
}
