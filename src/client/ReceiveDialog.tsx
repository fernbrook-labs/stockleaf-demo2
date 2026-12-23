import { useEffect, useRef, useState } from 'react';
import { formatDate } from '../shared/dates.ts';
import type { ItemId } from '../shared/items.ts';
import type { Item, ReceivedLot } from '../shared/types.ts';
import { expiryRange, type LotInput, parseQuantity, type Validated, validateLot } from '../shared/validation.ts';
import { createOperationId, postLot, RefusedError } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { ItemField, TextField } from './fields.tsx';
import { Icon } from './Icon.tsx';

/** 入力欄に入っているままの値 */
interface Values {
  itemId: ItemId | '';
  quantity: string;
  expiresOn: string;
  staff: string;
}

/** 最後に送った入庫。同じ内容で再送するときは、同じ操作IDを使う */
export interface Sent {
  lot: LotInput;
  operationId: string;
  /** 応答を受け取れず、登録できたか分からない */
  unknown: boolean;
}

interface Props {
  items: Item[];
  today: string;
  /** 絞り込み中の品目 */
  itemId: ItemId | null;
  /** 登録できたか分からないまま閉じた入庫。開き直したときに、続きから再送できるようにする */
  unsettled: Sent | null;
  onDone: (lot: ReceivedLot) => void;
  onFailed: () => void;
  onClose: (unsettled: Sent | null) => void;
}

const UNKNOWN_RESULT =
  '通信かサーバーの問題で、登録できたか分かりません。入力を変えずにもう一度「入庫を登録」を押すと、二重に登録せずに結果を確かめられます。入力を変えると、別の入庫になります。';

export function ReceiveDialog({ items, today, itemId, unsettled, onDone, onFailed, onClose }: Props) {
  const [values, setValues] = useState<Values>(
    unsettled
      ? { ...unsettled.lot, quantity: String(unsettled.lot.quantity) }
      : { itemId: itemId ?? '', quantity: '', expiresOn: '', staff: '' },
  );
  const [sent, setSent] = useState(unsettled);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState(unsettled && UNKNOWN_RESULT);
  const [sending, setSending] = useState(false);
  // 画面が変わるのを待たずに、次の送信と入力の変更を止める
  const locked = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input[aria-invalid=true], [aria-invalid=true] input')?.focus();
  }, [errors]);

  function change(part: Partial<Values>) {
    // 送信中に変えると、失敗のあとの入力が、送った内容と違うものになる。そのまま再送すると、二重に登録してしまう
    if (!locked.current) setValues((current) => ({ ...current, ...part }));
  }

  async function submit() {
    if (locked.current) return;

    const input = {
      itemId: values.itemId,
      quantity: parseQuantity(values.quantity),
      expiresOn: values.expiresOn,
      staff: values.staff.trim(),
    };
    const same = sent && isSame(sent.lot, input) ? sent : null;
    // 登録できたか分からない入庫は、検証せずに送る。日付が変わって期限が過ぎたあとでも、結果を確かめられる
    const checked: Validated<LotInput> = same?.unknown ? { values: same.lot } : validateLot(input, today);
    if (checked.fields) {
      setErrors(checked.fields);
      return;
    }

    const lot = checked.values;
    const operationId = same?.operationId ?? createOperationId();
    locked.current = true;
    setSending(true);
    setErrors({});
    setFailure(null);
    setSent({ lot, operationId, unknown: true });
    try {
      onDone(await postLot({ ...lot, operationId }));
    } catch (error) {
      if (error instanceof RefusedError && !(same?.unknown && error.status >= 500)) {
        setSent({ lot, operationId, unknown: false });
        setErrors(error.fields);
        setFailure(`登録できませんでした。${error.message}`);
      } else {
        // 分からない入庫の再送が500になったときも、分からないままとする。登録済みかを確かめる前に失敗することがある
        setFailure(UNKNOWN_RESULT);
      }
      locked.current = false;
      setSending(false);
      onFailed();
    }
  }

  const { min, max } = expiryRange(today);
  return (
    <Dialog title="入庫する" busy={sending} onClose={() => onClose(sent?.unknown ? sent : null)}>
      <form
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <ItemField
          items={items}
          value={values.itemId}
          onChange={(itemId) => change({ itemId })}
          error={errors.itemId}
        />
        <TextField
          label="数量"
          unit="個"
          inputMode="numeric"
          autoComplete="off"
          value={values.quantity}
          onChange={(event) => change({ quantity: event.target.value })}
          error={errors.quantity}
        />
        <TextField
          label="期限"
          hint={`${formatDate(min)}から${formatDate(max)}まで`}
          type="date"
          min={min}
          max={max}
          value={values.expiresOn}
          onChange={(event) => change({ expiresOn: event.target.value })}
          error={errors.expiresOn}
        />
        <TextField
          label="担当者名"
          hint="20文字まで"
          value={values.staff}
          onChange={(event) => change({ staff: event.target.value })}
          error={errors.staff}
        />
        {failure && (
          <div className="notice notice--failed" role="alert">
            <Icon name="warning" />
            <p>{failure}</p>
          </div>
        )}
        <div className="actions">
          <button
            type="button"
            className="button"
            aria-disabled={sending}
            onClick={(event) => {
              if (!sending) event.currentTarget.closest('dialog')!.close();
            }}
          >
            閉じる
          </button>
          <button type="submit" className="button button--main" aria-disabled={sending}>
            {sending ? '登録しています…' : '入庫を登録'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function isSame(lot: LotInput, input: Record<keyof LotInput, unknown>): boolean {
  return (Object.keys(lot) as (keyof LotInput)[]).every((key) => lot[key] === input[key]);
}
