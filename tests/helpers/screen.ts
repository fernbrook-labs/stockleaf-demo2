import type { Page } from '@playwright/test';

/** 品目の札の数。パックごはん、さば缶、野菜スープの順に、配布可能と期限切れが並ぶ */
export function counts(page: Page) {
  return page.getByRole('region', { name: '品目別の集計' }).getByRole('listitem').locator('dd');
}

/** 在庫一覧の、列名を除いた行 */
export function lotRows(page: Page) {
  return page.getByRole('table', { name: '在庫一覧' }).getByRole('row').filter({ has: page.getByRole('cell') });
}

export function lotIds(page: Page) {
  return lotRows(page).locator('td:first-child');
}

/** 「表示する品目」の選択肢 */
export function filter(page: Page, name: string) {
  return page.getByRole('group', { name: '表示する品目' }).getByRole('radio', { name });
}
