import path from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { resetDatabase } from '../../src/server/db.ts';
import { dumpDatabase, insertLot, insertShipment, remaining } from '../helpers/data.ts';
import { registerForm, watchPosts } from '../helpers/form.ts';
import { postJson } from '../helpers/request.ts';
import { counts, filter, lotIds, shipmentIds, shipmentRows } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

const API = '**/api/shipments/1/cancel';
const DONE = '出庫ID 1を取り消し、パックごはん6個を元のロットに戻しました。';
const UNKNOWN = '取り消せたか分かりません';
const ALREADY_CANCELLED = 'この出庫はすでに取消済みです。（出庫ID 1）';
const INVENTORY = '**/api/inventory';

let server: TestServer;

test.beforeEach(async ({ page }) => {
  server = await startServer({ now: '2026-12-22T09:00:00+09:00', clientDir: path.join(ROOT, 'dist') });
  insertLot(server.db, { id: 1, expiresOn: '2026-12-22', quantity: 3, remaining: 0 });
  insertLot(server.db, { id: 2, expiresOn: '2026-12-23', quantity: 5, remaining: 2 });
  insertLot(server.db, { id: 3, itemId: 'B', quantity: 9, remaining: 8 });
  insertShipment(server.db, { id: 1, allocations: [[1, 3], [2, 3]] });
  insertShipment(server.db, { id: 2, itemId: 'B', allocations: [[3, 1]] });
  await page.goto(server.url);
});

test.afterEach(async () => {
  await server.stop();
});

const entrance = (page: Page, id: number) => page.getByRole('button', { name: `取消（出庫ID ${id}）` });
const dialog = (page: Page) => page.getByRole('dialog', { name: '出庫を取り消す' });
const confirm = (page: Page) => dialog(page).getByRole('button', { name: '取消を確定' });
const back = (page: Page) => dialog(page).getByRole('button', { name: '戻る' });
const failure = (page: Page) => dialog(page).getByRole('alert');
const heading = (page: Page) => page.getByRole('heading', { name: '出庫履歴' });
const stale = (page: Page) => page.getByText('下の履歴は古い可能性があります');
const cancelViaApi = (id = 1) => postJson(`${server.url}/api/shipments/${id}/cancel`, {});
const shipping = registerForm('出庫');

