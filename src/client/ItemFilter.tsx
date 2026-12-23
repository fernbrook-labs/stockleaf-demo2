import type { ItemId } from '../shared/items.ts';
import type { Item } from '../shared/types.ts';

interface Props {
  items: Item[];
  /** null は全品目 */
  selected: ItemId | null;
  onSelect: (id: ItemId | null) => void;
}

export function ItemFilter({ items, selected, onSelect }: Props) {
  return (
    <fieldset className="filter">
      <legend>表示する品目</legend>
      <div className="filter__options">
        {[{ id: null, name: '全品目' }, ...items].map(({ id, name }) => (
          <label key={id}>
            <input type="radio" name="item-filter" checked={selected === id} onChange={() => onSelect(id)} />
            {name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
