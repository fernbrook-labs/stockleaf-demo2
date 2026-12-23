import type { Locator } from '@playwright/test';

interface Box {
  name: string;
  owner: Element;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * 重なって読めない場所、枠からはみ出した場所、文字が見切れた入力欄を、説明の文にして返す。なければ空になる。
 * 文字、ボタン、入力欄を調べる。透明にして重ねたラジオボタンと、読み上げのために隠した文字は除く。
 */
export function findLayoutProblems(root: Locator): Promise<string[]> {
  // この中は、ブラウザで実行される
  return root.evaluate((element) => {
    const ancestorsOf = (target: Element): Element[] =>
      target === element ? [target] : [target, ...ancestorsOf(target.parentElement!)];
    const isHidden = (target: Element) =>
      ancestorsOf(target).some((ancestor) => {
        const { clipPath, opacity } = getComputedStyle(ancestor);
        return clipPath !== 'none' || opacity === '0';
      });

    const problems = new Set<string>();
    const boxes: Box[] = [];
    for (const owner of element.querySelectorAll('button, input')) {
      if (isHidden(owner)) continue;
      const { left, right, top, bottom } = owner.getBoundingClientRect();
      boxes.push({ name: owner.textContent || '入力欄', owner, left, right, top, bottom });
      if (owner.scrollWidth > owner.clientWidth) problems.add(`「${(owner as HTMLInputElement).value}」が見切れている`);
    }
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      const owner = text.parentElement!;
      const name = text.textContent!.trim();
      if (name === '' || isHidden(owner)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const { left, right, top, bottom, height } of range.getClientRects()) {
        // 行の高さは文字より大きい。上下の余白を除いて、文字のある所だけを比べる
        boxes.push({ name, owner, left, right, top: top + height * 0.2, bottom: bottom - height * 0.2 });
      }
    }

    for (const [index, box] of boxes.entries()) {
      for (const ancestor of ancestorsOf(box.owner)) {
        const { left, right, width } = ancestor.getBoundingClientRect();
        if (width > 0 && (box.left < left - 1 || box.right > right + 1)) {
          problems.add(`「${box.name}」が ${ancestor.tagName}.${ancestor.className} からはみ出している`);
        }
      }
      for (const other of boxes.slice(index + 1)) {
        if (box.owner.contains(other.owner) || other.owner.contains(box.owner)) continue;
        const width = Math.min(box.right, other.right) - Math.max(box.left, other.left);
        const height = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
        if (width > 1 && height > 1) problems.add(`「${box.name}」と「${other.name}」が重なっている`);
      }
    }
    return [...problems];
  });
}

/** ページ全体が、横にはみ出した幅 */
export function sidewaysScroll(root: Locator): Promise<number> {
  return root.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}
