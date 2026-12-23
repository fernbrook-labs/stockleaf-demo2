import { useCallback, useEffect, useState } from 'react';
import type { Inventory } from '../shared/types.ts';
import { fetchInventory } from './api.ts';

/**
 * 画面に出す情報を取得する。
 * inventory は最後に取得できた内容で、更新に失敗しても残る。
 * failed は最後に終わった取得の結果で、取得し直している間も変わらない。
 */
export function useInventory() {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // 取得し直すと、前の取得は中止する。遅れて届いた古い応答で、新しい表示を上書きしない
    const controller = new AbortController();
    const finish = (latest: Inventory | null) => {
      if (controller.signal.aborted) return;
      if (latest) setInventory(latest);
      setFailed(latest === null);
      setLoading(false);
    };
    fetchInventory(controller.signal).then(finish, () => finish(null));
    return () => controller.abort();
  }, [attempt]);

  const refresh = useCallback(() => {
    setLoading(true);
    setAttempt((count) => count + 1);
  }, []);

  return { inventory, loading, failed, refresh };
}
