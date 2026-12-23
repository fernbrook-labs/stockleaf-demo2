import { type ComponentProps, useId } from 'react';
import type { Item } from '../shared/types.ts';
import { Icon } from './Icon.tsx';

/** どの入力欄にも共通の、値と変更と誤りの説明 */
export interface FieldProps {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}

interface TextFieldProps extends FieldProps, Omit<ComponentProps<'input'>, keyof FieldProps> {
  label: string;
  hint?: string | undefined;
  unit?: string;
}

/** 見出し、入力、直し方の説明をひとまとめにし、読み上げでも結び付くようにする。 */
export function TextField({ label, hint, unit, onChange, error, ...input }: TextFieldProps) {
  const id = useId();
  return (
    <div className="field">
      <div className="field__head">
        <label htmlFor={id}>{label}</label>
        {hint && (
          <span id={`${id}-hint`} className="field__hint">
            {hint}
          </span>
        )}
      </div>
      <div className="field__input">
        <input
          {...input}
          id={id}
          required
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy(id, hint, error)}
        />
        {unit}
      </div>
      <FieldError id={id} error={error} />
    </div>
  );
}

interface ItemFieldProps extends FieldProps {
  items: Item[];
}

export function ItemField({ items, value, onChange, error }: ItemFieldProps) {
  const id = useId();
  return (
    <fieldset
      className="field"
      role="radiogroup"
      aria-required="true"
      aria-invalid={error !== undefined}
      aria-describedby={describedBy(id, undefined, error)}
    >
      <legend>品目</legend>
      <div className="choices">
        {items.map((item) => (
          <label key={item.id}>
            <input type="radio" name="item" checked={value === item.id} onChange={() => onChange(item.id)} />
            <Icon name={item.id} />
            {item.name}
          </label>
        ))}
      </div>
      <FieldError id={id} error={error} />
    </fieldset>
  );
}

function FieldError({ id, error }: { id: string; error: string | undefined }) {
  return (
    error && (
      <p id={`${id}-error`} className="field__error">
        <Icon name="warning" />
        {error}
      </p>
    )
  );
}

function describedBy(id: string, hint: string | undefined, error: string | undefined): string | undefined {
  return [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
}
