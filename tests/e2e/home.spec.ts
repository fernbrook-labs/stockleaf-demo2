import { expect, test } from '@playwright/test';
import { startProcess } from '../helpers/command.ts';
import { tempDbFile } from '../helpers/temp.ts';

test.use({ timezoneId: 'America/Los_Angeles' });

test('アプリ名と、サーバーの時刻から決まる今日の日付を表示し、ほかのサーバーとは通信しない', async ({ page }) => {
  const server = await startProcess({
    dbFile: tempDbFile(),
    // 実際の今日と重ならない日付にする。UTCでもロサンゼルスでも2月29日、日本時間では3月1日
    env: { STOCKLEAF_NOW: '2020-02-29T15:00:00Z', TZ: 'America/Los_Angeles' },
  });
  try {
    const contacted: string[] = [];
    page.on('request', (request) => contacted.push(request.url()));
    page.on('websocket', (socket) => contacted.push(socket.url()));

    await page.goto(server.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('StockLeaf');
    await expect(page.getByText('2020年3月1日')).toBeVisible();

    expect(contacted.length).toBeGreaterThan(1);
    expect(contacted.filter((url) => new URL(url).origin !== server.url && !url.startsWith('data:'))).toEqual([]);
  } finally {
    await server.stop();
  }
});

test('取得に失敗すると、日本語で説明し、日付は表示しない', async ({ page }) => {
  const server = await startProcess({ dbFile: tempDbFile() });
  try {
    await page.route('**/api/inventory', (route) => route.abort());
    await page.goto(server.url);
    await expect(page.getByRole('alert')).toContainText('情報を取得できませんでした');
    await expect(page.locator('time')).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test('画面を配るサーバーでも、ない場所と、画面のフォルダーの外は404になる', async ({ request }) => {
  const server = await startProcess({ dbFile: tempDbFile() });
  try {
    for (const path of ['/unknown', '/api/unknown', '/..%2fpackage.json']) {
      const response = await request.get(server.url + path);
      expect([path, response.status()]).toEqual([path, 404]);
    }
  } finally {
    await server.stop();
  }
});
