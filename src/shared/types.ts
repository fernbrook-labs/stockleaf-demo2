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

/**
 * 登録した入庫の内容。POST /api/lots の応答
 * 残数は出庫で変わるので含めない。再送への応答が、最初の応答と同じになる
 */
export type ReceivedLot = Omit<Lot, 'remaining'>;

/** 出庫の内訳。1つのロットから取り出した数量 */
export interface Allocation {
  lotId: number;
  /** ロットの期限。どの現物を取り出すかの手がかりになる */
  expiresOn: string;
  quantity: number;
}

/**
 * 登録した出庫の内容。POST /api/shipments の応答
 * 状態は取消で変わるので含めない。再送への応答が、最初の応答と同じになる
 */
export interface RegisteredShipment {
  id: number;
  itemId: ItemId;
  quantity: number;
  staff: string;
  /** 出庫した日時（UTCのISO 8601形式） */
  shippedAt: string;
  /** 期限の早い順で、同じ期限ならロットIDの小さい順 */
  allocations: Allocation[];
}

/** 出庫1件の記録 */
export interface Shipment extends RegisteredShipment {
  /** 出庫済みか取消済み。取り消しても、内訳は残る */
  status: 'shipped' | 'cancelled';
}

/** GET /api/inventory の応答 */
export interface Inventory {
  /** サーバーの時刻を日本時間で見た日付（YYYY-MM-DD） */
  today: string;
  /** 在庫がない品目も含む */
  items: ItemStock[];
  /** 残数が1個以上のロット。期限の早い順で、同じ期限ならIDの小さい順 */
  lots: Lot[];
  /** 取消済みを含むすべての出庫。新しい順で、同じ時刻ならIDの大きい順 */
  shipments: Shipment[];
}

/** 失敗したときの応答 */
export interface ApiError {
  error: {
    code: string;
    /** 画面にそのまま表示できる日本語 */
    message: string;
    /** 入力の誤りと、在庫の不足のときに付く。項目の名前と、直し方 */
    fields?: Record<string, string>;
  };
}
