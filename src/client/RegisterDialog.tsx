import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ItemId } from '../shared/items.ts';
import { parseQuantity, type Validated } from '../shared/validation.ts';
import { createOperationId, RefusedError } from './api.ts';
import { Dialog } from './Dialog.tsx';
import type { FieldProps } from './fields.tsx';
import { Icon } from './Icon.tsx';

/** 入力欄に入っているままの値。出庫では、期限は空のまま使わない */
interface Values {
  itemId: string;
  quantity: string;
  expiresOn: string;
  staff: string;
}

/** 最後に送った内容。同じ内容で再送するときは、同じ操作IDを使う */
export interface Sent<Input> {
  /** 送ったときの、入力欄の値 */
  values: Values;
  input: Input;
  operationId: string;
  /** 応答を受け取れず、登録できたか分からない */
  unknown: boolean;
}

/** 入庫と出庫のフォームに、共通して渡すもの */
export interface FormProps<Input, Result> {
  /** 絞り込み中の品目 */
  itemId: ItemId | null;
  /** 登録できたか分からないまま閉じた内容。開き直したときに、続きから再送できるようにする */
  unsettled: Sent<Input> | null;
  onDone: (result: Result) => void;
  onFailed: () => void;
  onClose: (unsettled: Sent<Input> | null) => void;
}

interface Props<Input, Result> extends FormProps<Input, Result> {
  name: '入庫' | '出庫';
  validate: (entered: Record<string, unknown>) => Validated<Input>;
  send: (input: Input & { operationId: string }) => Promise<Result>;
  /** 入力欄。bind で、値と変更と誤りの説明をつなぐ */
  children: (bind: (key: keyof Values) => FieldProps) => ReactNode;
}

/** 入庫と出庫に共通の、入力と送信。連打や、通信が切れたあとの再送で、二重に登録しないようにする。 */
export function RegisterDialog<Input extends object, Result>(props: Props<Input, Result>) {
  const { name, itemId, unsettled, validate, send, onDone, onFailed, onClose, children } = props;
  const unknownResult = `通信かサーバーの問題で、登録できたか分かりません。入力を変えずにもう一度「${name}を登録」を押すと、二重に登録せずに結果を確かめられます。入力を変えると、別の${name}になります。`;

  const [values, setValues] = useState<Values>(
    unsettled?.values ?? { itemId: itemId ?? '', quantity: '', expiresOn: '', staff: '' },
  );
  const [sent, setSent] = useState(unsettled);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState(unsettled && unknownResult);
  const [sending, setSending] = useState(false);
  // 画面が変わるのを待たずに、次の送信と入力の変更を止める
  const locked = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input[aria-invalid=true], [aria-invalid=true] input')?.focus();
  }, [errors]);

  const bind = (key: keyof Values): FieldProps => ({
    value: values[key],
    onChange: (value) => {
      // 送信中に変えると、失敗のあとの入力が、送った内容と違うものになる。そのまま再送すると、二重に登録してしまう
      if (!locked.current) setValues((current) => ({ ...current, [key]: value }));
    },
    error: errors[key],
  });

  async function submit() {
    if (locked.current) return;

    const entered = { ...values, quantity: parseQuantity(values.quantity), staff: values.staff.trim() };
    const same = sent && isSame(sent.input, entered) ? sent : null;
    // 登録できたか分からない内容は、検証せずに送る。日付が変わって期限が過ぎたあとでも、結果を確かめられる
    const checked: Validated<Input> = same?.unknown ? { values: same.input } : validate(entered);
    if (checked.fields) {
      setErrors(checked.fields);
      return;
    }

    const input = checked.values;
    const operationId = same?.operationId ?? createOperationId();
    locked.current = true;
    setSending(true);
    setErrors({});
    setFailure(null);
    setSent({ values, input, operationId, unknown: true });
    try {
      onDone(await send({ ...input, operationId }));
    } catch (error) {
      if (error instanceof RefusedError && !(same?.unknown && error.status >= 500)) {
        setSent({ values, input, operationId, unknown: false });
        setErrors(error.fields);
        setFailure(`登録できませんでした。${error.message}`);
      } else {
        // 分からない内容の再送が500になったときも、分からないままとする。登録済みかを確かめる前に失敗することがある
        setFailure(unknownResult);
      }
      locked.current = false;
      setSending(false);
      onFailed();
    }
  }

  return (
    <Dialog title={`${name}する`} busy={sending} onClose={() => onClose(sent?.unknown ? sent : null)}>
      <form
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {children(bind)}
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
            {sending ? '登録しています…' : `${name}を登録`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function isSame(input: object, entered: Record<string, unknown>): boolean {
  return Object.entries(input).every(([key, value]) => entered[key] === value);
}
