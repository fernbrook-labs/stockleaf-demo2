import { describe, expect, test } from 'vitest';
import { isOperationId, parseQuantity, validateLot, validateShipment } from '../../src/shared/validation.ts';

const TODAY = '2026-12-22';
const VALID = { itemId: 'A', quantity: 4, expiresOn: '2026-12-23', staff: '青木' };

/** 1つの項目だけを変えて検証し、直し方の説明が付いた項目の名前を返す */
function invalidFields(change: Record<string, unknown>, today = TODAY): string[] {
  return Object.keys(validateLot({ ...VALID, ...change }, today).fields ?? {});
}

test('正しい入力は、担当者名の前後の空白だけを除いて返す', () => {
  expect(validateLot({ ...VALID, staff: ' 　青木 花子　\t\n' }, TODAY)).toEqual({ values: { ...VALID, staff: '青木 花子' } });
});

test('誤りがある項目のすべてに、直し方を付ける', () => {
  expect(validateLot({}, TODAY)).toEqual({
    fields: {
      itemId: '品目を選んでください。',
      quantity: '数量は、1〜999の整数で入力してください。',
      expiresOn: '期限は、2026年12月22日から2027年12月22日までの日付を入力してください。',
      staff: '担当者名を入力してください。',
    },
  });
});

describe('品目', () => {
  test.each(['A', 'B', 'C'])('%j は正しい', (itemId) => {
    expect(invalidFields({ itemId })).toEqual([]);
  });
  test.each(['D', 'a', '', ' A', 'パックごはん', 1, true, null, ['A'], {}, undefined])('%j は誤り', (itemId) => {
    expect(invalidFields({ itemId })).toEqual(['itemId']);
  });
});

describe('数量', () => {
  test.each([1, 999])('%j は正しい', (quantity) => {
    expect(invalidFields({ quantity })).toEqual([]);
  });
  test.each([0, 1000, -1, 1.5, NaN, Infinity, '5', '', true, null, [5], {}, undefined])('%j は誤り', (quantity) => {
    expect(invalidFields({ quantity })).toEqual(['quantity']);
  });
});

describe('期限', () => {
  test.each(['2026-12-22', '2027-12-22'])('今日から365日後までの %s は正しい', (expiresOn) => {
    expect(invalidFields({ expiresOn })).toEqual([]);
  });
  test.each([
    '2026-12-21',
    '2027-12-23',
    '2027-02-29',
    '2027-04-31',
    '2026/12/23',
    '2026-1-2',
    '20261223',
    '2026-12-23T00:00:00Z',
    ' 2026-12-23',
    '',
    20261223,
    true,
    null,
    ['2026-12-23'],
    {},
    undefined,
  ])('%j は誤り', (expiresOn) => {
    expect(invalidFields({ expiresOn })).toEqual(['expiresOn']);
  });
  test('うるう日をはさむと、365日後は翌年の同じ日の前日になる', () => {
    expect(invalidFields({ expiresOn: '2028-12-21' }, '2027-12-22')).toEqual([]);
    expect(invalidFields({ expiresOn: '2028-12-22' }, '2027-12-22')).toEqual(['expiresOn']);
    expect(invalidFields({ expiresOn: '2028-02-29' }, '2027-12-22')).toEqual([]);
  });
});

describe('担当者名', () => {
  test.each([
    ['1文字', '青'],
    ['20文字', 'あ'.repeat(20)],
    ['絵文字20個', '🍚'.repeat(20)],
    ['空白を除くと20文字', '\u3000 ' + 'あ'.repeat(20) + ' \u3000'],
    ['記号', '<b>太郎</b>&"'],
  ])('%s は正しい', (_, staff) => {
    expect(validateLot({ ...VALID, staff }, TODAY).values?.staff).toBe(staff.trim());
  });
  test.each([
    ['空', ''],
    ['空白だけ', ' 　\t\n'],
    ['21文字', 'あ'.repeat(21)],
    ['絵文字21個', '🍚'.repeat(21)],
    ['NULを含む', '青\0木'],
    ['対になっていないサロゲート', '青\ud800'],
    ['数値', 1],
    ['真偽値', true],
    ['null', null],
    ['配列', ['青木']],
    ['オブジェクト', {}],
    ['項目なし', undefined],
  ])('%s は誤り', (_, staff) => {
    expect(invalidFields({ staff })).toEqual(['staff']);
  });
  test('長すぎるときは、いまの文字数を示す', () => {
    expect(validateLot({ ...VALID, staff: ` ${'🍚'.repeat(21)} ` }, TODAY).fields?.staff).toBe(
      '担当者名は、20文字以内で入力してください（いまは21文字です）。',
    );
  });
});

test('出庫では、期限を求めず、渡されても使わない', () => {
  const { expiresOn, ...shipment } = VALID;
  expect(validateShipment(shipment)).toEqual({ values: shipment });
  expect(validateShipment({ ...shipment, expiresOn, staff: ' 青木 ' })).toEqual({ values: shipment });
  expect(Object.keys(validateShipment({}).fields!)).toEqual(['itemId', 'quantity', 'staff']);
});

describe('数量の入力欄の文字', () => {
  test.each([
    ['5', 5],
    [' 12 ', 12],
    ['\u3000９９９', 999],
    ['1０', 10],
    ['1000', 1000],
  ])('%j は %d', (text, quantity) => {
    expect(parseQuantity(text)).toBe(quantity);
  });
  test.each(['', ' ', '-1', '+1', '1.5', '1e2', '0x10', '1 0', '1,000', '5²', '五', 'abc'])('%j は数値にしない', (text) => {
    expect(parseQuantity(text)).toBeNaN();
  });
});

test('操作IDは、そのまま保存できる1〜100文字の文字列に限る', () => {
  const valid = ['x', 'x'.repeat(100), '操作-1'];
  const invalid = ['', 'x'.repeat(101), 'a\0b', 'a\ud800', 1, true, null, undefined, ['x'], {}];
  expect([...valid, ...invalid].filter(isOperationId)).toEqual(valid);
});
