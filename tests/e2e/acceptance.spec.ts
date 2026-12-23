import { expect, type Page, test } from '@playwright/test';
import { startProcess } from '../helpers/command.ts';
import { registerForm } from '../helpers/form.ts';
import { counts, lotRows, shipmentRows } from '../helpers/screen.ts';
import { tempDbFile } from '../helpers/temp.ts';

/** 在庫一覧の、ロットID、期限、残数、配布可否 */
async function expectLots(page: Page, expected: string[][]) {
  await expect(lotRows(page)).toHaveCount(expected.length);
  for (const [index, [id, expiresOn, remaining, state]] of expected.entries()) {
    const cells = lotRows(page).nth(index).getByRole('cell');
    await expect(cells).toHaveText([id!, 'パックごはん', expiresOn!, /個$/, remaining!, '青木', state!]);
  }
}

// 仕様書の7章「代表的な受け入れ例」。READMEの「受け入れ例を確かめる」と同じ手順で行う
test('入庫、出庫、翌日への切り替え、取消を、画面の操作だけで最初から最後まで行える', async ({ page }) => {
  const dbFile = tempDbFile();
  let server = await startProcess({ dbFile, env: { STOCKLEAF_NOW: '2026-12-22T09:00:00+09:00' } });
  try {
    const [today, tomorrow] = ['2026年12月22日', '2026年12月23日'];
    const receive = registerForm('入庫');
    const ship = registerForm('出庫');
    await page.goto(server.url);
    await expect(page.getByText('在庫はありません。')).toBeVisible();
    await expect(page.getByText('出庫の履歴はありません。')).toBeVisible();

    for (const [expiresOn, quantity] of [
      ['2026-12-23', '4'],
      ['2026-12-22', '3'],
      ['2026-12-22', '5'],
    ] as const) {
      await receive.open(page);
      await receive.fill(page, { item: 'パックごはん', expiresOn, quantity, staff: '青木' });
      await receive.submit(page).click();
      await expect(page.getByText(`パックごはんを${quantity}個入庫しました`)).toBeVisible();
    }
    await expect(counts(page)).toHaveText(['12個', '0個', '0個', '0個', '0個', '0個']);

    await ship.open(page);
    await ship.fill(page, { item: 'パックごはん', quantity: '6', staff: '青木' });
    await ship.submit(page).click();
    await expect(page.getByText('パックごはんを6個出庫しました')).toBeVisible();
    // 残数は順に4、0、2。残数0のロット2は、一覧に出ない
    await expectLots(page, [
      ['3', today, '2個', '配布可能'],
      ['1', tomorrow, '4個', '配布可能'],
    ]);
    await expect(counts(page)).toHaveText(['6個', '0個', '0個', '0個', '0個', '0個']);
    const history = (state: string, action: string) =>
      expect(shipmentRows(page).getByRole('cell')).toHaveText([
        '1',
        `${today} 09:00`,
        'パックごはん',
        '6個',
        '青木',
        'ロットID 2：3個 ロットID 3：3個',
        state,
        action,
      ]);
    await history('出庫済み', '取消');

    // 同じDBとアドレスのまま、翌日の時刻で起動し直す
    await server.stop();
    server = await startProcess({
      dbFile,
      env: { STOCKLEAF_NOW: '2026-12-23T09:00:00+09:00', PORT: new URL(server.url).port },
    });
    await page.getByRole('button', { name: '最新に更新' }).click();
    await expect(page.getByText(`今日 ${tomorrow}`)).toBeVisible();
    await expect(counts(page)).toHaveText(['4個', '2個', '0個', '0個', '0個', '0個']);
    await expectLots(page, [
      ['3', today, '2個', '配布不可（期限切れ）'],
      ['1', tomorrow, '4個', '配布可能'],
    ]);

    await page.getByRole('button', { name: '取消（出庫ID 1）' }).click();
    await page.getByRole('button', { name: '取消を確定' }).click();
    await expect(page.getByText('パックごはん6個を元のロットに戻しました')).toBeVisible();
    // 残数は順に4、3、5
    await expectLots(page, [
      ['2', today, '3個', '配布不可（期限切れ）'],
      ['3', today, '5個', '配布不可（期限切れ）'],
      ['1', tomorrow, '4個', '配布可能'],
    ]);
    await expect(counts(page)).toHaveText(['4個', '8個', '0個', '0個', '0個', '0個']);
    await history('取消済み', '');
  } finally {
    await server.stop();
  }
});
