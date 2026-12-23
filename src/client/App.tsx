import { useState } from 'react';
import { formatDate } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { ReceivedLot } from '../shared/types.ts';
import { Icon } from './Icon.tsx';
import { ItemFilter } from './ItemFilter.tsx';
import { LotTable } from './LotTable.tsx';
import { ReceiveDialog, type Sent } from './ReceiveDialog.tsx';
import { StockSummary } from './StockSummary.tsx';
import { useInventory } from './useInventory.ts';

export function App() {
  const { inventory, loading, failed, refresh } = useInventory();
  const [selected, setSelected] = useState<ItemId | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [unsettled, setUnsettled] = useState<Sent | null>(null);
  /** 成功の知らせ */
  const [done, setDone] = useState<string | null>(null);

  function handleReceived(lot: ReceivedLot) {
    const item = inventory!.items.find(({ id }) => id === lot.itemId)!;
    setReceiving(false);
    setUnsettled(null);
    setDone(
      `${item.name}を${lot.quantity}${item.unit}入庫しました（ロットID ${lot.id}、期限 ${formatDate(lot.expiresOn)}）。`,
    );
    // 登録した品目が、絞り込みで隠れないようにする。「全品目」のときは変えない
    setSelected((current) => current && lot.itemId);
    refresh();
  }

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
                <p>{done}</p>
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
              <button type="button" className="button" onClick={() => setReceiving(true)}>
                <Icon name="receive" />
                入庫する
              </button>
            </div>
            <ItemFilter items={inventory.items} selected={selected} onSelect={setSelected} />
            <LotTable inventory={inventory} selected={selected} />
            {receiving && (
              <ReceiveDialog
                items={inventory.items}
                today={inventory.today}
                itemId={selected}
                unsettled={unsettled}
                onDone={handleReceived}
                onFailed={() => {
                  setDone(null);
                  refresh();
                }}
                onClose={(next) => {
                  setUnsettled(next);
                  setReceiving(false);
                }}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
