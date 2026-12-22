import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { createApp } from '../../src/server/app.ts';
import { type Database, initializeDatabase, openDatabase } from '../../src/server/db.ts';
import { tempDbFile } from './temp.ts';

interface Options {
  /** 省くと、このサーバー専用のDBを作る。同じ場所を渡すと、複数のサーバーが同じDBを使う */
  dbFile?: string;
  now?: string;
  clientDir?: string;
}

export interface TestServer {
  url: string;
  db: Database;
  dbFile: string;
  /** サーバーを動かしたまま、時刻を変える */
  setNow: (now: string) => void;
  stop: () => Promise<void>;
}

/** テストと同じプロセスで、APIを空きポートに起動する。 */
export async function startServer(options: Options = {}): Promise<TestServer> {
  const dbFile = options.dbFile ?? tempDbFile();
  let now = new Date(options.now ?? '2026-12-22T09:00:00+09:00');
  const db = openDatabase(dbFile);
  initializeDatabase(db);
  const app = createApp({ db, clock: () => now, ...(options.clientDir && { clientDir: options.clientDir }) });
  const server = await new Promise<Server>((resolve) => {
    const started = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, () => resolve(started as Server));
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    db,
    dbFile,
    setNow: (value) => {
      now = new Date(value);
    },
    stop: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      db.close();
    },
  };
}
