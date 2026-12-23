import path from 'node:path';
import { expect, type Page, type Request, type Route, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { dumpDatabase, insertLot } from '../helpers/data.ts';
import { counts, lotIds, lotRows } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

const API = '**/api/lots';
const VALID = { item: 'さば缶', quantity: '4', expiresOn: '2026-12-23', staff: '青木' };
const DONE = 'さば缶を4個入庫しました';
const UNKNOWN = '登録できたか分かりません';

let server: TestServer;

test.beforeEach(async ({ page }) => {
  server = await startServer({ now: '2026-12-22T09:00:00+09:00', clientDir: path.join(ROOT, 'dist') });
  // httpsでもlocalhostでもないアドレスで開いた画面と同じ条件にする
  await page.addInitScript('delete Crypto.prototype.randomUUID');
  await page.goto(server.url);
});

test.afterEach(async () => {
  await server.stop();
});

const entrance = (page: Page) => page.getByRole('button', { name: '入庫する' });
const dialog = (page: Page) => page.getByRole('dialog', { name: '入庫する' });
const item = (page: Page, name: string) => dialog(page).getByRole('radio', { name });
const field = (page: Page, name: string) => dialog(page).getByLabel(name);
const submit = (page: Page) => dialog(page).getByRole('button', { name: '入庫を登録' });
const close = (page: Page) => dialog(page).getByRole('button', { name: '閉じる' });
const failure = (page: Page) => dialog(page).getByRole('alert');
const errors = (page: Page) => dialog(page).locator('.field__error');
const filter = (page: Page, name: string) =>
  page.getByRole('group', { name: '表示する品目' }).getByRole('radio', { name });

async function open(page: Page) {
  await entrance(page).click();
  await expect(dialog(page)).toBeVisible();
}

async function fill(page: Page, values: Partial<typeof VALID>) {
  if (values.item !== undefined) await item(page, values.item).check();
  if (values.quantity !== undefined) await field(page, '数量').fill(values.quantity);
  if (values.expiresOn !== undefined) await field(page, '期限').fill(values.expiresOn);
  if (values.staff !== undefined) await field(page, '担当者名').fill(values.staff);
}

async function expectFilled(page: Page, values: typeof VALID) {
  await expect(item(page, values.item)).toBeChecked();
  await expect(field(page, '数量')).toHaveValue(values.quantity);
  await expect(field(page, '期限')).toHaveValue(values.expiresOn);
  await expect(field(page, '担当者名')).toHaveValue(values.staff);
}

async function expectEmpty(page: Page) {
  await expect(dialog(page).getByRole('radio', { checked: true })).toHaveCount(0);
  for (const name of ['数量', '期限', '担当者名']) await expect(field(page, name)).toHaveValue('');
  await expect(failure(page)).toHaveCount(0);
}

function watchPosts(page: Page): Request[] {
  const posts: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request);
  });
  return posts;
}

const operationIdOf = (request: Request) => (request.postDataJSON() as { operationId: string }).operationId;

