import { useRef, useState } from 'react';
import type { Shipment } from '../shared/types.ts';
import { postCancellation, RefusedError } from './api.ts';
import { Breakdown } from './Breakdown.tsx';
import { Dialog } from './Dialog.tsx';

const UNKNOWN_RESULT =
  '通信かサーバーの問題で、取り消せたか分かりません。もう一度「取消を確定」を押すと、二重に戻さずに結果を確かめられます。';

interface Props {
  shipment: Shipment;
  itemName: string;
  onDone: () => void;
  /** すでに取消済みなど、もう一度押しても取り消せないとき */
  onRefused: (reason: string) => void;
  onFailed: () => void;
  /** unknown は、取り消せたか分からないまま閉じるときに true */
  onClose: (unknown: boolean) => void;
}

export function CancelDialog({ shipment, itemName, onDone, onRefused, onFailed, onClose }: Props) {
  const { id, quantity, allocations } = shipment;
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // 画面が変わるのを待たずに、次の送信を止める
  const locked = useRef(false);

  async function submit() {
    if (locked.current) return;
    locked.current = true;
    setSending(true);
    setFailure(null);
    try {
      await postCancellation(id);
      onDone();
    } catch (error) {
      if (error instanceof RefusedError && error.status < 500) {
        onRefused(error.message);
        return;
      }
      locked.current = false;
      setSending(false);
      // 分からない取消のやり直しが500になったときも、分からないままとする。前の要求で取り消せていることがある
      const known = error instanceof RefusedError && failure !== UNKNOWN_RESULT;
      setFailure(known ? `取り消せませんでした。${error.message}` : UNKNOWN_RESULT);
      onFailed();
    }
  }

  return (
    <Dialog
      title="出庫を取り消す"
      closeLabel="戻る"
      submitLabel="取消を確定"
      busyLabel="取り消しています…"
      busy={sending}
      failure={failure}
      onSubmit={() => void submit()}
      onClose={() => onClose(failure === UNKNOWN_RESULT)}
    >
      <p>次の内訳のとおりに、元のロットへ数量を戻します。取り消したあとは、出庫済みに戻せません。</p>
      <dl className="facts">
        <dt>出庫ID</dt>
        <dd>{id}</dd>
        <dt>品目</dt>
        <dd>{itemName}</dd>
        <dt>数量</dt>
        <dd>{quantity}個</dd>
        <dt>内訳</dt>
        <dd className="facts__breakdown">
          <Breakdown allocations={allocations} />
        </dd>
      </dl>
    </Dialog>
  );
}
