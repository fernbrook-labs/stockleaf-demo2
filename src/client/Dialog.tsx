import { type ReactNode, type SyntheticEvent, useId, useLayoutEffect, useRef } from 'react';

interface Props {
  title: string;
  /** 送信中など、閉じてはいけない間は true */
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** 表示している間だけ開くダイアログ。閉じると、フォーカスは開く前の位置に戻る。 */
export function Dialog({ title, busy, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // 画面から外れる前に閉じないと、フォーカスが戻らない。useEffect では間に合わない
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input:checked')?.focus();
    return () => dialog.close();
  }, []);

  function handleClose(event: SyntheticEvent<HTMLDialogElement>) {
    // 開き直したあとに、前の分の close が届くことがある
    if (event.currentTarget.open) return;
    // Esc を続けて押すと、cancel を止めても閉じるブラウザがある
    if (busy) event.currentTarget.showModal();
    else onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={handleClose}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
