import { addDays, formatDate, isRealDate } from './dates.ts';
import { ITEMS, type ItemId } from './items.ts';

// 画面とサーバーが同じ決まりを使う。誤りの説明は、該当する項目にそのまま表示できる文にする

const MAX_QUANTITY = 999;
const MAX_DAYS_AHEAD = 365;
const MAX_STAFF_LENGTH = 20;
const MAX_OPERATION_ID_LENGTH = 100;

export interface LotInput {
  itemId: ItemId;
  quantity: number;
  expiresOn: string;
  staff: string;
}

export type ShipmentInput = Omit<LotInput, 'expiresOn'>;

type Checked<T> = { value: T } | { error: string };

/** すべての項目が正しければ values、1つでも誤りがあれば、項目ごとの直し方を fields に入れて返す。 */
export type Validated<T> = { values: T; fields?: undefined } | { values?: undefined; fields: Record<string, string> };

export function validateLot(input: Record<string, unknown>, today: string): Validated<LotInput> {
  return combine<LotInput>({
    itemId: checkItemId(input.itemId),
    quantity: checkQuantity(input.quantity),
    expiresOn: checkExpiresOn(input.expiresOn, today),
    staff: checkStaff(input.staff),
  });
}

export function validateShipment(input: Record<string, unknown>): Validated<ShipmentInput> {
  return combine<ShipmentInput>({
    itemId: checkItemId(input.itemId),
    quantity: checkQuantity(input.quantity),
    staff: checkStaff(input.staff),
  });
}

/** 入庫できる期限の範囲。両端を含む。 */
export function expiryRange(today: string): { min: string; max: string } {
  return { min: today, max: addDays(today, MAX_DAYS_AHEAD) };
}

/** 入力欄の文字を数値にする。全角の数字も受け付ける。0以上の整数として読めなければ NaN を返し、検証で断る。 */
export function parseQuantity(text: string): number {
  const digits = text.trim().replace(/[０-９]/g, (digit) => String('０１２３４５６７８９'.indexOf(digit)));
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

export function isOperationId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= MAX_OPERATION_ID_LENGTH && isStorable(value);
}

function checkItemId(value: unknown): Checked<ItemId> {
  const item = ITEMS.find(({ id }) => id === value);
  return item ? { value: item.id } : { error: '品目を選んでください。' };
}

function checkQuantity(value: unknown): Checked<number> {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY) return { value };
  return { error: `数量は、1〜${MAX_QUANTITY}の整数で入力してください。` };
}

function checkExpiresOn(value: unknown, today: string): Checked<string> {
  const { min, max } = expiryRange(today);
  if (typeof value === 'string' && isRealDate(value) && value >= min && value <= max) return { value };
  return { error: `期限は、${formatDate(min)}から${formatDate(max)}までの日付を入力してください。` };
}

function checkStaff(value: unknown): Checked<string> {
  const staff = typeof value === 'string' ? value.trim() : '';
  if (staff === '') return { error: '担当者名を入力してください。' };
  // 絵文字などを1文字と数えるため、UTF-16の長さではなくコードポイントで数える
  const length = [...staff].length;
  if (length > MAX_STAFF_LENGTH) {
    return { error: `担当者名は、${MAX_STAFF_LENGTH}文字以内で入力してください（いまは${length}文字です）。` };
  }
  if (!isStorable(staff)) return { error: '担当者名に、保存できない文字が含まれています。入力し直してください。' };
  return { value: staff };
}

/** SQLiteに保存しても変わらない文字だけかどうか。NULのあとは途切れ、対になっていないサロゲートは別の文字になる。 */
function isStorable(text: string): boolean {
  return !text.includes('\0') && text.isWellFormed();
}

function combine<T extends object>(checked: { [K in keyof T]: Checked<T[K]> }): Validated<T> {
  const values: Partial<T> = {};
  const fields: Record<string, string> = {};
  for (const key of Object.keys(checked) as (keyof T & string)[]) {
    const result = checked[key];
    if ('error' in result) fields[key] = result.error;
    else values[key] = result.value;
  }
  return Object.keys(fields).length > 0 ? { fields } : { values: values as T };
}
