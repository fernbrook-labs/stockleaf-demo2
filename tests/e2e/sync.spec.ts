import { expect, type Page, test } from '@playwright/test';
import { startProcess } from '../helpers/command.ts';
import { registerForm } from '../helpers/form.ts';
import { counts, lotRows, shipmentRows } from '../helpers/screen.ts';
import { tempDbFile } from '../helpers/temp.ts';

/** 集計、在庫一覧、出庫履歴に表示している、すべての文字 */
async function contentOf(page: Page) {
  const parts = [counts(page), lotRows(page), shipmentRows(page)].map((part) => part.allInnerTexts());
  return (await Promise.all(parts)).map((texts) => texts.map((text) => text.replace(/\s+/g, ' ')));
}

test('1つのブラウザでの入庫、出庫、取消を、別のブラウザ、再読み込み、サーバーの再起動のあとにも、同じ内容で表示する', async ({
  browser,
}) => {
  const dbFile = tempDbFile();
  const env = { STOCKLEAF_NOW: '2026-12-22T09:00:00+09:00' };
  let server = await startProcess({ dbFile, env });
  try {
    const [first, second] = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of [first, second]) {
      await page.goto(server.url);
      await expect(page.getByText('在庫はありません。')).toBeVisible();
    }
    /** 2つ目のブラウザが、「最新に更新」だけで、1つ目と同じ内容になる */
    async function expectSynced() {
      const expected = await contentOf(first);
      expect(await contentOf(second)).not.toEqual(expected);
      await second.getByRole('button', { name: '最新に更新' }).click();
      await expect.poll(() => contentOf(second)).toEqual(expected);
    }

    const receive = registerForm('入庫');
    await receive.open(first);
    await receive.fill(first, { item: 'さば缶', quantity: '8', expiresOn: '2026-12-23', staff: '青木' });
    await receive.submit(first).click();
    await expect(lotRows(first)).toHaveCount(1);
    await expectSynced();

    const ship = registerForm('出庫');
    for (const [index, quantity] of ['3', '5'].entries()) {
      await ship.open(first);
      await ship.fill(first, { item: 'さば缶', quantity, staff: '佐藤' });
      await ship.submit(first).click();
      await expect(shipmentRows(first)).toHaveCount(index + 1);
    }
    await expectSynced();

    await first.getByRole('button', { name: '取消（出庫ID 2）' }).click();
    await first.getByRole('button', { name: '取消を確定' }).click();
    await expect(shipmentRows(first).first()).toContainText('取消済み');
    await expect(lotRows(first)).toContainText(['5個']);
    await expectSynced();

    const expected = await contentOf(first);
    await second.reload();
    await expect.poll(() => contentOf(second)).toEqual(expected);

    // 同じアドレスで起動し直す
    await server.stop();
    server = await startProcess({ dbFile, env: { ...env, PORT: new URL(server.url).port } });
    for (const page of [first, second]) {
      await page.reload();
      await expect.poll(() => contentOf(page)).toEqual(expected);
    }
  } finally {
    await server.stop();
  }
});
