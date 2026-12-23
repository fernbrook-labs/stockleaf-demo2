import { existsSync } from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { ROOT, readConfig } from './config.ts';
import { initializeDatabase, openDatabase } from './db.ts';
import { run } from './run.ts';

run(() => {
  const { port, host, dbFile, fixedNow } = readConfig(process.env);

  const db = openDatabase(dbFile);
  initializeDatabase(db);

  const clientDir = path.join(ROOT, 'dist');
  const built = existsSync(clientDir);
  const app = createApp({ db, clock: () => fixedNow ?? new Date(), ...(built && { clientDir }) });
  const server = serve({ fetch: app.fetch, hostname: host, port }, (address) => {
    const name = ['127.0.0.1', '0.0.0.0'].includes(host) ? 'localhost' : host;
    console.log(`StockLeafを起動しました: http://${name}:${address.port}`);
    if (!built) console.log('画面がまだビルドされていません。npm run build を実行してから、起動し直してください。');
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error(`ポート${port}は、ほかのプログラムが使っています。PORT で別の番号を指定してください。`);
    process.exitCode = 1;
  });
});
