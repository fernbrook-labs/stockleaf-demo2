import { formatDate } from '../shared/dates.ts';
import type { Item, ReceivedLot } from '../shared/types.ts';
import { expiryRange, type LotInput, validateLot } from '../shared/validation.ts';
import { postLot } from './api.ts';
import { ItemField, TextField } from './fields.tsx';
import { type FormProps, RegisterDialog } from './RegisterDialog.tsx';

interface Props extends FormProps<LotInput, ReceivedLot> {
  items: Item[];
  today: string;
}

export function ReceiveDialog({ items, today, ...form }: Props) {
  const { min, max } = expiryRange(today);
  return (
    <RegisterDialog name="入庫" validate={(entered) => validateLot(entered, today)} send={postLot} {...form}>
      {(bind) => (
        <>
          <ItemField items={items} {...bind('itemId')} />
          <TextField label="数量" unit="個" inputMode="numeric" autoComplete="off" {...bind('quantity')} />
          <TextField
            label="期限"
            hint={`${formatDate(min)}から${formatDate(max)}まで`}
            type="date"
            min={min}
            max={max}
            {...bind('expiresOn')}
          />
          <TextField label="担当者名" hint="20文字まで" {...bind('staff')} />
        </>
      )}
    </RegisterDialog>
  );
}
