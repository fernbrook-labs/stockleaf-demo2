import { expect, type Page, type Request, type Route } from '@playwright/test';

interface Values {
  item?: string;
  quantity?: string;
  expiresOn?: string;
  staff?: string;
}

const LABELS = { quantity: '数量', expiresOn: '期限', staff: '担当者名' };

export const UNKNOWN = '登録できたか分かりません';

/** 入庫と出庫のフォームの、部品と操作 */
export function registerForm(name: '入庫' | '出庫') {
  const api = name === '入庫' ? '**/api/lots' : '**/api/shipments';
  const entrance = (page: Page) => page.getByRole('button', { name: `${name}する` });
  const dialog = (page: Page) => page.getByRole('dialog', { name: `${name}する` });
  const item = (page: Page, itemName: string) => dialog(page).getByRole('radio', { name: itemName });
  const field = (page: Page, label: string) => dialog(page).getByLabel(label);
  const submit = (page: Page) => dialog(page).getByRole('button', { name: `${name}を登録` });
  const close = (page: Page) => dialog(page).getByRole('button', { name: '閉じる' });
  const failure = (page: Page) => dialog(page).getByRole('alert');
  const errors = (page: Page) => dialog(page).locator('.field__error');

  async function open(page: Page) {
    await entrance(page).click();
    await expect(dialog(page)).toBeVisible();
  }

  async function fill(page: Page, { item: itemName, ...texts }: Values) {
    if (itemName !== undefined) await item(page, itemName).check();
    for (const [key, text] of Object.entries(texts)) await field(page, LABELS[key as keyof typeof texts]).fill(text);
  }

  async function expectFilled(page: Page, { item: itemName, ...texts }: Values) {
    await expect(item(page, itemName!)).toBeChecked();
    for (const [key, text] of Object.entries(texts)) {
      await expect(field(page, LABELS[key as keyof typeof texts])).toHaveValue(text);
    }
  }

  async function expectEmpty(page: Page) {
    await expect(dialog(page).getByRole('radio', { checked: true })).toHaveCount(0);
    const inputs = dialog(page).locator('input:not([type=radio])');
    await expect(inputs).toHaveCount(name === '入庫' ? 3 : 2);
    for (const input of await inputs.all()) await expect(input).toHaveValue('');
    await expect(failure(page)).toHaveCount(0);
  }

  /** 1回だけ、登録させてから応答を捨てる */
  async function loseResponse(page: Page, lose: (route: Route) => Promise<void> = (route) => route.abort()) {
    await page.route(
      api,
      async (route) => {
        await route.fetch();
        await lose(route);
      },
      { times: 1 },
    );
    await submit(page).click();
    await expect(failure(page)).toContainText(UNKNOWN);
    await expect(page.getByText(`${name}しました`)).toHaveCount(0);
  }

  return {
    api,
    entrance,
    dialog,
    item,
    field,
    submit,
    close,
    failure,
    errors,
    open,
    fill,
    expectFilled,
    expectEmpty,
    loseResponse,
  };
}

/** これから画面が送るPOSTを集める */
export function watchPosts(page: Page): Request[] {
  const posts: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request);
  });
  return posts;
}

export const operationIdOf = (request: Request) => (request.postDataJSON() as { operationId: string }).operationId;
