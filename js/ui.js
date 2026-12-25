export const $ = (id) => document.getElementById(id);

/** 要素を作る。文字は必ずテキストとして入れる（データの内容をHTMLとして解釈しない） */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null));
  return node;
}

export const button = (text, onclick, className = '', disabled = false) =>
  el('button', { type: 'button', onclick, className, disabled }, text);

export const heading = (text) => el('h1', { tabIndex: -1 }, text);

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 画面右上の隅を1.5秒以内に3回タップし、確認で「切り替える」を選んだら実行する */
export function onCornerTaps(action) {
  let taps = [];
  $('corner').addEventListener('click', () => {
    const now = Date.now();
    taps = [...taps.filter((t) => now - t < 1500), now];
    if (taps.length < 3) return;
    taps = [];
    $('switch').returnValue = 'no';
    $('switch').showModal();
  });
  $('switch').addEventListener('close', () => {
    if ($('switch').returnValue === 'yes') action();
  });
}
