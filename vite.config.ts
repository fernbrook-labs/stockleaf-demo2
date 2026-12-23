import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // 画面のテスト（tests/e2e）は Playwright で実行する
    include: ['tests/{unit,api}/**/*.test.ts'],
    setupFiles: ['tests/helpers/vitest.setup.ts'],
    execArgv: ['--disable-warning=ExperimentalWarning'],
    testTimeout: 20_000,
  },
});