test('Enterで登録すると、成功の知らせとともに、集計と在庫一覧が自動で変わる', async ({ page }) => {
  await open(page);
  await expectEmpty(page);
  await fill(page, { ...VALID, quantity: '１２', staff: ' \u3000青木 ' });
  await field(page, '担当者名').press('Enter');

  await expect(page.getByText('さば缶を12個入庫しました（ロットID 1、期限 2026年12月23日）。')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(entrance(page)).toBeFocused();
  await expect(counts(page)).toHaveText(['0個', '0個', '12個', '0個', '0個', '0個']);
  await expect(lotRows(page).getByRole('cell')).toHaveText([
    '1',
    'さば缶',
    '2026年12月23日',
    '12個',
    '12個',
    '青木',
    '配布可能',
  ]);
});

test('最も大きい数量、最も遠い期限、最も長い担当者名で登録できる', async ({ page }) => {
  await open(page);
  await fill(page, { item: '野菜スープ', quantity: '９９９', expiresOn: '2027-12-22', staff: '🍚'.repeat(20) });
  await submit(page).click();
  await expect(page.getByText('野菜スープを999個入庫しました（ロットID 1、期限 2027年12月22日）。')).toBeVisible();
  await expect(lotRows(page).getByRole('cell').nth(5)).toHaveText('🍚'.repeat(20));
});

test('同じ内容を続けて登録すると、別のロットになる。操作IDは毎回変わり、画面には出ない', async ({ page }) => {
  const posts = watchPosts(page);
  for (const id of [1, 2]) {
    await open(page);
    await fill(page, VALID);
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID ${id}、`)).toBeVisible();
    await expect(lotRows(page)).toHaveCount(id);
  }
  const ids = posts.map(operationIdOf);
  expect(new Set(ids).size).toBe(2);
  expect(dumpDatabase(server.db).lots.map((lot) => lot.operation_id)).toEqual(ids);
  for (const id of ids) {
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await page.content()).not.toContain(id);
  }
});

test('空のまま登録しようとすると、送らずに、4項目に直し方を示し、最初の項目に移る', async ({ page }) => {
  const posts = watchPosts(page);
  await open(page);
  await submit(page).click();
  const range = '2026年12月22日から2027年12月22日まで';
  const items = dialog(page).getByRole('radiogroup', { name: '品目' });
  await expect(items).toHaveAccessibleDescription('品目を選んでください。');
  await expect(field(page, '数量')).toHaveAccessibleDescription('数量は、1〜999の整数で入力してください。');
  await expect(field(page, '期限')).toHaveAccessibleDescription(`${range} 期限は、${range}の日付を入力してください。`);
  await expect(field(page, '担当者名')).toHaveAccessibleDescription('20文字まで 担当者名を入力してください。');
  await expect(item(page, 'パックごはん')).toBeFocused();
  expect(posts).toEqual([]);
});

test('誤りのある項目だけに直し方を示し、直すと登録できる', async ({ page }) => {
  const posts = watchPosts(page);
  const invalid: [string, Partial<typeof VALID>][] = [
    ['数量', { quantity: '0' }],
    ['数量', { quantity: '1000' }],
    ['数量', { quantity: '1.5' }],
    ['数量', { quantity: '1e2' }],
    ['期限', { expiresOn: '2026-12-21' }],
    ['期限', { expiresOn: '2027-12-23' }],
    ['担当者名', { staff: ' \u3000' }],
    ['担当者名', { staff: '🍚'.repeat(21) }],
  ];
  await open(page);
  for (const [name, change] of invalid) {
    await fill(page, { ...VALID, ...change });
    await submit(page).click();
    await expect(field(page, name)).toBeFocused();
    await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true');
    await expect(errors(page)).toHaveCount(1);
  }
  await expect(errors(page)).toHaveText('担当者名は、20文字以内で入力してください（いまは21文字です）。');
  expect(posts).toEqual([]);

  await fill(page, VALID);
  await submit(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
  expect(posts).toHaveLength(1);
});

test('サーバーが返した直し方も同じ場所に示し、日付の範囲を最新にして、直して再送できる', async ({ page }) => {
  const posts = watchPosts(page);
  await open(page);
  await fill(page, { ...VALID, expiresOn: '2026-12-22' });
  server.setNow('2026-12-23T00:00:00+09:00');
  await submit(page).click();
  await expect(failure(page)).toHaveText(
    '登録できませんでした。入力に誤りがあります。各項目の説明に沿って直してください。',
  );
  await expect(errors(page)).toHaveText('期限は、2026年12月23日から2027年12月23日までの日付を入力してください。');
  await expect(field(page, '期限')).toBeFocused();
  await expect(dialog(page).getByText('2026年12月23日から2027年12月23日まで', { exact: true })).toBeVisible();
  await expect(field(page, '期限')).toHaveAttribute('min', '2026-12-23');
  await expect(field(page, '期限')).toHaveAttribute('max', '2027-12-23');

  // 断られた内容は登録されていないことが確かなので、直さなければ送らない
  await submit(page).click();
  await expect(errors(page)).toHaveCount(1);
  expect(posts).toHaveLength(1);

  await fill(page, { expiresOn: '2026-12-23' });
  await submit(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
});

test('登録のボタンを連打しても要求は1回だけ送り、応答が届くまで閉じない', async ({ page }) => {
  const posts = watchPosts(page);
  let held: Route | undefined;
  await page.route(API, (route) => {
    held = route;
  });
  await open(page);
  await fill(page, VALID);
  // 画面が変わる前に、続けて2回押す
  await submit(page).evaluate((button: { click: () => void }) => {
    button.click();
    button.click();
  });
  // aria-disabled のボタンは、force を付けないとクリックできない
  await dialog(page).getByRole('button', { name: '登録しています…' }).click({ force: true, clickCount: 3 });
  await field(page, '担当者名').press('Enter');
  await close(page).click({ force: true });
  await page.keyboard.press('Escape');
  await expect(close(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeVisible();

  await expect.poll(() => held).toBeDefined();
  await held!.continue();
  await expect(page.getByText(DONE)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  expect(posts).toHaveLength(1);
  await expect(lotIds(page)).toHaveText(['1']);
});

test('Enterを続けて押し、登録のあとでフォームが開き直しても、成功の知らせは残る', async ({ page }) => {
  const posts = watchPosts(page);
  await open(page);
  await fill(page, VALID);
  await field(page, '担当者名').press('Enter');
  await expect(page.getByText(DONE)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByText(DONE)).toBeVisible();
  expect(posts).toHaveLength(1);
});

test.describe('登録されなかった失敗', () => {
  const failures: [string, string, (page: Page) => Promise<unknown>][] = [
    [
      'HTTP 500',
      '登録できませんでした。サーバーで問題が起きました',
      (page) =>
        page.route(API, (route) =>
          route.fulfill({
            status: 500,
            json: { error: { code: 'internal_error', message: 'サーバーで問題が起きました。' } },
          }),
        ),
    ],
    ['通信の切断', UNKNOWN, (page) => page.route(API, (route) => route.abort())],
  ];
  for (const [name, message, fail] of failures) {
    test(`${name}では、成功と表示せず、入力を残して最新の在庫を取得し、直して再送できる`, async ({ page }) => {
      await open(page);
      await fill(page, VALID);
      await submit(page).click();
      await expect(page.getByText(DONE)).toBeVisible();

      await open(page);
      await fill(page, VALID);
      insertLot(server.db, { id: 7, itemId: 'C', expiresOn: '2026-12-31' });
      await fail(page);
      await submit(page).click();
      await expect(failure(page)).toContainText(message);
      await expect(submit(page)).toBeFocused();
      await expect(page.getByText('入庫しました')).toHaveCount(0);
      await expectFilled(page, VALID);
      // ダイアログの後ろは操作の対象から外れるので、roleでは探せない
      await expect(page.locator('td:first-child')).toHaveText(['1', '7']);

      await page.unroute(API);
      await fill(page, { quantity: '5' });
      await submit(page).click();
      await expect(page.getByText('さば缶を5個入庫しました')).toBeVisible();
      await expect(lotIds(page)).toHaveText(['1', '8', '7']);
    });
  }
});

test('応答がないまま15秒たつと、登録できたか分からないと示す', async ({ page }) => {
  await page.clock.install();
  await page.route(API, () => {});
  await open(page);
  await fill(page, VALID);
  // 時間切れのタイマーは要求と同時に動き出すので、要求を確かめてから時計を進める
  const requested = page.waitForRequest(API);
  await submit(page).click();
  await requested;
  await expect(dialog(page).getByRole('button', { name: '登録しています…' })).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect(failure(page)).toContainText(UNKNOWN);
  await expect(submit(page)).toBeFocused();

  // 再送の結果を待つ間は、前の失敗を残さない
  await submit(page).click();
  await expect(dialog(page).getByRole('button', { name: '登録しています…' })).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
});

test.describe('登録された直後に応答が失われたとき', () => {
  /** 1回目だけ、登録させてから応答を捨てる */
  async function loseResponse(page: Page, lose: (route: Route) => Promise<void> = (route) => route.abort()) {
    await page.route(
      API,
      async (route) => {
        await route.fetch();
        await lose(route);
      },
      { times: 1 },
    );
    await submit(page).click();
    await expect(failure(page)).toContainText(UNKNOWN);
    await expect(page.getByText('入庫しました')).toHaveCount(0);
  }

  test.beforeEach(async ({ page }) => {
    await open(page);
    await fill(page, VALID);
  });

  test('入力を変えずに再送すると、1件のまま成功になる', async ({ page }) => {
    const posts = watchPosts(page);
    await loseResponse(page);
    expect(await page.content()).not.toContain(operationIdOf(posts[0]!));
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1']);
  });

  test('応答の本文が途中で切れたときも、同じように再送できる', async ({ page }) => {
    await loseResponse(page, (route) => route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":' }));
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1']);
  });

  test('応答を待つ間は入力を変えられず、送った内容のまま再送できる', async ({ page }) => {
    await loseResponse(page, async (route) => {
      await item(page, 'パックごはん').click();
      await field(page, '数量').pressSequentially('5');
      await field(page, '期限').fill('2026-12-24');
      await field(page, '担当者名').pressSequentially('5');
      await route.abort();
    });
    await expectFilled(page, VALID);
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1']);
  });

  test('変えた入力を元に戻して再送すると、1件のまま成功になる', async ({ page }) => {
    await loseResponse(page);
    await fill(page, { quantity: '0', staff: '青木 ' });
    await submit(page).click();
    await expect(errors(page)).toHaveCount(1);
    await expect(failure(page)).toContainText(UNKNOWN);
    await fill(page, { quantity: '4' });
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1']);
  });

  test('入力を変えて再送すると、別のロットになる', async ({ page }) => {
    const posts = watchPosts(page);
    await loseResponse(page);
    await fill(page, { quantity: '5' });
    await submit(page).click();
    await expect(page.getByText('さば缶を5個入庫しました（ロットID 2、')).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1', '2']);
    expect(new Set(posts.map(operationIdOf)).size).toBe(2);
  });

  test('閉じて開き直しても、送った内容と操作IDを引き継ぐ。結果が分かったあとは引き継がない', async ({ page }) => {
    await loseResponse(page);
    // 送っていない変更は引き継がない
    await fill(page, { quantity: '5' });
    await close(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await filter(page, '野菜スープ').check();
    await open(page);
    await expect(failure(page)).toContainText(UNKNOWN);
    await expectFilled(page, VALID);
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(filter(page, 'さば缶')).toBeChecked();
    await expect(lotIds(page)).toHaveText(['1']);

    await filter(page, '全品目').check();
    await open(page);
    await expectEmpty(page);
  });

  test('再送が500になっても、分からないままとし、閉じて開き直してから再送できる', async ({ page }) => {
    await loseResponse(page);
    await page.route(
      API,
      (route) => route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: '失敗' } } }),
      { times: 1 },
    );
    const failed = page.waitForResponse(API);
    await submit(page).click();
    expect((await failed).status()).toBe(500);
    await expect(failure(page)).toContainText(UNKNOWN);
    await close(page).click();
    await open(page);
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、`)).toBeVisible();
    await expect(lotIds(page)).toHaveText(['1']);
  });

  test('日付が変わり、期限が過ぎたあとに再送しても、最初の結果が成功として届く', async ({ page }) => {
    await fill(page, { expiresOn: '2026-12-22' });
    await loseResponse(page, async (route) => {
      server.setNow('2026-12-23T00:00:00+09:00');
      await route.abort();
    });
    await expect(field(page, '期限')).toHaveAttribute('min', '2026-12-23');
    await submit(page).click();
    await expect(page.getByText(`${DONE}（ロットID 1、期限 2026年12月22日）。`)).toBeVisible();
    await expect(counts(page)).toHaveText(['0個', '0個', '0個', '4個', '0個', '0個']);
    await expect(lotIds(page)).toHaveText(['1']);
  });
});

