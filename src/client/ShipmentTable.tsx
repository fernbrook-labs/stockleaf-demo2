import type { ReactNode, Ref } from 'react';
import { formatDateTime } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { Inventory, Shipment } from '../shared/types.ts';
import { Breakdown } from './Breakdown.tsx';
import { Icon } from './Icon.tsx';
import { type Column, ITEM_COLUMN, Ledger } from './Ledger.tsx';

const COLUMNS: Column<Shipment>[] = [
  { label: '出庫ID', className: 'number', render: (shipment) => shipment.id },
  {
    label: '出庫日時',
    render: ({ shippedAt }) => <time dateTime={shippedAt}>{formatDateTime(shippedAt)}</time>,
  },
  ITEM_COLUMN,
  { label: '数量', className: 'number strong', render: (shipment, item) => shipment.quantity + item.unit },
  { label: '担当者', className: 'long', render: (shipment) => shipment.staff },
  {
    label: '内訳',
    className: 'long',
    render: (shipment) => <Breakdown allocations={shipment.allocations} />,
  },
  {
    label: '状態',
    className: 'state',
    render: ({ status }) => (
      <span className="with-icon">
        <Icon name={status === 'cancelled' ? 'cancelled' : 'available'} />
        {status === 'cancelled' ? '取消済み' : '出庫済み'}
      </span>
    ),
  },
];

interface Props {
  inventory: Inventory;
  /** null は全品目 */
  selected: ItemId | null;
  headingRef: Ref<HTMLHeadingElement>;
  notice: ReactNode;
  /** 取消のボタンが押された */
  onCancel: (shipment: Shipment) => void;
}

export function ShipmentTable({ inventory: { items, shipments }, selected, headingRef, notice, onCancel }: Props) {
  const action: Column<Shipment> = {
    label: '操作',
    className: 'action',
    render: (shipment) =>
      shipment.status === 'shipped' && (
        <button
          type="button"
          className="button"
          aria-label={`取消（出庫ID ${shipment.id}）`}
          onClick={() => onCancel(shipment)}
        >
          取消
        </button>
      ),
  };
  return (
    <Ledger
      title="出庫履歴"
      headingRef={headingRef}
      notice={notice}
      subject="出庫の履歴"
      columns={[...COLUMNS, action]}
      rows={shipments}
      rowClass={({ status }) => (status === 'cancelled' ? 'cancelled' : undefined)}
      items={items}
      selected={selected}
    />
  );
}
