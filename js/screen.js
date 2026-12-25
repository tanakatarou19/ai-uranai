// お客さん用の画面。待機中の波、解析中、答えだけを出す。
// カンペの入った data/ は読み込まないので、この端末にカンペが届くことはない。
import { DATABASE_URL } from './config.js';
import { signIcon } from './icons.js';
import { NOW, createWriter, makeCode, showCode, watch } from './link.js';
import { $, button, el, heading, onCornerTaps } from './ui.js';
import { WAVES, react, setWave } from './wave.js';

const ANALYZE_STEPS = ['回答を読み取っています', '思考の癖を照らし合わせています', '調整ルールを組み立てています'];
const OLD_MS = 30 * 60 * 1000; // これより前の内容は、前のお客さんのものとみなして出さない
const BEAT_MS = 20000;

const store = localStorage;
let code = store.getItem('uranai.screenCode');
let paired = store.getItem('uranai.screenPaired') === 'yes';
let shownId = null;
let writer = null;
let stopWatching = () => {};
let ticker = null;

function draw(screen, ...nodes) {
  clearInterval(ticker);
  document.body.dataset.screen = screen;
  $('app').replaceChildren(...nodes);
}

function drawCode() {
  shownId = null;
  setWave(WAVES.title);
  draw('code',
    heading('手元の端末とつなぐ'),
    el('p', {}, '手元の端末に、この接続番号を入れてください。'),
    el('p', { className: 'code' }, showCode(code)),
    document.fullscreenEnabled
      ? button('全画面にする', () => document.documentElement.requestFullscreen().catch(() => {})) : '');
}

function drawIdle(show) {
  draw('idle');
  // 質問中は、回答が選ばれるたびに波だけで反応する
  if (show?.waveLevel) react(show.waveLevel, show.color);
  else setWave(WAVES.title);
}

function drawAnalyzing(show) {
  const status = heading(ANALYZE_STEPS[0]);
  setWave(WAVES.analyzing, show.color);
  draw('analyzing', status);
  // 答えを出すタイミングは占い師が決めるので、出るまで文言を繰り返す
  let step = 0;
  ticker = setInterval(() => {
    step = (step + 1) % ANALYZE_STEPS.length;
    status.textContent = ANALYZE_STEPS[step];
  }, 1800);
}

function drawResult(show) {
  // 最後のアドバイスは、しるしの名前と文が同じ形で届く。絵のある名前なら、しるしとして見せる
  const icon = signIcon(show.diagnosis);
  if (icon) {
    setWave(WAVES.advice, show.color);
    draw('advice', icon, heading(show.diagnosis), ...viewLines(show.action));
    return;
  }
  setWave(WAVES.result[show.waveLevel] ?? WAVES.result.mid, show.color);
  draw('result', heading(show.diagnosis), el('p', { className: 'action' }, show.action));
}

const viewLines = (text) => text.split('\n').map((line) => el('p', { className: 'advice' }, line));

function report() {
  if (shownId) writer.write({ ack: shownId, at: NOW });
}

function receive(show) {
  if (!show) return;
  if (!paired) {
    paired = true;
    store.setItem('uranai.screenPaired', 'yes');
  }
  if (show.id !== shownId) {
    shownId = show.id;
    const old = Date.now() - show.at > OLD_MS;
    if (show.phase === 'analyzing' && !old) drawAnalyzing(show);
    else if (show.phase === 'result' && !old) drawResult(show);
    else drawIdle(old ? null : show);
  }
  report();
}

function connect() {
  stopWatching();
  writer?.stop();
  writer = createWriter(code, 'seen');
  if (paired) drawIdle();
  else drawCode();
  stopWatching = watch(code, 'show', receive);
}

function renew() {
  code = makeCode();
  paired = false;
  store.setItem('uranai.screenCode', code);
  store.setItem('uranai.screenPaired', 'no');
  connect();
}

// 表示中に画面が消えないようにする。対応していない端末では何もしない
async function keepAwake() {
  try {
    if (document.visibilityState === 'visible') await navigator.wakeLock?.request('screen');
  } catch { /* 電池の節約設定などで断られることがある */ }
}

if (DATABASE_URL) {
  store.setItem('uranai.role', 'screen');
  onCornerTaps(renew);
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();
  setInterval(report, BEAT_MS);
  if (code) connect();
  else renew();
} else {
  setWave(WAVES.title);
  draw('code', heading('準備中です'), el('p', {}, '2台をつなぐ設定がまだ済んでいません。'));
}
