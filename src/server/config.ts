import path from 'node:path';
import { isRealDate } from '../shared/dates.ts';

type Env = Record<string, string | undefined>;

export interface Config {
  port: number;
  host: string;
  dbFile: string;
  /** サーバーの時刻を固定する時刻。実際の時刻を使うときは null */
  fixedNow: Date | null;
}

/** 環境変数の値が正しくない。message は、利用者に見せる理由 */
export class ConfigError extends Error {}

export const ROOT = path.resolve(import.meta.dirname, '../..');

const DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{3})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

export function readDbFile(env: Env): string {
  const value = env.STOCKLEAF_DB;
  if (value === undefined) return path.join(ROOT, 'data', 'stockleaf.db');
  if (value.trim() === '') throw new ConfigError('STOCKLEAF_DB が空です。SQLiteファイルの場所を指定してください。');
  return path.resolve(value);
}

export function readConfig(env: Env): Config {
  return {
    port: readPort(env.PORT),
    host: readHost(env.HOST),
    dbFile: readDbFile(env),
    fixedNow: readNow(env.STOCKLEAF_NOW),
  };
}

function readPort(value: string | undefined): number {
  if (value === undefined) return 3000;
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) {
    throw new ConfigError(`PORT の値「${value}」が正しくありません。0〜65535の整数を指定してください。`);
  }
  return Number(value);
}

function readHost(value: string | undefined): string {
  if (value === undefined) return '127.0.0.1';
  // 空のまま渡すと、Node.js はすべてのアドレスで待ち受けてしまう
  if (value.trim() === '') throw new ConfigError('HOST が空です。待ち受けるアドレスを指定してください。');
  return value;
}

function readNow(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const date = DATE_TIME.exec(value)?.[1];
  if (!date || !isRealDate(date)) {
    throw new ConfigError(
      `STOCKLEAF_NOW の値「${value}」が正しくありません。2026-12-23T09:00:00+09:00 のように、時差付きで指定してください。`,
    );
  }
  return new Date(value);
}