test('登録のあとの更新だけが失敗したときは、成功を示したうえで、更新の失敗を知らせる', async ({ page }) => {
  await open(page);
  await fill(page, VALID);
  await page.route('**/api/inventory', (route) => route.abort());
  await submit(page).click();
  await expect(page.getByText(DONE)).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('表示中の内容は古い可能性があります');
  await page.unroute('**/api/inventory');
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(lotIds(page)).toHaveText(['1']);
});

test('絞り込み中の品目を引き継ぎ、登録した品目が見えるように絞り込みを合わせる', async ({ page }) => {
  await filter(page, 'さば缶').check();
  await open(page);
  await expect(item(page, 'さば缶')).toBeChecked();
  await expect(item(page, 'さば缶')).toBeFocused();
  await fill(page, { ...VALID, item: 'パックごはん' });
  await submit(page).click();
  await expect(lotIds(page)).toHaveText(['1']);
  await expect(filter(page, 'パックごはん')).toBeChecked();

  await filter(page, '全品目').check();
  await open(page);
  await fill(page, VALID);
  await submit(page).click();
  await expect(lotIds(page)).toHaveText(['1', '2']);
  await expect(filter(page, '全品目')).toBeChecked();
});

test('閉じると入力を消し、フォーカスを「入庫する」に戻す', async ({ page }) => {
  const ways: [string, () => Promise<void>][] = [
    ['Esc', () => page.keyboard.press('Escape')],
    ['閉じる', () => close(page).click()],
  ];
  for (const [name, leave] of ways) {
    await test.step(name, async () => {
      await open(page);
      await fill(page, VALID);
      await leave();
      await expect(dialog(page)).toHaveCount(0);
      await expect(entrance(page)).toBeFocused();
      await open(page);
      await expectEmpty(page);
      await leave();
    });
  }

  // サーバーが断った入庫は、登録されていないので引き継がない
  await open(page);
  await fill(page, { ...VALID, expiresOn: '2026-12-22' });
  server.setNow('2026-12-23T00:00:00+09:00');
  await submit(page).click();
  await expect(failure(page)).toBeVisible();
  await close(page).click();
  await open(page);
  await expectEmpty(page);
});
