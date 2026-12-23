import path from 'node:path';
import { expect, type Locator, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { insertLot, insertShipment } from '../helpers/data.ts';
import { registerForm } from '../helpers/form.ts';
import { counts, filter, lotRows, shipmentRows } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';
import { findLayoutProblems, sidewaysScroll } from './layout.ts';

const WIDE_NAME = '担当者名の上限いっぱいまで使った長い名前';
const UNBROKEN_NAME = 'W'.repeat(20);
const LOTS = Array.from({ length: 20 }, (_, index) => 1001 + index);

let server: TestServer;

test.beforeEach(async () => {
  server = await startServer({ now: '2026-12-22T09:00:00+09:00', clientDir: path.join(ROOT, 'dist') });
  // 20個のロットに、合計で2000個。残りは、期限切れと、ほかの品目
  for (const id of LOTS) insertLot(server.db, { id, expiresOn: '2026-12-23', quantity: 100, staff: WIDE_NAME });
  insertLot(server.db, { expiresOn: '2026-12-21', quantity: 999, staff: UNBROKEN_NAME });
  insertLot(server.db, { itemId: 'C', quantity: 999, staff: UNBROKEN_NAME });
  insertShipment(server.db, { id: 1001, staff: UNBROKEN_NAME, allocations: LOTS.map((id) => [id, 49]) });
  insertShipment(server.db, { id: 1002, staff: WIDE_NAME, status: 'cancelled', allocations: LOTS.map((id) => [id, 49]) });
});

test.afterEach(async () => {
  await server.stop();
});

async function expectTidy(root: Locator) {
  expect(await findLayoutProblems(root)).toEqual([]);
  expect(await sidewaysScroll(root)).toBe(0);
}

test('重なり、はみ出し、見切れ、横スクロールがあれば、判定が見つける', async ({ page }) => {
  await page.setContent(`
    <p style="margin: 0">上の文字</p>
    <p style="margin: -1em 0 0">下の文字</p>
    <div style="width: 20px; white-space: nowrap">枠より長い文字</div>
    <input style="width: 20px" value="欄より長い文字">
    <div style="width: 200vw; height: 1px"></div>
  `);
  expect(await findLayoutProblems(page.locator('body'))).toEqual([
    '「欄より長い文字」が見切れている',
    '「上の文字」と「下の文字」が重なっている',
    '「枠より長い文字」が DIV. からはみ出している',
  ]);
  expect(await sidewaysScroll(page.locator('body'))).toBeGreaterThan(0);
});

for (const width of [390, 1280]) {
  test.describe(`幅${width}pxで、長い担当者名、20ロットの内訳、4桁の個数が、省略も重なりもなく収まる`, () => {
    test.use({ viewport: { width, height: 844 } });

    test('一覧と、出庫の成功の知らせ', async ({ page }) => {
      const form = registerForm('出庫');
      await page.goto(server.url);
      await expect(counts(page).first()).toHaveText('2000個');
      await expectTidy(page.locator('body'));

      await form.open(page);
      await form.fill(page, { item: 'パックごはん', quantity: '999', staff: UNBROKEN_NAME });
      await expect(form.dialog(page)).toContainText('配布可能 2000個');
      await expectTidy(form.dialog(page));
      // 1個のロットから100個まで取り出せるので、999個は10ロットにまたがる
      await form.submit(page).click();
      await expect(page.getByRole('status').getByRole('listitem')).toHaveCount(10);
      await expectTidy(page.locator('body'));

      await expect(lotRows(page).filter({ hasText: WIDE_NAME }).first()).toBeVisible();
      await expect(lotRows(page).filter({ hasText: UNBROKEN_NAME })).toHaveCount(2);
      for (const row of await shipmentRows(page).filter({ hasText: '49個' }).all()) {
        await expect(row.getByRole('listitem')).toHaveText(LOTS.map((id) => `ロットID ${id}：49個`));
      }
    });

    test('更新に失敗したときの知らせ', async ({ page }) => {
      await page.goto(server.url);
      await expect(shipmentRows(page)).toHaveCount(2);
      await page.route('**/api/inventory', (route) => route.abort());
      await page.getByRole('button', { name: '最新に更新' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByText('下の履歴は古い可能性があります')).toBeVisible();
      await expectTidy(page.locator('body'));
    });

    test('入庫のフォームと、すべての項目の誤り', async ({ page }) => {
      const form = registerForm('入庫');
      await page.goto(server.url);
      await form.open(page);
      for (const staff of [WIDE_NAME, UNBROKEN_NAME]) {
        await form.fill(page, { staff });
        // 縦のスクロールバーが、15pxの幅を取る環境もある
        for (const scrollbar of [15, 0]) {
          await page.setViewportSize({ width: width - scrollbar, height: 844 });
          await expectTidy(form.dialog(page));
        }
      }
      await form.fill(page, { staff: 'i'.repeat(21) });
      await form.submit(page).click();
      await expect(form.errors(page)).toHaveCount(4);
      await expectTidy(form.dialog(page));
    });

    test('出庫のフォームと、在庫の不足', async ({ page }) => {
      const form = registerForm('出庫');
      await page.goto(server.url);
      await filter(page, '野菜スープ').check();
      await form.open(page);
      await expect(form.dialog(page)).toContainText('配布可能 999個');
      server.db.exec("UPDATE lots SET remaining = 0 WHERE item_id = 'C'");
      await form.fill(page, { quantity: '999', staff: WIDE_NAME });
      await form.submit(page).click();
      await expect(form.failure(page)).toContainText('配布可能な在庫が不足しています');
      await expectTidy(form.dialog(page));
      await expect(form.field(page, '担当者名')).toHaveValue(WIDE_NAME);
    });

    test('取消の確認と、結果が分からないときの説明', async ({ page }) => {
      await page.goto(server.url);
      await page.getByRole('button', { name: '取消（出庫ID 1001）' }).click();
      const dialog = page.getByRole('dialog', { name: '出庫を取り消す' });
      await expect(dialog.getByRole('listitem')).toHaveText(LOTS.map((id) => `ロットID ${id}：49個`));
      await expectTidy(dialog);
      await page.route('**/cancel', (route) => route.abort());
      await dialog.getByRole('button', { name: '取消を確定' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expectTidy(dialog);
    });
  });
}

test('360pxから1280pxまでの間の幅でも、一覧と集計が崩れない', async ({ page }) => {
  await page.goto(server.url);
  await expect(shipmentRows(page)).toHaveCount(2);
  // 760pxと1100pxで、並べ方が変わる
  for (let width = 360; width <= 1280; width += 20) {
    await test.step(`幅${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await expectTidy(page.locator('body'));
      // 項目名と、数と単位が、途中で折り返さない
      const folded = page.locator('.tag dt, .tag dd').evaluateAll((cells) =>
        cells
          .filter((cell) => cell.clientHeight > 1.5 * parseFloat(getComputedStyle(cell).lineHeight))
          .map((cell) => cell.textContent),
      );
      expect(await folded).toEqual([]);
    });
  }
});
