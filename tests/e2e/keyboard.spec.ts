import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { ROOT } from '../../src/server/config.ts';
import { insertLot } from '../helpers/data.ts';
import { registerForm } from '../helpers/form.ts';
import { counts, shipmentRows } from '../helpers/screen.ts';
import { startServer, type TestServer } from '../helpers/server.ts';

let server: TestServer;

test.beforeEach(async () => {
  server = await startServer({ now: '2026-12-22T09:00:00+09:00', clientDir: path.join(ROOT, 'dist') });
  insertLot(server.db, { quantity: 9 });
});

test.afterEach(async () => {
  await server.stop();
});

/** いまの位置が target にあり、太さ3px以上の枠で見て分かる */
async function expectCurrent(target: Locator) {
  await expect(target).toBeFocused();
  const outline = await target.evaluate((element) => {
    // 透明にして札に重ねたラジオボタンは、札のほうに枠が付く
    const shown = getComputedStyle(element).opacity === '0' ? element.closest('label')! : element;
    const { outlineStyle, outlineWidth } = getComputedStyle(shown);
    return outlineStyle === 'none' ? 0 : parseFloat(outlineWidth);
  });
  expect(outline).toBeGreaterThanOrEqual(3);
}

/** Tabだけで移る */
async function tabTo(page: Page, target: Locator) {
  for (let count = 0; count < 30; count++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) break;
  }
  await expectCurrent(target);
}

/** 日付を打つ。月日年と年月日のどちらで並ぶかはブラウザの言語で変わるので、違っていたら打ち直す */
async function typeDate(page: Page, target: Locator, [year, month, day]: [string, string, string]) {
  await page.keyboard.type(month + day + year);
  if ((await target.inputValue()) !== `${year}-${month}-${day}`) {
    for (let count = 0; count < 2; count++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(year + month + day);
  }
  await expect(target).toHaveValue(`${year}-${month}-${day}`);
}

for (const width of [390, 1280]) {
  test(`キーボードだけで、入庫、出庫、取消を最初から最後まで操作できる（幅${width}px）`, async ({ page }) => {
    const receive = registerForm('入庫');
    const ship = registerForm('出庫');
    await page.setViewportSize({ width, height: 844 });
    await page.goto(server.url);
    await expect(counts(page).first()).toHaveText('9個');

    await tabTo(page, receive.entrance(page));
    await page.keyboard.press('Enter');
    await expectCurrent(receive.item(page, 'パックごはん'));
    await page.keyboard.press('ArrowRight');
    await expectCurrent(receive.item(page, 'さば缶'));
    await expect(receive.item(page, 'さば缶')).toBeChecked();
    await tabTo(page, receive.field(page, '数量'));
    await page.keyboard.type('5');
    await tabTo(page, receive.field(page, '期限'));
    await typeDate(page, receive.field(page, '期限'), ['2026', '12', '23']);
    await tabTo(page, receive.field(page, '担当者名'));
    await page.keyboard.type('青木');
    await tabTo(page, receive.submit(page));
    await page.keyboard.press('Space');
    await expect(page.getByText('さば缶を5個入庫しました')).toBeVisible();
    await expectCurrent(receive.entrance(page));

    await tabTo(page, ship.entrance(page));
    await page.keyboard.press('Space');
    await expect(ship.dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ship.dialog(page)).toHaveCount(0);
    await expectCurrent(ship.entrance(page));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(ship.item(page, 'パックごはん')).toBeChecked();
    // 誤りがあると、直す欄に移る
    await page.keyboard.press('Enter');
    await expectCurrent(ship.field(page, '数量'));
    await page.keyboard.type('4');
    await tabTo(page, ship.field(page, '担当者名'));
    await page.keyboard.type('青木');
    await page.keyboard.press('Enter');
    await expect(page.getByText('パックごはんを4個出庫しました')).toBeVisible();
    await expectCurrent(ship.entrance(page));

    const cancel = page.getByRole('button', { name: '取消（出庫ID 1）' });
    const dialog = page.getByRole('dialog', { name: '出庫を取り消す' });
    await tabTo(page, cancel);
    await page.keyboard.press('Enter');
    await expectCurrent(dialog.getByRole('heading'));
    await tabTo(page, dialog.getByRole('button', { name: '戻る' }));
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expectCurrent(cancel);
    await page.keyboard.press('Space');
    await tabTo(page, dialog.getByRole('button', { name: '取消を確定' }));
    await page.keyboard.press('Enter');
    await expect(shipmentRows(page)).toContainText('取消済み');
    await expectCurrent(page.getByRole('heading', { name: '出庫履歴' }));
    await expect(counts(page)).toHaveText(['9個', '0個', '5個', '0個', '0個', '0個']);
  });
}
