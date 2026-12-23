import { readDbFile } from './config.ts';
import { openDatabase, resetDatabase } from './db.ts';
import { run } from './run.ts';

run(() => {
  const dbFile = readDbFile(process.env);
  const db = openDatabase(dbFile);
  resetDatabase(db);
  db.close();
  console.log(`すべてのデータを消して、最初の状態に戻しました: ${dbFile}`);
});
