import type { Allocation, Lot } from '../shared/types.ts';

/** 渡された順に、足りるまでロットから取り出す。合計が数量に足りなければ null を返す。 */
export function allocate(lots: Pick<Lot, 'id' | 'expiresOn' | 'remaining'>[], quantity: number): Allocation[] | null {
  const allocations: Allocation[] = [];
  let shortage = quantity;
  for (const { id, expiresOn, remaining } of lots) {
    if (shortage === 0) break;
    const taken = Math.min(remaining, shortage);
    allocations.push({ lotId: id, expiresOn, quantity: taken });
    shortage -= taken;
  }
  return shortage === 0 ? allocations : null;
}
