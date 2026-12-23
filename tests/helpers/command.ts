import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const START_TIMEOUT_MS = 10_000;
const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

type CommandName = 'start' | 'db:init' | 'db:reset';

interface Options {
  /** 開発中のDBを書き換えないよう、必ず指定する */
  dbFile: string;
  env?: Record<string, string>;
}

/**
 * package.json のコマンドを、npm を挟まずに起動する。
 * npm を挟むと、止めたときに子のプロセスが残ることがある。
 */
function spawnCommand(name: CommandName, { dbFile, env }: Options): ChildProcess {
  const [program, ...args] = scripts[name]!.split(' ');
  if (program !== 'node') throw new Error(`${name} が node のコマンドではありません`);
  const inherited = Object.entries(process.env).filter(
    ([key]) => key !== 'PORT' && key !== 'HOST' && !key.startsWith('STOCKLEAF_'),
  );
  return spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...Object.fromEntries(inherited), PORT: '0', STOCKLEAF_DB: dbFile, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function collect(child: ChildProcess): { stdout: string; stderr: string } {
  const output = { stdout: '', stderr: '' };
  child.stdout!.setEncoding('utf8').on('data', (text: string) => (output.stdout += text));
  child.stderr!.setEncoding('utf8').on('data', (text: string) => (output.stderr += text));
  return output;
}

/** コマンドを最後まで実行する。 */
export async function runCommand(name: CommandName, options: Options) {
  const child = spawnCommand(name, options);
  const output = collect(child);
  const [code] = (await once(child, 'close')) as [number | null];
  return { code, ...output };
}

/** npm start と同じコマンドで、サーバーを別のプロセスとして起動する。 */
export async function startProcess(options: Options) {
  const child = spawnCommand('start', options);
  const output = collect(child);
  const closed = once(child, 'close');
  const stop = async () => {
    child.kill();
    await closed;
  };

  const url = await new Promise<string>((resolve, reject) => {
    const fail = (reason: string) => reject(new Error(`${reason}\n${output.stdout}${output.stderr}`));
    const timer = setTimeout(() => {
      child.kill();
      fail('サーバーが時間内に起動しませんでした');
    }, START_TIMEOUT_MS);
    child.once('close', () => {
      clearTimeout(timer);
      fail('サーバーが起動せずに終了しました');
    });
    child.stdout!.on('data', () => {
      const port = /http:\/\/[^\s:]+:(\d+)/.exec(output.stdout)?.[1];
      if (!port) return;
      clearTimeout(timer);
      resolve(`http://127.0.0.1:${port}`);
    });
  });
  return { url, output, stop };
}
