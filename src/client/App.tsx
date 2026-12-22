import { useEffect, useState } from 'react';
import { formatDate } from '../shared/dates.ts';
import type { Inventory } from '../shared/types.ts';
import { fetchInventory } from './api.ts';

export function App() {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchInventory(controller.signal).then(setInventory, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>StockLeaf</h1>
      <p>食品ストック台帳</p>
      {inventory && (
        <p>
          今日 <time dateTime={inventory.today}>{formatDate(inventory.today)}</time>
        </p>
      )}
      {!inventory && !failed && <p role="status">読み込んでいます…</p>}
      {failed && <p role="alert">情報を取得できませんでした。サーバーが動いているか確かめて、ページを開き直してください。</p>}
    </main>
  );
}
