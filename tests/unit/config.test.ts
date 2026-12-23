import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ConfigError, readConfig, readDbFile } from '../../src/server/config.ts';

test('何も指定しなければ、このPCの3000番と data フォルダーのDBを使う', () => {
  expect(readConfig({})).toEqual({
    port: 3000,
    host: '127.0.0.1',
    dbFile: path.resolve(import.meta.dirname, '../../data/stockleaf.db'),
    fixedNow: null,
  });
});

test('環境変数で変えられる', () => {
  const config = readConfig({
    PORT: '8080',
    HOST: '0.0.0.0',
    STOCKLEAF_DB: '/tmp/other.db',
    STOCKLEAF_NOW: '2026-12-23T09:00:00+09:00',
  });
  expect(config).toEqual({
    port: 8080,
    host: '0.0.0.0',
    dbFile: path.resolve('/tmp/other.db'),
    fixedNow: new Date('2026-12-23T00:00:00Z'),
  });
});

describe('正しくない値は、変数の名前を示して断る', () => {
  test.each(['', ' ', 'abc', '-1', '80.5', '65536', '3000 '])('PORT=%j', (value) => {
    expect(() => readConfig({ PORT: value })).toThrow(ConfigError);
    expect(() => readConfig({ PORT: value })).toThrow('PORT');
  });

  test.each([
    '',
    'あした',
    '2026-12-23',
    '2026-12-23T09:00:00',
    '2026-12-23 09:00:00+09:00',
    '2026-02-30T09:00:00+09:00',
    '2026-12-23T24:00:00+09:00',
    '2026-12-23T09:60:00+09:00',
    '2026-12-23T09:00:00+0900',
  ])('STOCKLEAF_NOW=%j', (value) => {
    expect(() => readConfig({ STOCKLEAF_NOW: value })).toThrow(ConfigError);
    expect(() => readConfig({ STOCKLEAF_NOW: value })).toThrow('STOCKLEAF_NOW');
  });

  test('HOST と STOCKLEAF_DB の空文字', () => {
    expect(() => readConfig({ HOST: '' })).toThrow('HOST');
    expect(() => readConfig({ STOCKLEAF_DB: '' })).toThrow('STOCKLEAF_DB');
    expect(() => readDbFile({ STOCKLEAF_DB: ' ' })).toThrow(ConfigError);
  });
});

test.each([
  ['2026-12-23T00:00Z', '2026-12-23T00:00:00.000Z'],
  ['2026-12-23T23:59:59.999+09:00', '2026-12-23T14:59:59.999Z'],
  ['2026-12-22T16:00:00-08:00', '2026-12-23T00:00:00.000Z'],
])('STOCKLEAF_NOW=%s を受け付ける', (value, expected) => {
  expect(readConfig({ STOCKLEAF_NOW: value }).fixedNow?.toISOString()).toBe(expected);
});
