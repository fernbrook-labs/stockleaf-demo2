import { serveStatic } from '@hono/node-server/serve-static';
import { type Context, Hono } from 'hono';
import { isExpired, toJstDate } from '../shared/dates.ts';
import type { ApiError, Inventory, Item, ItemStock, Lot } from '../shared/types.ts';
import { type Database, listItems, listLots, listShipments, snapshot } from './db.ts';
import { cancelShipment, type Clock, receiveLot, RequestError, ship } from './operations.ts';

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

  // ログインがないので、ほかのサイトを開いたブラウザに、在庫を書き換えさせない。
  // ブラウザは、POSTに送り元（Origin）を必ず付ける。curl などの、送り元がない要求は受け付ける
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('Origin');
    if (origin !== undefined && URL.parse(origin)?.host !== c.req.header('Host')) {
      throw new RequestError(403, 'cross_origin', 'ほかのサイトからの操作は受け付けません。');
    }
    await next();
  });

  app.get('/api/inventory', (c) => {
    const today = toJstDate(clock());
    const inventory = snapshot(db, (): Inventory => {
      const lots = listLots(db);
      return { today, items: summarize(listItems(db), lots, today), lots, shipments: listShipments(db) };
    });
    return c.json(inventory);
  });

  app.post('/api/lots', async (c) => {
    const { created, result } = receiveLot(db, clock, await readBody(c));
    return c.json(result, created ? 201 : 200);
  });

  app.post('/api/shipments', async (c) => {
    const { created, result } = ship(db, clock, await readBody(c));
    return c.json(result, created ? 201 : 200);
  });

  app.post('/api/shipments/:id{[1-9][0-9]*}/cancel', (c) => c.json(cancelShipment(db, Number(c.req.param('id')))));

  if (clientDir) app.use(serveStatic({ root: clientDir }));

  app.notFound((c) => c.json(apiError('not_found', '指定された場所は見つかりませんでした。'), 404));

  app.onError((error, c) => {
    if (error instanceof RequestError) {
      return c.json(apiError(error.code, error.message, error.fields), error.status);
    }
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

function apiError(code: string, message: string, fields?: Record<string, string>): ApiError {
  return { error: { code, message, ...(fields && { fields }) } };
}

async function readBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RequestError(400, 'invalid_body', '送られた内容を読み取れませんでした。JSONのオブジェクトで送ってください。');
  }
  return body as Record<string, unknown>;
}
