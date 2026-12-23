import type { Page } from '@playwright/test';

/** 品目の札の数。パックごはん、さば缶、野菜スープの順に、配布可能と期限切れが並ぶ */
export function counts(page: Page) {
  return page.getByRole('region', { name: '品目別の集計' }).getByRole('listitem').locator('dd');
}

/** 一覧の、列名を除いた行 */
function rows(page: Page, name: '在庫一覧' | '出庫履歴') {
  return page.getByRole('table', { name }).getByRole('row').filter({ has: page.getByRole('cell') });
}

export const lotRows = (page: Page) => rows(page, '在庫一覧');
export const lotIds = (page: Page) => lotRows(page).locator('td:first-child');
export const shipmentRows = (page: Page) => rows(page, '出庫履歴');
export const shipmentIds = (page: Page) => shipmentRows(page).locator('td:first-child');

/** 「表示する品目」の選択肢 */
export function filter(page: Page, name: string) {
  return page.getByRole('group', { name: '表示する品目' }).getByRole('radio', { name });
}
