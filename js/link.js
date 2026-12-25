import { DATABASE_URL } from './config.js';
import { wait } from './ui.js';

/**
 * 2台の端末をつなぐ通信。Firebase Realtime Database のREST APIだけを使う。
 *
 * rooms/<接続番号>/show : 手元の端末が書く。お客さん画面に出す内容（状態と答え）だけを入れる。
 *                         カンペとお客さんの回答は、絶対に入れない。
 * rooms/<接続番号>/seen : お客さん画面が書く。いま表示している内容の番号を返す。
 */

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 見間違えやすい I O 0 1 は使わない
const SILENCE_MS = 75000; // Firebaseは30秒ごとに合図を送る。それが途絶えたらつなぎ直す

export const NOW = { '.sv': 'timestamp' }; // 書き込むと、サーバーの時刻に置き換わる

export function makeCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => LETTERS[n % 32]).join('');
}

/** 入力された接続番号を整える。正しい形でなければ null */
export function readCode(text) {
  const code = text.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 8 && [...code].every((c) => LETTERS.includes(c)) ? code : null;
}

export const showCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

const address = (code, part) => `${DATABASE_URL.replace(/\/$/, '')}/rooms/${code}/${part}.json`;

/** 書き込み役を作る。失敗したら送り直し、待っている間に新しい内容が来たら古いほうは捨てる */
export function createWriter(code, part) {
  let latest = null;
  let busy = false;
  let stopped = false;
  async function run() {
    if (busy) return;
    busy = true;
    while (latest && !stopped) {
      const item = latest;
      try {
        const response = await fetch(address(code, part), {
          method: 'PUT',
          body: JSON.stringify(item),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (item === latest) latest = null;
      } catch {
        await wait(1500);
      }
    }
    busy = false;
  }
  return {
    write(value) {
      latest = value;
      run();
    },
    stop() {
      stopped = true;
    },
  };
}

/** 変化を受け取り続ける。切れたら自動でつなぎ直す。戻り値を呼ぶと止まる */
export function watch(code, part, onValue) {
  let source;
  let lastSign;
  let retry;
  const open = () => {
    clearTimeout(retry);
    source?.close();
    lastSign = Date.now();
    source = new EventSource(address(code, part));
    source.addEventListener('put', (event) => {
      lastSign = Date.now();
      onValue(JSON.parse(event.data).data);
    });
    source.addEventListener('keep-alive', () => { lastSign = Date.now(); });
    source.addEventListener('error', () => {
      // 通信の瞬断はブラウザがつなぎ直す。完全に閉じたときだけ、こちらで開き直す
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(retry);
        retry = setTimeout(open, 3000);
      }
    });
  };
  const wake = () => { if (document.visibilityState === 'visible') open(); };
  const guard = setInterval(() => { if (Date.now() - lastSign > SILENCE_MS) open(); }, 5000);
  addEventListener('online', open);
  document.addEventListener('visibilitychange', wake);
  open();
  return () => {
    clearTimeout(retry);
    clearInterval(guard);
    removeEventListener('online', open);
    document.removeEventListener('visibilitychange', wake);
    source.close();
  };
}
