import type { ItemId } from './items.ts';

export interface Item {
  id: ItemId;
  name: string;
  unit: string;
}

/** GET /api/inventory の応答 */
export interface Inventory {
  /** サーバーの時刻を日本時間で見た日付（YYYY-MM-DD） */
  today: string;
  items: Item[];
}

/** 失敗したときの応答 */
export interface ApiError {
  error: {
    code: string;
    /** 画面にそのまま表示できる日本語 */
    message: string;
  };
}
