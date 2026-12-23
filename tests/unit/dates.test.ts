import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { addDays, formatDate, formatDateTime, isExpired, isRealDate, toJstDate } from '../../src/shared/dates.ts';

describe('日本時間の日付', () => {
  test.each([
    ['2026-12-22T23:59:59.999+09:00', '2026-12-22'],
    ['2026-12-23T00:00:00.000+09:00', '2026-12-23'],
    ['2026-12-31T14:59:59.999Z', '2026-12-31'],
    ['2026-12-31T15:00:00.000Z', '2027-01-01'],
  ])('%s は %s', (time, date) => {
    expect(toJstDate(new Date(time))).toBe(date);
  });

  test.each([
    ['UTC', 0],
    ['Asia/Tokyo', -540],
    ['America/Los_Angeles', 480],
    ['Pacific/Kiritimati', -840],
  ])('実行する環境のタイムゾーンが %s でも変わらない', (timeZone, offset) => {
    const script = `
      import { toJstDate } from './src/shared/dates.ts';
      const before = new Date('2026-12-22T23:59:59.999+09:00');
      const after = new Date(before.getTime() + 1);
      console.log(JSON.stringify([before.getTimezoneOffset(), toJstDate(before), toJstDate(after)]));
    `;
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '--eval', script], {
      env: { ...process.env, TZ: timeZone },
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual([offset, '2026-12-22', '2026-12-23']);
  });
});

test.each([
  ['2026-12-22', 365, '2027-12-22'],
  ['2027-12-22', 365, '2028-12-21'],
  ['2028-02-28', 1, '2028-02-29'],
  ['2026-12-31', 1, '2027-01-01'],
])('%s の%d日後は %s', (date, days, expected) => {
  expect(addDays(date, days)).toBe(expected);
});

describe('実在する日付', () => {
  test.each(['2026-12-22', '2028-02-29', '2027-12-31'])('%s は実在する', (value) => {
    expect(isRealDate(value)).toBe(true);
  });

  test.each(['2027-02-29', '2026-02-30', '2026-13-01', '2026-00-10', '2026-12-32', '2026/12/22', '2026-1-2', ' 2026-12-22', '2026-12-22\n', ''])(
    '%j は実在しないか、形式が違う',
    (value) => {
      expect(isRealDate(value)).toBe(false);
    },
  );
});

test('表示用の日付には、余分な0を付けない', () => {
  expect(formatDate('2027-01-05')).toBe('2027年1月5日');
});

test.each([
  ['2026-12-31T14:59:59.999Z', '2026年12月31日 23:59'],
  ['2026-12-31T15:00:00.000Z', '2027年1月1日 00:00'],
  ['2027-01-05T00:05:00.000Z', '2027年1月5日 09:05'],
])('%s を、日本時間の %s と表示する', (time, expected) => {
  expect(formatDateTime(time)).toBe(expected);
});

test.each([
  ['2026-12-21', '2026-12-22', true],
  ['2026-12-22', '2026-12-22', false],
  ['2026-12-23', '2026-12-22', false],
  ['2026-12-31', '2027-01-01', true],
  ['2027-01-01', '2026-12-31', false],
])('期限が %s のとき、%s に期限切れかどうかは %s', (expiresOn, today, expected) => {
  expect(isExpired(expiresOn, today)).toBe(expected);
});
