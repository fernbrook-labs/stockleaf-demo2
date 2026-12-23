import { type ReactNode, useState } from 'react';
import { formatDate } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { ReceivedLot, RegisteredShipment } from '../shared/types.ts';
import type { LotInput, ShipmentInput } from '../shared/validation.ts';
import { Breakdown } from './Breakdown.tsx';
import { Icon } from './Icon.tsx';
import { ItemFilter } from './ItemFilter.tsx';
import { LotTable } from './LotTable.tsx';
import { ReceiveDialog } from './ReceiveDialog.tsx';
import type { Sent } from './RegisterDialog.tsx';
import { ShipDialog } from './ShipDialog.tsx';
import { ShipmentTable } from './ShipmentTable.tsx';
import { StockSummary } from './StockSummary.tsx';
import { useInventory } from './useInventory.ts';

export function App() {
  const { inventory, loading, failed, refresh } = useInventory();
  const [selected, setSelected] = useState<ItemId | null>(null);
  const [open, setOpen] = useState<'receive' | 'ship' | null>(null);
  const [unsettledLot, setUnsettledLot] = useState<Sent<LotInput> | null>(null);
  const [unsettledShipment, setUnsettledShipment] = useState<Sent<ShipmentInput> | null>(null);
  /** 成功の知らせ */
  const [done, setDone] = useState<ReactNode>(null);

  /** 「さば缶を5個」の形にする */
  function describe(itemId: ItemId, quantity: number): string {
    const item = inventory!.items.find(({ id }) => id === itemId)!;
    return `${item.name}を${quantity}${item.unit}`;
  }

  function openForm(name: 'receive' | 'ship') {
    setOpen(name);
    // 期限の範囲と配布可能数を、最新にする
    refresh();
  }

  function finish(itemId: ItemId, message: ReactNode) {
    setOpen(null);
    setDone(message);
    // 登録した品目が、絞り込みで隠れないようにする。「全品目」のときは変えない
    setSelected((current) => current && itemId);
    refresh();
  }

  function handleReceived(lot: ReceivedLot) {
    setUnsettledLot(null);
    finish(
      lot.itemId,
      <p>
        {describe(lot.itemId, lot.quantity)}入庫しました（ロットID {lot.id}、期限 {formatDate(lot.expiresOn)}）。
      </p>,
    );
  }

  function handleShipped(shipment: RegisteredShipment) {
    setUnsettledShipment(null);
    finish(
      shipment.itemId,
      <div>
        <p>
          {describe(shipment.itemId, shipment.quantity)}出庫しました（出庫ID {shipment.id}）。取り出すロットは次のとおりです。
        </p>
        <Breakdown allocations={shipment.allocations} withExpiry />
      </div>,
    );
  }

  const form = {
    itemId: selected,
    onFailed: () => {
      setDone(null);
      refresh();
    },
  };

  return (
    <>
      <header className="band">
        <div className="band__inner">
          <div className="masthead">
            <div className="masthead__name">
              <h1>StockLeaf</h1>
              <p>食品ストック台帳</p>
            </div>
            {/* 要素ごと出し入れすると読み上げられないことがあるので、常に置いて文だけを変える */}
            <p className="masthead__status" role="status">
              {loading && (inventory ? '更新しています…' : '読み込んでいます…')}
            </p>
            {inventory && (
              <>
                <p className="masthead__today">
                  今日 <time dateTime={inventory.today}>{formatDate(inventory.today)}</time>
                </p>
                <button type="button" className="button button--on-band" onClick={refresh}>
                  <Icon name="refresh" />
                  最新に更新
                </button>
              </>
            )}
          </div>
          {inventory && <StockSummary items={inventory.items} />}
        </div>
      </header>

      <main className="page">
        {inventory && (
          <div role="status">
            {done && (
              <div className="notice notice--done">
                <Icon name="available" />
                {done}
              </div>
            )}
          </div>
        )}
        {failed && (
          <div className="notice notice--failed" role="alert">
            <Icon name="warning" />
            <p>
              {inventory
                ? '最新の情報を取得できませんでした。表示中の内容は古い可能性があります。'
                : '情報を取得できませんでした。サーバーが動いているか確かめて、もう一度お試しください。'}
            </p>
            {/* 取得し直している間も残す。押したボタンが消えると、フォーカスが失われる */}
            <button type="button" className="button" onClick={refresh}>
              {loading ? '再試行しています…' : '再試行'}
            </button>
          </div>
        )}
        {inventory && (
          <>
            <div className="entrances">
              <button type="button" className="button" onClick={() => openForm('receive')}>
                <Icon name="receive" />
                入庫する
              </button>
              <button type="button" className="button button--main" onClick={() => openForm('ship')}>
                <Icon name="ship" />
                出庫する
              </button>
            </div>
            <ItemFilter items={inventory.items} selected={selected} onSelect={setSelected} />
            <LotTable inventory={inventory} selected={selected} />
            <ShipmentTable inventory={inventory} selected={selected} />
            {open === 'receive' && (
              <ReceiveDialog
                {...form}
                items={inventory.items}
                today={inventory.today}
                unsettled={unsettledLot}
                onDone={handleReceived}
                onClose={(unsettled) => {
                  setUnsettledLot(unsettled);
                  setOpen(null);
                }}
              />
            )}
            {open === 'ship' && (
              <ShipDialog
                {...form}
                items={inventory.items}
                unsettled={unsettledShipment}
                onDone={handleShipped}
                onClose={(unsettled) => {
                  setUnsettledShipment(unsettled);
                  setOpen(null);
                }}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
