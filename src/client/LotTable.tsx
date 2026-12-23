import { formatDate, isExpired } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { Inventory, Lot } from '../shared/types.ts';
import { Icon } from './Icon.tsx';
import { type Column, ITEM_COLUMN, Ledger } from './Ledger.tsx';

const COLUMNS: Column<Lot & { expired: boolean }>[] = [
  { label: 'ロットID', className: 'number', render: (lot) => lot.id },
  ITEM_COLUMN,
  { label: '期限', render: (lot) => formatDate(lot.expiresOn) },
  { label: '入庫数', className: 'number', render: (lot, item) => lot.quantity + item.unit },
  { label: '残数', className: 'number strong', render: (lot, item) => lot.remaining + item.unit },
  { label: '担当者', className: 'long', render: (lot) => lot.staff },
  {
    label: '配布可否',
    className: 'state',
    render: ({ expired }) => (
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
  return (
    <Ledger
      title="在庫一覧"
      subject="在庫"
      columns={COLUMNS}
      rows={lots.map((lot) => ({ ...lot, expired: isExpired(lot.expiresOn, today) }))}
      rowClass={({ expired }) => (expired ? 'expired' : undefined)}
      items={items}
      selected={selected}
    />
  );
}
