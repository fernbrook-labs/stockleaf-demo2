import type { ItemStock } from '../shared/types.ts';
import { Icon } from './Icon.tsx';

/** 品目ごとの配布可能数と期限切れ数。絞り込みに関係なく、すべての品目を表示する。 */
export function StockSummary({ items }: { items: ItemStock[] }) {
  return (
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading" className="visually-hidden">
        品目別の集計
      </h2>
      <ul className="tags">
        {items.map((item) => (
          <li key={item.id} className="tag">
            <h3 className="tag__name">
              <Icon name={item.id} />
              {item.name}
            </h3>
            <dl className="tag__counts">
              <div className="tag__available">
                <dt>配布可能</dt>
                <dd>
                  {item.available}
                  <small>{item.unit}</small>
                </dd>
              </div>
              <div className={item.expired > 0 ? 'tag__expired tag__expired--some' : 'tag__expired'}>
                <dt>期限切れ</dt>
                <dd>
                  {item.expired}
                  <small>{item.unit}</small>
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