/** 取消が1回だけ済んだ状態になっている */
async function expectCancelled(page: Page) {
  await expect(dialog(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
  await expect(shipmentRows(page).nth(1).getByRole('cell').nth(6)).toHaveText('取消済み');
  await expect(entrance(page, 1)).toHaveCount(0);
  await expect(counts(page)).toHaveText(['8個', '0個', '8個', '0個', '0個', '0個']);
  await expect(lotIds(page)).toHaveText(['1', '2', '3']);
}

test('「戻る」では、要求を送らず、何も変えずに、押したボタンに戻る', async ({ page }) => {
  const posts = watchPosts(page);
  const before = dumpDatabase(server.db);
  for (const leave of [() => back(page).click(), () => page.keyboard.press('Escape')]) {
    await entrance(page, 1).click();
    await expect(dialog(page).getByRole('heading')).toBeFocused();
    await expect(dialog(page).getByRole('definition')).toHaveText([
      '1',
      'パックごはん',
      '6個',
      'ロットID 1：3個 ロットID 2：3個',
    ]);
    await leave();
    await expect(dialog(page)).toHaveCount(0);
    await expect(entrance(page, 1)).toBeFocused();
  }
  expect(posts).toEqual([]);
  expect(dumpDatabase(server.db)).toEqual(before);
});

test('取消を確定すると、内訳のとおりに戻り、集計、在庫一覧、履歴に自動で反映する', async ({ page }) => {
  await expect(lotIds(page)).toHaveText(['2', '3']);
  await entrance(page, 1).click();
  await confirm(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
  await expectCancelled(page);
  await expect(shipmentIds(page)).toHaveText(['2', '1']);
  await expect(shipmentRows(page).nth(1).getByRole('listitem')).toHaveText(['ロットID 1：3個', 'ロットID 2：3個']);
  await expect(entrance(page, 2)).toBeVisible();
  expect(remaining(server.db)).toEqual(['1:3', '2:5', '3:8']);
});

test('絞り込みを保ったまま取り消し、前の出庫の知らせは消す', async ({ page }) => {
  await filter(page, 'さば缶').check();
  await shipping.open(page);
  await shipping.fill(page, { quantity: '1', staff: '青木' });
  await shipping.submit(page).click();
  await expect(page.getByText('出庫しました')).toBeVisible();
  await entrance(page, 3).click();
  await confirm(page).click();
  await expect(page.getByText('出庫ID 3を取り消し、さば缶1個を元のロットに戻しました。')).toBeVisible();
  await expect(page.getByText('出庫しました')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(filter(page, 'さば缶')).toBeChecked();
  await expect(shipmentIds(page)).toHaveText(['3', '2']);

  await shipping.open(page);
  await shipping.fill(page, { quantity: '1', staff: '青木' });
  await shipping.submit(page).click();
  await expect(page.getByText('出庫しました')).toBeVisible();
  await expect(page.getByText('元のロットに戻しました')).toHaveCount(0);
});

test('狭い画面で下のほうの出庫を取り消しても、結果の知らせが画面の中に見える', async ({ page }) => {
  for (let id = 11; id <= 18; id++) {
    insertLot(server.db, { id, itemId: 'C' });
    insertShipment(server.db, { id, itemId: 'C', allocations: [[id, 1]] });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(shipmentIds(page).last()).toHaveText('1');
  await entrance(page, 1).click();
  await confirm(page).click();
  await expect(page.getByText(DONE)).toBeInViewport();
  // 取消済みの行に、「操作」という列名だけが残らない
  await expect(shipmentRows(page).last().locator('.action')).toBeHidden();
});

test('内訳が長くても、確認は先頭から表示する', async ({ page }) => {
  const lots = Array.from({ length: 40 }, () => insertLot(server.db, { itemId: 'C' }));
  insertShipment(server.db, { id: 3, itemId: 'C', allocations: lots.map((id) => [id, 1]) });
  await page.setViewportSize({ width: 390, height: 664 });
  await page.reload();
  await entrance(page, 3).click();
  await expect(dialog(page).getByRole('definition').first()).toBeInViewport();
  await expect(back(page)).not.toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(back(page)).toBeFocused();
  await expect(back(page)).toBeInViewport();
});

test('古い画面から取り消すと、すでに取消済みと示し、最新の状態にする', async ({ page }) => {
  await expect(counts(page).first()).toHaveText('2個');
  await cancelViaApi();
  await entrance(page, 1).click();
  await confirm(page).click();
  await expect(page.getByRole('alert')).toHaveText(ALREADY_CANCELLED);
  await expect(page.getByText('元のロットに戻しました')).toHaveCount(0);
  await expectCancelled(page);
});

test('取消のあとの更新だけが失敗したときは、成功と、履歴が古いことを合わせて示す', async ({ page }) => {
  await entrance(page, 1).click();
  await page.route(INVENTORY, (route) => route.abort(), { times: 1 });
  await confirm(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
  await expect(stale(page)).toBeVisible();
  await expect(entrance(page, 1)).toBeVisible();
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(entrance(page, 1)).toHaveCount(0);
  await expect(stale(page)).toHaveCount(0);
  await expect(page.getByText(DONE)).toBeVisible();
});

test('取り消せたか分からないまま戻り、更新もできなければ、履歴が古いことを、見出しの近くに示す', async ({ page }) => {
  for (let id = 11; id <= 18; id++) insertLot(server.db, { id, itemId: 'C' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await entrance(page, 1).click();
  await page.route('**/api/**', (route) => route.abort());
  await confirm(page).click();
  await expect(failure(page)).toContainText(UNKNOWN);
  await back(page).click();
  await expect(heading(page)).toBeFocused();
  await expect(stale(page)).toBeInViewport();
  // 画面の上にある知らせは、ここからは見えない
  await expect(page.getByRole('alert')).not.toBeInViewport();
});

test('リセットされて出庫がなくなっていたら、見つからないと示し、最新の状態にする', async ({ page }) => {
  await expect(counts(page).first()).toHaveText('2個');
  resetDatabase(server.db);
  await entrance(page, 1).click();
  await confirm(page).click();
  await expect(page.getByRole('alert')).toHaveText('指定された出庫は見つかりませんでした。（出庫ID 1）');
  await expect(page.getByText('出庫の履歴はありません。')).toBeVisible();
  await expect(heading(page)).toBeFocused();
});

test('確認を開いている間に取消済みになっても、「戻る」でフォーカスを見失わない', async ({ page }) => {
  await expect(counts(page).first()).toHaveText('2個');
  let held: Route | undefined;
  await page.route(INVENTORY, (route) => void (held = route), { times: 1 });
  await page.getByRole('button', { name: '最新に更新' }).click();
  await entrance(page, 1).click();
  await cancelViaApi();
  await expect.poll(() => held).toBeDefined();
  await held!.continue();
  await expect(page.locator('tr.cancelled')).toHaveCount(1);
  await back(page).click();
  await expectCancelled(page);
});

test('「取消を確定」を連打しても要求は1回だけ送り、応答があるまで閉じない', async ({ page }) => {
  const posts = watchPosts(page);
  let held: Route | undefined;
  await page.route(API, (route) => {
    held = route;
  });
  await entrance(page, 1).click();
  await confirm(page).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(dialog(page).getByRole('button', { name: '取り消しています…' })).toBeVisible();
  await back(page).click({ force: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => held).toBeDefined();
  await held!.continue();
  await expect(page.getByText(DONE)).toBeVisible();
  expect(posts).toHaveLength(1);
});

test.describe('取消に失敗したとき', () => {
  const respond500 = (route: Route) =>
    route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: '理由' } } });
  const failures: [string, (route: Route) => Promise<void>, string][] = [
    ['通信の失敗', (route) => route.abort(), UNKNOWN],
    ['HTTP 500', respond500, '取り消せませんでした。理由'],
  ];
  for (const [name, fail, message] of failures) {
    test(`${name}では、成功と表示せず、最新の状態を取得し、もう一度確定できる`, async ({ page }) => {
      await page.route(API, fail, { times: 1 });
      await entrance(page, 1).click();
      insertLot(server.db, { itemId: 'C', quantity: 7 });
      await confirm(page).click();
      await expect(failure(page)).toContainText(message);
      await expect(page.getByText('元のロットに戻しました')).toHaveCount(0);
      await expect(counts(page)).toHaveText(['2個', '0個', '8個', '0個', '7個', '0個']);
      await confirm(page).click();
      await expect(page.getByText(DONE)).toBeVisible();
    });
  }

  test('結果が分からないあとにHTTP 500が返っても、分からないままとする', async ({ page }) => {
    await page.route(API, respond500, { times: 1 });
    await page.route(API, (route) => route.abort(), { times: 1 });
    await entrance(page, 1).click();
    await confirm(page).click();
    await expect(failure(page)).toContainText(UNKNOWN);
    const responded = page.waitForResponse(API);
    await confirm(page).click();
    expect((await responded).status()).toBe(500);
    await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(failure(page)).toContainText(UNKNOWN);
  });

  test.describe('取り消された直後に、応答だけが失われた', () => {
    let updateList: () => void;

    test.beforeEach(async ({ page }) => {
      await page.route(
        API,
        async (route) => {
          await route.fetch();
          await route.abort();
        },
        { times: 1 },
      );
      await entrance(page, 1).click();
      // 一覧の更新が、次の操作より遅れて届く
      const operated = new Promise<void>((resolve) => (updateList = resolve));
      await page.route(INVENTORY, async (route) => {
        await operated;
        await route.continue();
      });
      await confirm(page).click();
      await expect(failure(page)).toContainText(UNKNOWN);
    });

    test('もう一度確定すると、二重に戻さずに、取消済みだと分かる', async ({ page }) => {
      await confirm(page).click();
      await expect(page.getByRole('alert')).toHaveText(ALREADY_CANCELLED);
      updateList();
      await expectCancelled(page);
    });

    test('「戻る」でも、最新の状態が表示され、フォーカスを見失わない', async ({ page }) => {
      await back(page).click();
      await expect(dialog(page)).toHaveCount(0);
      updateList();
      await expectCancelled(page);
    });
  });
});

// サーバーは、取り消した出庫の再送にも最初の結果を返す。「出庫しました」と示すと、在庫が減っていないのに現物を渡してしまう
test.describe('取り消された出庫を、出庫の成功と示さない', () => {
  const values = { item: 'パックごはん', quantity: '2', staff: '青木' };
  const shipped = (page: Page) => page.getByText('出庫しました');

  test.beforeEach(async ({ page }) => {
    await shipping.open(page);
    await shipping.fill(page, values);
  });

  async function expectRevoked(page: Page) {
    await expect(page.getByRole('alert').filter({ hasText: '取り消されています（出庫ID 3）' })).toBeVisible();
    await expect(shipped(page)).toHaveCount(0);
  }

  const cancellations: [string, (page: Page) => Promise<unknown>][] = [
    ['フォームを閉じて、この画面', async (page) => {
      await shipping.close(page).click();
      await entrance(page, 3).click();
      await confirm(page).click();
      await expect(page.getByText('出庫ID 3を取り消し')).toBeVisible();
      await shipping.open(page);
    }],
    ['フォームを開いたまま、別の端末', () => cancelViaApi(3)],
  ];
  for (const [where, cancel] of cancellations) {
    test(`応答が失われた出庫を、${where}で取り消してから再送する`, async ({ page }) => {
      await shipping.loseResponse(page);
      await cancel(page);
      await shipping.submit(page).click();
      await expectRevoked(page);
      await expect(shipmentIds(page)).toHaveText(['3', '2', '1']);

      await shipping.open(page);
      await shipping.expectEmpty(page);
      await shipping.fill(page, values);
      await shipping.submit(page).click();
      await expect(page.getByText('出庫しました（出庫ID 4）')).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(shipmentIds(page)).toHaveText(['4', '3', '2', '1']);
    });
  }

  test('再送のあとで、いまの状態を確かめられなければ、登録できたか分からないと示す', async ({ page }) => {
    await shipping.loseResponse(page);
    await cancelViaApi(3);
    await page.route(INVENTORY, (route) => route.abort());
    const responded = page.waitForResponse(shipping.api);
    await shipping.submit(page).click();
    expect((await responded).status()).toBe(200);
    await expect(shipping.submit(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(shipping.failure(page)).toContainText('登録できたか分かりません');
    await expect(shipped(page)).toHaveCount(0);

    await page.unroute(INVENTORY);
    await shipping.submit(page).click();
    await expectRevoked(page);
  });

  test('いまの状態を確かめたあとの、一覧の更新だけが失敗しても、取り消されていると示す', async ({ page }) => {
    await shipping.loseResponse(page);
    await cancelViaApi(3);
    let count = 0;
    await page.route(INVENTORY, (route) => (count++ === 0 ? route.continue() : route.abort()));
    await shipping.submit(page).click();
    await expect(stale(page)).toBeVisible();
    await expectRevoked(page);
  });

  test('成功を示したあとに別の端末で取り消されたら、更新したときに取り下げる', async ({ page }) => {
    await shipping.submit(page).click();
    await expect(shipped(page)).toBeVisible();
    await cancelViaApi(3);
    await page.getByRole('button', { name: '最新に更新' }).click();
    await expectRevoked(page);
  });
});
