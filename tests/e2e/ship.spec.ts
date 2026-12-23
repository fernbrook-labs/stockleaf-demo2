import path from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import type { RegisteredShipment } from '../../src/shared/types.ts';
import { dumpDatabase, insertLot } from '../helpers/data.ts';
import { operationIdOf, registerForm, UNKNOWN, watchPosts } from '../helpers/form.ts';
import { postJson } from '../helpers/request.ts';
import { counts, filter, lotIds } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

const receive = registerForm('入庫');
const { api: API, entrance, dialog, item, field, submit, close, failure, errors, ...form } = registerForm('出庫');
const { open, fill, expectFilled, expectEmpty, loseResponse } = form;
const VALID = { item: 'パックごはん', quantity: '6', staff: '青木' };
const DONE = 'パックごはんを6個出庫しました';
const SHORTAGE = '配布可能な在庫が不足しています';

let server: TestServer;

test.beforeEach(async ({ page }) => {
  server = await startServer({ now: '2026-12-22T09:00:00+09:00', clientDir: path.join(ROOT, 'dist') });
  insertLot(server.db, { expiresOn: '2026-12-23', quantity: 4 });
  insertLot(server.db, { expiresOn: '2026-12-22', quantity: 3 });
  insertLot(server.db, { expiresOn: '2026-12-22', quantity: 5 });
  await page.goto(server.url);
});

test.afterEach(async () => {
  await server.stop();
});

const breakdown = (page: Page) => page.getByRole('status').getByRole('listitem');

test('Enterで出庫すると、取り出すロットを知らせ、集計と在庫一覧が自動で変わる', async ({ page }) => {
  await open(page);
  await expectEmpty(page);
  await item(page, 'パックごはん').check();
  await expect(field(page, '数量')).toHaveAccessibleDescription('配布可能 12個');
  await fill(page, { ...VALID, quantity: '６', staff: ' \u3000青木 ' });
  await field(page, '担当者名').press('Enter');

  await expect(page.getByText(`${DONE}（出庫ID 1）。取り出すロットは次のとおりです。`)).toBeVisible();
  await expect(breakdown(page)).toHaveText([
    'ロットID 2：3個 期限 2026年12月22日',
    'ロットID 3：3個 期限 2026年12月22日',
  ]);
  await expect(dialog(page)).toHaveCount(0);
  await expect(entrance(page)).toBeFocused();
  await expect(counts(page)).toHaveText(['6個', '0個', '0個', '0個', '0個', '0個']);
  await expect(lotIds(page)).toHaveText(['3', '1']);
  expect(dumpDatabase(server.db).shipments).toMatchObject([{ id: 1, quantity: 6, staff: '青木' }]);
});

test('ほかの端末が先に出庫して足りなくなると、いまの配布可能数を示し、直して再送できる', async ({ page }) => {
  await open(page);
  await fill(page, { ...VALID, quantity: '12' });
  await expect(page.getByText('更新しています…')).toHaveCount(0);
  await postJson<RegisteredShipment>(`${server.url}/api/shipments`, { itemId: 'A', quantity: 5, staff: '佐藤' });
  await submit(page).click();

  await expect(failure(page)).toContainText(SHORTAGE);
  await expect(page.getByText('出庫しました')).toHaveCount(0);
  await expect(errors(page)).toHaveText('いま出庫できるパックごはんは、7個までです。');
  await expect(field(page, '数量')).toBeFocused();
  await expect(field(page, '数量')).toHaveAccessibleDescription('配布可能 7個 いま出庫できるパックごはんは、7個までです。');
  await expectFilled(page, { ...VALID, quantity: '12' });

  await field(page, '数量').fill('7');
  await page.keyboard.press('Enter');
  await expect(page.getByText('パックごはんを7個出庫しました')).toBeVisible();
  await expect(counts(page)).toHaveText(['0個', '0個', '0個', '0個', '0個', '0個']);
  await expect(lotIds(page)).toHaveCount(0);
});

test('古い画面のままでも、フォームを開くと、いまの配布可能数を示す', async ({ page }) => {
  await expect(counts(page).first()).toHaveText('12個');
  await postJson<RegisteredShipment>(`${server.url}/api/shipments`, { itemId: 'A', quantity: 5, staff: '佐藤' });
  await open(page);
  await item(page, 'パックごはん').check();
  await expect(field(page, '数量')).toHaveAccessibleDescription('配布可能 7個');
});

