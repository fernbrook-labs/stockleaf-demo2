import path from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { insertLot, insertSampleLots } from '../helpers/data.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

// 実際の今日から離し、ブラウザの時差も変える。ブラウザの時計で判定すると失敗する
const DAYS = { yesterday: '2020-02-28', today: '2020-02-29', tomorrow: '2020-03-01' };
const API = '**/api/inventory';

test.use({ timezoneId: 'America/Los_Angeles' });

let server: TestServer;

test.beforeEach(async () => {
  server = await startServer({ now: '2020-02-29T23:59:59.999+09:00', clientDir: path.join(ROOT, 'dist') });
});

test.afterEach(async () => {
  await server.stop();
});

/** 品目の札の数。パックごはん、さば缶、野菜スープの順に、配布可能と期限切れが並ぶ */
function counts(page: Page) {
  return page.getByRole('region', { name: '品目別の集計' }).getByRole('listitem').locator('dd');
}

/** 在庫一覧の、列名を除いた行 */
function lotRows(page: Page) {
  return page.getByRole('table', { name: '在庫一覧' }).getByRole('row').filter({ has: page.getByRole('cell') });
}

function lotIds(page: Page) {
  return lotRows(page).locator('td:first-child');
}

test('空のときは、全品目が選ばれ、3品目とも0個で、在庫がないと表示する', async ({ page }) => {
  await page.goto(server.url);
  await expect(page.getByRole('radio', { name: '全品目' })).toBeChecked();
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['パックごはん', 'さば缶', '野菜スープ']);
  await expect(counts(page)).toHaveText(['0個', '0個', '0個', '0個', '0個', '0個']);
  await expect(page.getByText('在庫はありません。', { exact: true })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('集計と在庫一覧を、期限の早い順に表示する', async ({ page }) => {
  insertSampleLots(server.db, DAYS);
  await page.goto(server.url);
  await expect(lotIds(page)).toHaveText(['11', '12', '9', '10']);
  await expect(counts(page)).toHaveText(['6個', '1個', '8個', '0個', '0個', '0個']);

  await expect(page.getByRole('columnheader')).toHaveText([
    'ロットID',
    '品目',
    '期限',
    '入庫数',
    '残数',
    '担当者',
    '配布可否',
  ]);
  const cells = (index: number) => lotRows(page).nth(index).getByRole('cell');
  await expect(cells(0)).toHaveText(['11', 'パックごはん', '2020年2月28日', '10個', '1個', '青木', '配布不可（期限切れ）']);
  await expect(cells(1)).toHaveText(['12', 'パックごはん', '2020年2月29日', '10個', '2個', '青木', '配布可能']);
  await expect(cells(2)).toHaveText(['9', 'さば缶', '2020年3月1日', '10個', '8個', '<b>太郎</b>&"', '配布可能']);
  await expect(lotRows(page).locator('b')).toHaveCount(0);
});

test('品目を切り替えると、一覧だけがその品目になり、集計は変わらない', async ({ page }) => {
  insertSampleLots(server.db, DAYS);
  await page.goto(server.url);
  const unchanged = ['6個', '1個', '8個', '0個', '0個', '0個'];

  await page.getByRole('radio', { name: 'さば缶' }).check();
  await expect(lotIds(page)).toHaveText(['9']);
  await expect(counts(page)).toHaveText(unchanged);

  await page.getByRole('radio', { name: 'パックごはん' }).check();
  await expect(lotIds(page)).toHaveText(['11', '12', '10']);
  await expect(counts(page)).toHaveText(unchanged);

  // 残数0のロットだけがある品目
  await page.getByRole('radio', { name: '野菜スープ' }).check();
  await expect(page.getByText('野菜スープの在庫はありません。')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(counts(page)).toHaveText(unchanged);

  await page.getByRole('radio', { name: '全品目' }).check();
  await expect(lotIds(page)).toHaveText(['11', '12', '9', '10']);
});

test('「最新に更新」で、加わったロットと日付の切り替わりを反映し、品目の選択は残す', async ({ page }) => {
  insertSampleLots(server.db, DAYS);
  await page.goto(server.url);
  await page.getByRole('radio', { name: 'パックごはん' }).check();
  await expect(lotIds(page)).toHaveText(['11', '12', '10']);

  server.setNow('2020-03-01T00:00:00.000+09:00');
  insertLot(server.db, { id: 14, itemId: 'C', expiresOn: '2020-03-02', remaining: 5 });
  await expect(page.getByText('今日 2020年2月29日')).toBeVisible();
  await expect(counts(page)).toHaveText(['6個', '1個', '8個', '0個', '0個', '0個']);

  await page.getByRole('button', { name: '最新に更新' }).click();
  await expect(page.getByText('今日 2020年3月1日')).toBeVisible();
  await expect(counts(page)).toHaveText(['4個', '3個', '8個', '0個', '5個', '0個']);
  await expect(page.getByRole('radio', { name: 'パックごはん' })).toBeChecked();
  await expect(lotIds(page)).toHaveText(['11', '12', '10']);
  await expect(lotRows(page).nth(1).getByRole('cell').last()).toHaveText('配布不可（期限切れ）');

  await page.getByRole('radio', { name: '全品目' }).check();
  await expect(lotIds(page)).toHaveText(['11', '12', '9', '10', '14']);
});

test.describe('取得の失敗', () => {
  const failures: [string, (route: Route) => Promise<void>][] = [
    ['通信の失敗', (route) => route.abort()],
    ['HTTP 500', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: '' } } })],
  ];
  for (const [name, fail] of failures) {
    test(`最初の取得の失敗（${name}）は、0件と区別して表示し、再試行できる`, async ({ page }) => {
      await page.route(API, fail);
      await page.goto(server.url);
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('情報を取得できませんでした');
      await expect(page.getByRole('heading')).toHaveText(['StockLeaf']);
      await expect(page.getByText('0個')).toHaveCount(0);
      await expect(page.getByText('在庫はありません')).toHaveCount(0);

      await page.unroute(API);
      await alert.getByRole('button', { name: '再試行' }).click();
      await expect(page.getByText('在庫はありません。')).toBeVisible();
      await expect(alert).toHaveCount(0);
    });
  }

  test('表示したあとの更新に失敗すると、内容を残し、古い可能性があることを示す', async ({ page }) => {
    insertSampleLots(server.db, DAYS);
    await page.goto(server.url);
    await expect(lotIds(page)).toHaveText(['11', '12', '9', '10']);

    insertLot(server.db, { id: 14, itemId: 'C', expiresOn: '2020-03-02', remaining: 5 });
    await page.route(API, (route) => route.abort());
    await page.getByRole('button', { name: '最新に更新' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('表示中の内容は古い可能性があります');
    await expect(lotIds(page)).toHaveText(['11', '12', '9', '10']);
    await expect(counts(page)).toHaveText(['6個', '1個', '8個', '0個', '0個', '0個']);

    await page.unroute(API);
    await alert.getByRole('button', { name: '再試行' }).click();
    await expect(lotIds(page)).toHaveText(['11', '12', '9', '10', '14']);
    await expect(alert).toHaveCount(0);
  });

  test('再試行の間も知らせとフォーカスを残し、もう一度失敗したら、また再試行できる', async ({ page }) => {
    await page.route(API, (route) => route.abort());
    await page.goto(server.url);
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();

    let held: Route | undefined;
    await page.route(API, (route) => {
      held = route;
    });
    await alert.getByRole('button', { name: '再試行' }).press('Enter');
    await expect(alert.getByRole('button', { name: '再試行しています…' })).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('読み込んでいます…');

    await expect.poll(() => held).toBeDefined();
    await held!.abort();
    await expect(alert.getByRole('button', { name: '再試行', exact: true })).toBeFocused();
    await expect(alert).toContainText('情報を取得できませんでした');
    await expect(page.getByRole('status')).toHaveText('');
  });

  test('応答がないまま15秒たつと、失敗として表示する', async ({ page }) => {
    await page.clock.install();
    await page.route(API, () => {});
    // 時間切れのタイマーは要求と同時に動き出すので、要求を確かめてから時計を進める
    const requested = page.waitForRequest(API);
    await page.goto(server.url);
    await requested;
    await expect(page.getByText('読み込んでいます…')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText('在庫はありません')).toHaveCount(0);

    await page.clock.fastForward(15_000);
    await expect(page.getByRole('alert')).toContainText('情報を取得できませんでした');
    await expect(page.getByText('読み込んでいます…')).toHaveCount(0);
  });
});

test('続けて更新すると前の取得は中止し、遅れて届いた古い応答で上書きしない', async ({ page }) => {
  await page.goto(server.url);
  await expect(page.getByText('在庫はありません。')).toBeVisible();

  // 1回目の要求だけを、応答しないまま止めておく
  let held: Route | undefined;
  await page.route(API, async (route) => {
    if (held) await route.continue();
    else held = route;
  });
  const refresh = page.getByRole('button', { name: '最新に更新' });
  await refresh.click();
  await expect(page.getByText('更新しています…')).toBeVisible();
  await expect.poll(() => held).toBeDefined();

  insertLot(server.db, { id: 1, expiresOn: DAYS.tomorrow });
  // 15秒の時間切れによる中止と区別するため、それより短い時間だけ待つ
  const cancelled = page.waitForEvent('requestfailed', { timeout: 5_000 });
  await refresh.click();
  await cancelled;
  await expect(lotIds(page)).toHaveText(['1']);

  await held!.fulfill({ json: { today: '1999-01-01', items: [], lots: [] } }).catch(() => {});
  await expect(page.getByText('更新しています…')).toHaveCount(0);
  await expect(lotIds(page)).toHaveText(['1']);
  await expect(page.getByText('今日 2020年2月29日')).toBeVisible();
});
