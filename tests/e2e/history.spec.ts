import path from 'node:path';
import { expect, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { insertLot, insertShipment } from '../helpers/data.ts';
import { registerForm } from '../helpers/form.ts';
import { filter, lotIds, shipmentIds, shipmentRows } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

const form = registerForm('出庫');

// 日本時間と日付が違う場所のブラウザでも、日本時間で表示する
test.use({ timezoneId: 'America/Los_Angeles' });

let server: TestServer;

test.beforeEach(async () => {
  server = await startServer({ now: '2026-12-22T09:05:00+09:00', clientDir: path.join(ROOT, 'dist') });
});

test.afterEach(async () => {
  await server.stop();
});

test('出庫を新しい順に、日本時間の日時、内訳、状態を付けて表示する', async ({ page }) => {
  insertLot(server.db, { id: 1, expiresOn: '2026-12-22', remaining: 0 });
  insertLot(server.db, { id: 2, expiresOn: '2026-12-23', remaining: 0 });
  insertLot(server.db, { id: 3, itemId: 'B', remaining: 0 });
  insertShipment(server.db, { id: 8, allocations: [[1, 1]], shippedAt: '2026-12-20T15:00:00.000Z' });
  insertShipment(server.db, { id: 9, allocations: [[2, 2], [1, 4]], shippedAt: '2026-12-21T14:59:59.999Z' });
  insertShipment(server.db, {
    id: 10,
    itemId: 'B',
    allocations: [[3, 5]],
    staff: '<b>太郎</b>&"',
    shippedAt: '2026-12-21T14:59:59.999Z',
    status: 'cancelled',
  });
  await page.goto(server.url);
  await expect(shipmentIds(page)).toHaveText(['10', '9', '8']);
  await expect(page.getByRole('table', { name: '出庫履歴' }).getByRole('columnheader')).toHaveText([
    '出庫ID',
    '出庫日時',
    '品目',
    '数量',
    '担当者',
    '内訳',
    '状態',
    '操作',
  ]);
  const cells = (index: number) => shipmentRows(page).nth(index).getByRole('cell');
  const cancelled = ['10', '2026年12月21日 23:59', 'さば缶', '5個', '<b>太郎</b>&"', 'ロットID 3：5個', '取消済み', ''];
  await expect(cells(0)).toHaveText(cancelled);
  await expect(cells(1)).toHaveText([
    '9',
    '2026年12月21日 23:59',
    'パックごはん',
    '6個',
    '青木',
    'ロットID 1：4個 ロットID 2：2個',
    '出庫済み',
    '取消',
  ]);
  await expect(cells(2).nth(1)).toHaveText('2026年12月21日 00:00');
});

test('出庫に成功すると、履歴の先頭に自動で加わる', async ({ page }) => {
  insertLot(server.db, { quantity: 10, remaining: 9 });
  insertShipment(server.db, { allocations: [[1, 1]] });
  await page.goto(server.url);
  await expect(shipmentIds(page)).toHaveText(['1']);
  await form.open(page);
  await form.fill(page, { item: 'パックごはん', quantity: '4', staff: '佐藤' });
  await form.submit(page).click();
  await expect(shipmentIds(page)).toHaveText(['2', '1']);
  await expect(shipmentRows(page).first()).toContainText('2026年12月22日 09:05');
  await expect(shipmentRows(page).first()).toContainText('ロットID 1：4個');
});

test('品目を切り替えると、在庫一覧と出庫履歴の両方が、その品目だけになる', async ({ page }) => {
  await page.goto(server.url);
  await expect(page.getByText('出庫の履歴はありません。', { exact: true })).toBeVisible();

  insertLot(server.db, { id: 1, itemId: 'A' });
  insertLot(server.db, { id: 2, itemId: 'B' });
  insertLot(server.db, { id: 3, itemId: 'C' });
  insertShipment(server.db, { id: 1, itemId: 'A', allocations: [[1, 1]] });
  insertShipment(server.db, { id: 2, itemId: 'B', allocations: [[2, 1]] });
  insertShipment(server.db, { id: 3, itemId: 'A', allocations: [[1, 1]] });
  await page.getByRole('button', { name: '最新に更新' }).click();
  await expect(shipmentIds(page)).toHaveText(['3', '2', '1']);
  await expect(page.getByText('出庫の履歴はありません。')).toHaveCount(0);

  await filter(page, 'パックごはん').check();
  await expect(lotIds(page)).toHaveText(['1']);
  await expect(shipmentIds(page)).toHaveText(['3', '1']);

  await filter(page, '野菜スープ').check();
  await expect(lotIds(page)).toHaveText(['3']);
  await expect(page.getByText('野菜スープの出庫の履歴はありません。')).toBeVisible();
  await expect(page.getByRole('table', { name: '出庫履歴' })).toHaveCount(0);

  await filter(page, '全品目').check();
  await expect(shipmentIds(page)).toHaveText(['3', '2', '1']);
});

for (const width of [390, 1280]) {
  test(`20個のロットにまたがる内訳を、省略せずにすべて表示する（幅${width}px）`, async ({ page }) => {
    const lots = Array.from({ length: 20 }, () => insertLot(server.db, { quantity: 1 }));
    await page.setViewportSize({ width, height: 844 });
    await page.goto(server.url);
    await form.open(page);
    await form.fill(page, { item: 'パックごはん', quantity: '20', staff: 'W'.repeat(20) });
    await form.submit(page).click();
    const items = shipmentRows(page).getByRole('listitem');
    await expect(items).toHaveText(lots.map((id) => `ロットID ${id}：1個`));

    // どの内訳も、行と画面の幅の中に収まっている
    const row = (await shipmentRows(page).boundingBox())!;
    expect(row.x + row.width).toBeLessThanOrEqual(width);
    for (const item of await items.all()) {
      const box = (await item.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width);
      expect(box.y + box.height).toBeLessThanOrEqual(row.y + row.height);
    }
  });
}
