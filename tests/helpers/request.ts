import type { ApiError, Inventory } from '../../src/shared/types.ts';

/** JSONを送り、状態コードと本文を返す。文字列は、そのまま本文にする。 */
export async function postJson<T>(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T & ApiError };
}

export async function getInventory(url: string): Promise<Inventory> {
  return (await (await fetch(`${url}/api/inventory`)).json()) as Inventory;
}
