import type { ReactNode } from 'react';
import { Icon } from './Icon.tsx';

interface Props {
  kind: 'done' | 'failed';
  children: ReactNode;
}

/** 成功か失敗の知らせ。失敗は、現れたときに読み上げる。成功は、常に置いてある role="status" の中に入れて使う */
export function Notice({ kind, children }: Props) {
  return (
    <div className={`notice notice--${kind}`} role={kind === 'failed' ? 'alert' : undefined}>
      <Icon name={kind === 'failed' ? 'warning' : 'available'} />
      {children}
    </div>
  );
}
