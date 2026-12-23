import { type ReactNode, type Ref, useId } from 'react';
import type { ItemId } from '../shared/items.ts';
import type { Item } from '../shared/types.ts';
import { Icon } from './Icon.tsx';

export interface Column<Row> {
  label: string;
  className?: string;
  render: (row: Row, item: Item) => ReactNode;
}

/** どの表にも共通の、品目の列 */
export const ITEM_COLUMN: Column<unknown> = {
  label: '品目',
  className: 'lead',
  render: (_, item) => (
    <span className="with-icon">
      <Icon name={item.id} />
      {item.name}
    </span>
  ),
};

interface Props<Row> {
  title: string;
  /** 見出しにフォーカスを移すときに渡す */
  headingRef?: Ref<HTMLHeadingElement>;
  /** 見出しのすぐ下に出す知らせ */
  notice?: ReactNode;
  /** 並べるものの名前。0件のときの文に使う */
  subject: string;
  columns: Column<Row>[];
  rows: Row[];
  rowClass: (row: Row) => string | undefined;
  items: Item[];
  /** null は全品目 */
  selected: ItemId | null;
}

/** 在庫一覧と出庫履歴に共通の表。選んだ品目の行だけを表示する。 */
export function Ledger<Row extends { id: number; itemId: ItemId }>(props: Props<Row>) {
  const { title, headingRef, notice, subject, columns, rows, rowClass, items, selected } = props;
  const headingId = useId();
  const itemOf = (id: ItemId) => items.find((item) => item.id === id)!;
  const shown = rows.filter((row) => selected === null || row.itemId === selected);

  // 狭い幅では、CSSで1行を縦に積む。display を変えても表として読み上げられるように、role を明示する
  return (
    <section className="section">
      <h2 id={headingId} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {title}
      </h2>
      {notice}
      {shown.length === 0 ? (
        <p className="empty">
          {selected !== null && `${itemOf(selected).name}の`}
          {subject}はありません。
        </p>
      ) : (
        <table className="ledger" role="table" aria-labelledby={headingId}>
          <thead role="rowgroup">
            <tr role="row">
              {columns.map(({ label, className }) => (
                <th key={label} role="columnheader" scope="col" className={className}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {shown.map((row) => (
              <tr key={row.id} role="row" className={rowClass(row)}>
                {columns.map(({ label, className, render }) => (
                  <td key={label} role="cell" data-label={label} className={className}>
                    {render(row, itemOf(row.itemId))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
