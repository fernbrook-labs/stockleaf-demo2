import type { ItemId } from './items.ts';

export interface Item {
  id: ItemId;
  name: string;
  unit: string;
}

/** 品目と、残数の合計 */
export interface ItemStock extends Item {
  /** 配布可能数。期限が今日以降のロットの残数の合計 */
  available: number;
  /** 期限切れ数。期限が昨日以前のロットの残数の合計 */
  expired: number;
}

/** 入庫1回分の在庫 */
export interface Lot {
  id: number;
  itemId: ItemId;
  /** 配布できる最後の日（YYYY-MM-DD） */
  expiresOn: string;
  /** 入庫数。出庫しても変わらない */
  quantity: number;
  remaining: number;
  staff: string;
}

/** GET /api/inventory の応答 */
export interface Inventory {
  /** サーバーの時刻を日本時間で見た日付（YYYY-MM-DD） */
  today: string;
  /** 在庫がない品目も含む */
  items: ItemStock[];
  /** 残数が1個以上のロット。期限の早い順で、同じ期限ならIDの小さい順 */
  lots: Lot[];
}

/** 失敗したときの応答 */
export interface ApiError {
  error: {
    code: string;
    /** 画面にそのまま表示できる日本語 */
    message: string;
  };
}
