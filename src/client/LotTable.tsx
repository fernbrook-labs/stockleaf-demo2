import type { ReactNode } from 'react';
import { formatDate, isExpired } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { Inventory, Item, Lot } from '../shared/types.ts';
import { Icon } from './Icon.tsx';

interface Column {
  label: string;
  className?: string;
  render: (lot: Lot, item: Item, expired: boolean) => ReactNode;
}

const COLUMNS: Column[] = [
  { label: 'ロットID', className: 'number', render: (lot) => lot.id },
  {
    label: '品目',
    className: 'lead',
    render: (_, item) => (
      <span className="with-icon">
        <Icon name={item.id} />
        {item.name}
      </span>
    ),
  },
  { label: '期限', render: (lot) => formatDate(lot.expiresOn) },
  { label: '入庫数', className: 'number', render: (lot, item) => lot.quantity + item.unit },
  { label: '残数', className: 'number strong', render: (lot, item) => lot.remaining + item.unit },
  { label: '担当者', className: 'long', render: (lot) => lot.staff },
  {
    label: '配布可否',
    className: 'state',
    render: (_lot, _item, expired) => (
      <span className="with-icon">
        <Icon name={expired ? 'expired' : 'available'} />
        {expired ? '配布不可（期限切れ）' : '配布可能'}
      </span>
    ),
  },
];

interface Props {
  inventory: Inventory;
  /** null は全品目 */
  selected: ItemId | null;
}

export function LotTable({ inventory: { today, items, lots }, selected }: Props) {
  const shown = lots.filter((lot) => selected === null || lot.itemId === selected);
  const itemOf = (id: ItemId) => items.find((item) => item.id === id)!;

  // 狭い幅では、CSSで1行を縦に積む。display を変えても表として読み上げられるように、role を明示する
  return (
    <section className="section">
      <h2 id="lots-heading">在庫一覧</h2>
      {shown.length === 0 ? (
        <p className="empty">{selected === null ? '在庫はありません。' : `${itemOf(selected).name}の在庫はありません。`}</p>
      ) : (
        <table className="ledger" role="table" aria-labelledby="lots-heading">
          <thead role="rowgroup">
            <tr role="row">
              {COLUMNS.map(({ label, className }) => (
                <th key={label} role="columnheader" scope="col" className={className}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {shown.map((lot) => {
              const expired = isExpired(lot.expiresOn, today);
              return (
                <tr key={lot.id} role="row" className={expired ? 'expired' : undefined}>
                  {COLUMNS.map(({ label, className, render }) => (
                    <td key={label} role="cell" data-label={label} className={className}>
                      {render(lot, itemOf(lot.itemId), expired)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
