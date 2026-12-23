import { readDbFile } from './config.ts';
import { initializeDatabase, openDatabase } from './db.ts';
import { run } from './run.ts';

run(() => {
  const dbFile = readDbFile(process.env);
  const db = openDatabase(dbFile);
  initializeDatabase(db);
  db.close();
  console.log(`DBを初期化しました: ${dbFile}`);
});