test('空のまま登録しようとすると、送らずに、3項目に直し方を示す', async ({ page }) => {
  const posts = watchPosts(page);
  await open(page);
  await submit(page).click();
  await expect(dialog(page).getByRole('radiogroup', { name: '品目' })).toHaveAccessibleDescription(
    '品目を選んでください。',
  );
  await expect(field(page, '数量')).toHaveAccessibleDescription('数量は、1〜999の整数で入力してください。');
  await expect(field(page, '担当者名')).toHaveAccessibleDescription('20文字まで 担当者名を入力してください。');
  await expect(errors(page)).toHaveCount(3);
  await expect(item(page, 'パックごはん')).toBeFocused();
  expect(posts).toEqual([]);
});

test('登録のボタンを連打しても、要求は1回だけ送る', async ({ page }) => {
  const posts = watchPosts(page);
  let held: Route | undefined;
  await page.route(API, (route) => {
    held = route;
  });
  await open(page);
  await fill(page, VALID);
  await submit(page).evaluate((button: { click: () => void }) => {
    button.click();
    button.click();
  });
  await field(page, '担当者名').press('Enter');
  await expect.poll(() => held).toBeDefined();
  await held!.continue();
  await expect(page.getByText(DONE)).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(dumpDatabase(server.db).shipments).toHaveLength(1);
});

test('届いていなかった出庫の再送が在庫不足で断られると、登録されていないことが分かる', async ({ page }) => {
  await page.route(API, (route) => route.abort(), { times: 1 });
  await open(page);
  await fill(page, VALID);
  await submit(page).click();
  await expect(failure(page)).toContainText(UNKNOWN);
  server.db.exec('UPDATE lots SET remaining = 1');
  await submit(page).click();
  await expect(failure(page)).toContainText(SHORTAGE);
  await expect(errors(page)).toHaveText('いま出庫できるパックごはんは、3個までです。');
  await close(page).click();
  await open(page);
  await expectEmpty(page);
});

test.describe('登録された直後に応答が失われたとき', () => {
  test('在庫を使い切っていても、入力を変えずに再送すると、1件のまま成功になる', async ({ page }) => {
    const posts = watchPosts(page);
    await open(page);
    await fill(page, { ...VALID, quantity: '12' });
    await loseResponse(page);
    await expect(field(page, '数量')).toHaveAccessibleDescription('配布可能 0個');
    await submit(page).click();
    await expect(page.getByText('パックごはんを12個出庫しました（出庫ID 1）')).toBeVisible();
    await expect(breakdown(page)).toHaveCount(3);
    expect(new Set(posts.map(operationIdOf)).size).toBe(1);
    expect(dumpDatabase(server.db).shipments).toHaveLength(1);
  });

  test('入力を変えて再送すると、別の出庫になる', async ({ page }) => {
    await open(page);
    await fill(page, VALID);
    await loseResponse(page);
    await fill(page, { quantity: '5' });
    await submit(page).click();
    await expect(page.getByText('パックごはんを5個出庫しました（出庫ID 2）')).toBeVisible();
    await expect(counts(page).first()).toHaveText('1個');
  });

  test('閉じて開き直すと続きから再送でき、入庫のフォームとは混ざらない', async ({ page }) => {
    await open(page);
    await fill(page, VALID);
    await loseResponse(page);
    await close(page).click();

    await receive.open(page);
    await receive.expectEmpty(page);
    await receive.fill(page, { ...VALID, quantity: '9', expiresOn: '2026-12-31' });
    await receive.loseResponse(page);
    await receive.close(page).click();

    await open(page);
    await expect(failure(page)).toContainText(UNKNOWN);
    await expectFilled(page, VALID);
    await submit(page).click();
    await expect(page.getByText(`${DONE}（出庫ID 1）`)).toBeVisible();

    await receive.open(page);
    await expect(receive.failure(page)).toContainText(UNKNOWN);
    await receive.expectFilled(page, { ...VALID, quantity: '9', expiresOn: '2026-12-31' });
    await receive.submit(page).click();
    await expect(page.getByText('パックごはんを9個入庫しました（ロットID 4、')).toBeVisible();
    await expect(counts(page).first()).toHaveText('15個');
    await open(page);
    await expectEmpty(page);
  });
});

test('絞り込み中の品目を引き継ぎ、出庫した品目が見えるように絞り込みを合わせる', async ({ page }) => {
  await filter(page, 'さば缶').check();
  await open(page);
  await expect(item(page, 'さば缶')).toBeChecked();
  await expect(item(page, 'さば缶')).toBeFocused();
  await fill(page, VALID);
  await submit(page).click();
  await expect(lotIds(page)).toHaveText(['3', '1']);
  await expect(filter(page, 'パックごはん')).toBeChecked();
});
