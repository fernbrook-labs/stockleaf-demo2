import { ConfigError } from './config.ts';

/** コマンドの処理を実行する。設定に誤りがあれば、理由だけを表示して終わる。 */
export function run(command: () => void): void {
  try {
    command();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
