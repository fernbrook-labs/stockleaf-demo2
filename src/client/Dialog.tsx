import { type ReactNode, type Ref, type SyntheticEvent, useId, useLayoutEffect, useRef } from 'react';
import { Notice } from './Notice.tsx';

interface Props {
  title: string;
  closeLabel: string;
  submitLabel: string;
  /** 送信中に、submitLabel の代わりに表示する */
  busyLabel: string;
  /** 送信中かどうか。送信中は閉じない */
  busy: boolean;
  /** 失敗の説明 */
  failure: string | null;
  formRef?: Ref<HTMLFormElement>;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** 表示している間だけ開くダイアログ。閉じると、フォーカスは開く前の位置に戻る。 */
export function Dialog(props: Props) {
  const { title, closeLabel, submitLabel, busyLabel, busy, failure, formRef, onSubmit, onClose, children } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  // 閉じる操作は onClose で伝え、実際には画面から外すときに閉じる。外れたあとではフォーカスが戻らないので、useEffect では間に合わない
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // 入力欄がなければ、見出しから始める。下にあるボタンから始めると、内容が長いときに、先頭が隠れてしまう
    const start = dialog.querySelector<HTMLElement>('input:checked') ?? dialog.querySelector('input') ?? heading.current!;
    start.focus();
    return () => dialog.close();
  }, []);

  function requestClose() {
    if (!busy) onClose();
  }

  /** Esc を続けて押すと、cancel を止めても閉じるブラウザがある */
  function handleForcedClose(event: SyntheticEvent<HTMLDialogElement>) {
    // 開き直したあとに、前の分の close が届くことがある
    if (event.currentTarget.open) return;
    if (busy) event.currentTarget.showModal();
    else onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClose={handleForcedClose}
    >
      <h2 id={titleId} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {failure && (
          <Notice kind="failed">
            <p>{failure}</p>
          </Notice>
        )}
        <div className="actions">
          <button type="button" className="button" aria-disabled={busy} onClick={requestClose}>
            {closeLabel}
          </button>
          <button type="submit" className="button button--main" aria-disabled={busy}>
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
