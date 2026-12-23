import type { ItemId } from '../shared/items.ts';

/** 24×24 の枠に、線で描く絵記号 */
const PATHS = {
  // 品目。茶わん、缶詰、湯気の立つ器
  A: 'M4 9.5h16l-1.2 8a2.5 2.5 0 0 1-2.5 2H7.7a2.5 2.5 0 0 1-2.5-2zM2.8 9.5h18.4M6 9.5C6.3 6.4 8.8 4.5 12 4.5s5.7 1.9 6 5M10 7.3h.01M13.5 6.8h.01',
  B: 'M20 6c0 1.5-3.6 2.7-8 2.7S4 7.5 4 6s3.6-2.7 8-2.7S20 4.5 20 6zM4 6v12c0 1.5 3.6 2.7 8 2.7s8-1.2 8-2.7V6M7.5 13.7c1.6-2 4.8-2 6.5 0-1.7 2-4.9 2-6.5 0zM14 13.7l2.5-1.6v3.2z',
  C: 'M3 11h18a9 9 0 0 1-5.5 8.3V21h-7v-1.7A9 9 0 0 1 3 11zM9 8c-1.2-1.3 1.2-2.3 0-4M14 8c-1.2-1.3 1.2-2.3 0-4',
  // 操作と状態
  receive: 'M12 3v10M8 9.3l4 4 4-4M4 14v5.5h16V14',
  ship: 'M12 13.5V3.5M8 7.2l4-4 4 4M4 14v5.5h16V14',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.3M20 4v5.3h-5.3',
  available: 'm5 12.5 4.5 4.5L19 7.5',
  expired: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0zM6 6l12 12',
  cancelled: 'M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3',
  warning: 'M12 4 2.8 19.5h18.4zM12 10v4.5M12 17h.01',
} satisfies Record<ItemId, string> & Record<string, string>;

/** 文字に添える絵記号。読み上げの対象にしないので、必ず同じ意味の文字と一緒に使う。 */
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
