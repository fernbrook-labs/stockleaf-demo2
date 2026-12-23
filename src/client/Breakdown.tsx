import { formatDate } from '../shared/dates.ts';
import type { Allocation } from '../shared/types.ts';

interface Props {
  allocations: Allocation[];
  /** 現物を探す手がかりとして、ロットの期限も示す */
  withExpiry?: boolean;
}

/** 出庫の内訳。どのロットから何個取り出したかを、すべて並べる */
export function Breakdown({ allocations, withExpiry = false }: Props) {
  return (
    <ul className="breakdown">
      {allocations.map(({ lotId, expiresOn, quantity }) => (
        <li key={lotId}>
          ロットID {lotId}：{quantity}個 {withExpiry && <span>期限 {formatDate(expiresOn)}</span>}
        </li>
      ))}
    </ul>
  );
}
