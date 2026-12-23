import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const folders: string[] = [];

/** まだ存在しないDBのファイル名を返す。フォルダーもまだない場所にする。 */
export function tempDbFile(): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'stockleaf-'));
  folders.push(folder);
  return path.join(folder, 'data', 'test.db');
}

export function removeTempFolders(): void {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

// Playwright ではここで消える。Vitest は exit を待たずにプロセスを止めるので、vitest.setup.ts で消す
process.once('exit', removeTempFolders);
