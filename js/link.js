import { DATABASE_URL } from './config.js';
import { wait } from './ui.js';

/**
 * 2台の端末をつなぐ通信。Firebase Realtime Database のREST APIだけを使う。
 *
 * rooms/<接続番号>/show : 手元の端末が書く。お客さん画面に出す内容（状態と答え）だけを入れる。
 *                         カンペとお客さんの回答は、絶対に入れない。
 * rooms/<接続番号>/seen : お客さん画面が書く。いま表示している内容の番号を返す。
 *
 * pairs/<4桁の番号> : つなぐときだけ使う。お客さん画面が接続番号を5分間だけ預け、つながったら消す。
 *                      4桁は短くて当てられやすいので、つながったあとの通信には使わない。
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

const base = DATABASE_URL.replace(/\/$/, '');
const address = (code, part) => `${base}/rooms/${code}/${part}.json`;
const pinAddress = (pin) => `${base}/pairs/${pin}.json`;
const request = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(8000) });

export const PIN_REFRESH_MS = 4 * 60 * 1000; // 預けた番号は5分で切れるので、その前に預け直す

/** 入力された4桁の番号を整える。4桁の数字でなければ null */
export function readPin(text) {
  const pin = text.normalize('NFKC').replace(/\D/g, '');
  return /^[1-9]\d{3}$/.test(pin) && !/[a-z]/i.test(text) ? pin : null;
}

/**
 * 4桁の番号に接続番号を預け、使えた番号を返す。ほかの端末が使用中の番号は避ける。
 * データベースのルールが古くて4桁を使えないときは null。通信できないときは例外になる。
 */
export async function claimPin(code, current = null) {
  let pin = current;
  for (let i = 0; i < 4; i += 1) {
    pin ??= String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
    const response = await request(pinAddress(pin), { method: 'PUT', body: JSON.stringify({ room: code, at: NOW }) });
    if (response.ok) return pin;
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
    pin = null;
  }
  return null;
}

/** 使い終えた番号を消す。消せなくても5分で使えなくなる */
export const releasePin = (pin) => request(pinAddress(pin), { method: 'DELETE' }).catch(() => {});

/** 4桁の番号から接続番号を引く。見つからなければ null。通信できないときは例外になる */
export async function findRoom(pin) {
  const response = await request(pinAddress(pin));
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
  return response.ok ? (await response.json())?.room ?? null : null;
}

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
