import type { ItemStock, RegisteredShipment } from '../shared/types.ts';
import { type ShipmentInput, validateShipment } from '../shared/validation.ts';
import { postShipment } from './api.ts';
import { ItemField, TextField } from './fields.tsx';
import { type FormProps, RegisterDialog } from './RegisterDialog.tsx';

interface Props extends FormProps<ShipmentInput, RegisteredShipment> {
  items: ItemStock[];
}

export function ShipDialog({ items, ...form }: Props) {
  return (
    <RegisterDialog name="出庫" validate={validateShipment} send={postShipment} {...form}>
      {(bind) => {
        const item = items.find(({ id }) => id === bind('itemId').value);
        return (
          <>
            <ItemField items={items} {...bind('itemId')} />
            <TextField
              label="数量"
              hint={item && `配布可能 ${item.available}${item.unit}`}
              unit="個"
              inputMode="numeric"
              autoComplete="off"
              {...bind('quantity')}
            />
            <TextField label="担当者名" hint="20文字まで" {...bind('staff')} />
          </>
        );
      }}
    </RegisterDialog>
  );
}
