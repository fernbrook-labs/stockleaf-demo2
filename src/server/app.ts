import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { isExpired, toJstDate } from '../shared/dates.ts';
import type { ApiError, Inventory, Item, ItemStock, Lot } from '../shared/types.ts';
import { type Database, listItems, listLots } from './db.ts';

/** いまの時刻を返す。テストと STOCKLEAF_NOW で差し替える。 */
export type Clock = () => Date;

interface AppOptions {
  db: Database;
  clock: Clock;
  /** ビルドした画面のフォルダー。APIだけを使うときは省く */
  clientDir?: string;
}

export function createApp({ db, clock, clientDir }: AppOptions): Hono {
  const app = new Hono();

  // 画面をビルドし直したあとや、在庫が変わったあとに、ブラウザが古い内容を使わないようにする
  app.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/inventory', (c) => {
    const today = toJstDate(clock());
    // 集計も一覧も、1回で読んだロットから作る。途中でほかのサーバーが書き込んでも、食い違わない
    const lots = listLots(db);
    const inventory: Inventory = { today, items: summarize(listItems(db), lots, today), lots };
    return c.json(inventory);
  });

  if (clientDir) app.use(serveStatic({ root: clientDir }));

  app.notFound((c) => c.json(apiError('not_found', '指定された場所は見つかりませんでした。'), 404));

  app.onError((error, c) => {
    // 原因にはSQLやファイルの場所が含まれることがあるので、応答には入れない
    console.error(error);
    return c.json(apiError('internal_error', 'サーバーで問題が起きました。時間をおいて、もう一度お試しください。'), 500);
  });

  return app;
}

/** 品目ごとに、残数を配布可能と期限切れに分けて合計する。 */
function summarize(items: Item[], lots: Lot[], today: string): ItemStock[] {
  return items.map((item) => {
    const stock = { ...item, available: 0, expired: 0 };
    for (const lot of lots) {
      if (lot.itemId === item.id) stock[isExpired(lot.expiresOn, today) ? 'expired' : 'available'] += lot.remaining;
    }
    return stock;
  });
}

function apiError(code: string, message: string): ApiError {
  return { error: { code, message } };
}
