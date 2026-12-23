import { formatDate } from '../shared/dates.ts';
import type { Allocation } from '../shared/types.ts';

/** 出庫の内訳。どのロットから何個取り出したかを、すべて並べる */
export function Breakdown({ allocations }: { allocations: Allocation[] }) {
  return (
    <ul className="breakdown">
      {allocations.map(({ lotId, expiresOn, quantity }) => (
        <li key={lotId}>
          ロットID {lotId}：{quantity}個 <span>期限 {formatDate(expiresOn)}</span>
        </li>
      ))}
    </ul>
  );
}
