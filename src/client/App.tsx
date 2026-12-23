import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { formatDate } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { ReceivedLot, Shipment } from '../shared/types.ts';
import type { LotInput, ShipmentInput } from '../shared/validation.ts';
import { Breakdown } from './Breakdown.tsx';
import { CancelDialog } from './CancelDialog.tsx';
import { Icon } from './Icon.tsx';
import { ItemFilter } from './ItemFilter.tsx';
import { LotTable } from './LotTable.tsx';
import { Notice } from './Notice.tsx';
import { ReceiveDialog } from './ReceiveDialog.tsx';
import type { Sent } from './RegisterDialog.tsx';
import { ShipDialog } from './ShipDialog.tsx';
import { ShipmentTable } from './ShipmentTable.tsx';
import { StockSummary } from './StockSummary.tsx';
import { useInventory } from './useInventory.ts';

/** 直前の操作の結果。次の結果が出るまで表示する */
interface Outcome {
  /** 入庫か出庫に成功した */
  registered?: ReactNode;
  /** 登録した出庫。再送したときは、すでに取り消されていることがある */
  shipment?: Shipment;
  /** 取消に成功した */
  cancelled?: string;
  /** 取消を断られた */
  refused?: string;
}

export function App() {
  const { inventory, loading, failed, refresh } = useInventory();
  const [selected, setSelected] = useState<ItemId | null>(null);
  const [open, setOpen] = useState<'receive' | 'ship' | null>(null);
  const [unsettledLot, setUnsettledLot] = useState<Sent<LotInput> | null>(null);
  const [unsettledShipment, setUnsettledShipment] = useState<Sent<ShipmentInput> | null>(null);
  const [cancelling, setCancelling] = useState<Shipment | null>(null);
  const [outcome, setOutcome] = useState<Outcome>({});
  const refreshButton = useRef<HTMLButtonElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);

  // 再試行に成功すると、押したボタンが知らせごと消える。失われたフォーカスを、同じ働きの「最新に更新」に移す。
  // 待つ間に下へスクロールしていることがあるので、見ている場所は動かさない
  useLayoutEffect(() => {
    if (!failed && document.activeElement === document.body) refreshButton.current?.focus({ preventScroll: true });
  }, [failed]);

  const itemName = (itemId: ItemId) => inventory!.items.find(({ id }) => id === itemId)!.name;

  function openForm(name: 'receive' | 'ship') {
    setOpen(name);
    // 期限の範囲と配布可能数を、最新にする
    refresh();
  }

  function finish(itemId: ItemId, result: Outcome) {
    setOpen(null);
    setOutcome(result);
    // 登録した品目が、絞り込みで隠れないようにする。「全品目」のときは変えない
    setSelected((current) => current && itemId);
    refresh();
  }

  function handleReceived(lot: ReceivedLot) {
    setUnsettledLot(null);
    finish(lot.itemId, {
      registered: (
        <p>
          {itemName(lot.itemId)}を{lot.quantity}個入庫しました（ロットID {lot.id}、期限 {formatDate(lot.expiresOn)}）。
        </p>
      ),
    });
  }

  function handleShipped(shipment: Shipment) {
    setUnsettledShipment(null);
    finish(shipment.itemId, {
      shipment,
      registered: (
        <div>
          <p>
            {itemName(shipment.itemId)}を{shipment.quantity}個出庫しました（出庫ID {shipment.id}
            ）。取り出すロットは次のとおりです。
          </p>
          <Breakdown allocations={shipment.allocations} withExpiry />
        </div>
      ),
    });
  }

  function handleFailed() {
    setOutcome({});
    refresh();
  }

  /** 取消の確認を閉じる。押したボタンは取消のあとでなくなるので、フォーカスを出庫履歴の見出しに移す */
  function finishCancel(result: Outcome) {
    flushSync(() => {
      setCancelling(null);
      setOutcome(result);
    });
    historyHeading.current!.focus();
    refresh();
  }

  // 取り消された出庫の在庫は、減っていない。「出庫しました」と示すと、現物を渡してしまう。
  // 一覧の更新は遅れたり失敗したりするので、登録のときに分かった状態も見る
  const { shipment } = outcome;
  const revoked =
    shipment &&
    [shipment, ...inventory!.shipments].some(({ id, status }) => id === shipment.id && status === 'cancelled');

  const form = { itemId: selected, onFailed: handleFailed };

  const fetchFailure = failed && (
    <Notice kind="failed">
      <p>
        {inventory
          ? '最新の情報を取得できませんでした。表示中の内容は古い可能性があります。'
          : '情報を取得できませんでした。サーバーが動いているか確かめて、もう一度お試しください。'}
      </p>
      {/* 取得し直している間も残す。押したボタンが消えると、フォーカスが失われる */}
      <button type="button" className="button" onClick={refresh}>
        {loading ? '再試行しています…' : '再試行'}
      </button>
    </Notice>
  );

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
                <button ref={refreshButton} type="button" className="button button--on-band" onClick={refresh}>
                  <Icon name="refresh" />
                  最新に更新
                </button>
              </>
            )}
          </div>
          {/* 古い数を先に読ませないように、集計より上に出す */}
          {inventory && fetchFailure}
          {inventory && <StockSummary items={inventory.items} />}
        </div>
      </header>

      <main className="page">
        {!inventory && fetchFailure}
        {inventory && (
          <>
            <div role="status">
              {outcome.registered && !revoked && <Notice kind="done">{outcome.registered}</Notice>}
            </div>
            {revoked && (
              <Notice kind="failed">
                <p>
                  {itemName(shipment.itemId)}{shipment.quantity}個の出庫は、登録したあとに取り消されています（出庫ID {shipment.id}
                  ）。出庫するときは、もう一度登録してください。
                </p>
              </Notice>
            )}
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
            <ShipmentTable
              inventory={inventory}
              selected={selected}
              headingRef={historyHeading}
              notice={
                <>
                  <div role="status">
                    {outcome.cancelled && (
                      <Notice kind="done">
                        <p>{outcome.cancelled}</p>
                      </Notice>
                    )}
                  </div>
                  {outcome.refused && (
                    <Notice kind="failed">
                      <p>{outcome.refused}</p>
                    </Notice>
                  )}
                  {/* 更新の失敗は画面の上に示すので、下のほうにある出庫履歴では気づきにくい */}
                  {failed && <p className="stale">最新の情報を取得できなかったので、下の履歴は古い可能性があります。</p>}
                </>
              }
              onCancel={setCancelling}
            />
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
            {cancelling && (
              <CancelDialog
                shipment={cancelling}
                itemName={itemName(cancelling.itemId)}
                onDone={() =>
                  finishCancel({
                    cancelled: `出庫ID ${cancelling.id}を取り消し、${itemName(cancelling.itemId)}${cancelling.quantity}個を元のロットに戻しました。`,
                  })
                }
                onRefused={(reason) => finishCancel({ refused: `${reason}（出庫ID ${cancelling.id}）` })}
                onFailed={handleFailed}
                onClose={(unknown) => {
                  // 確認を開いている間に取消済みになると、戻る先のボタンがない
                  const { status } = inventory.shipments.find(({ id }) => id === cancelling.id) ?? {};
                  if (unknown || status !== 'shipped') finishCancel({});
                  else setCancelling(null);
                }}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
