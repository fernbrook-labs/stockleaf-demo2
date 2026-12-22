/** 扱う品目。追加や変更の機能はないので、ここで固定する。DBの初期データにも使う。 */
export const ITEMS = [
  { id: 'A', name: 'パックごはん', unit: '個' },
  { id: 'B', name: 'さば缶', unit: '個' },
  { id: 'C', name: '野菜スープ', unit: '個' },
] as const;

export type ItemId = (typeof ITEMS)[number]['id'];
