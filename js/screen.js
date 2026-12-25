// お客さん用の画面。待機中の波、テーマの順位、性格判断、解析中、答えを出す。
// data/ のうち読み込むのは、お客さんに見せる文だけの personality.json。カンペの入ったファイルは読み込まない。
import { DATABASE_URL } from './config.js';
import { signIcon } from './icons.js';
import { NOW, createWriter, makeCode, showCode, watch } from './link.js';
import { countAnswers, findLength, loadPersonality, personality, pickAxis, pickQuestions, readProfile } from './personality.js';
import { RANKING, THEMES, joinAck, resultReply } from './ranking.js';
import { $, button, el, heading, onCornerTaps } from './ui.js';
import { WAVES, react, setWave } from './wave.js';

const ANALYZE_STEPS = ['回答を読み取っています', '思考の癖を照らし合わせています', '調整ルールを組み立てています'];
const OLD_MS = 30 * 60 * 1000; // これより前の内容は、前のお客さんのものとみなして出さない
const READING_MS = 3600; // 順位を出す前に、波を読み取っている様子を見せる時間
const BEAT_MS = 20000;

const store = localStorage;
let code = store.getItem('uranai.screenCode');
let paired = store.getItem('uranai.screenPaired') === 'yes';
let shownId = null;
let reply = null; // 順位へのお客さんの返事
let quizLength = findLength(); // 性格判断の長さ。手元で選んだものが順位と一緒に届く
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

/** テーマの順位を出し、合っているかをお客さんに直接答えてもらう */
function drawRanking(show) {
  const order = show.action.split(',').map((id) => THEMES.find((t) => t.id === id)).filter(Boolean);
  setWave(WAVES.analyzing, order[0].color);
  draw('reading', heading('今日の波を読み取っています'));
  ticker = setTimeout(() => {
    setWave(WAVES.result.mid, order[0].color);
    draw('ranking',
      heading(RANKING),
      el('ol', { className: 'ranks' }, order.map((t, i) => el('li', {}, el('span', {}, `${i + 1}位`), t.label))),
      el('div', { className: 'ask' },
        el('p', {}, 'いちばん気になっていることは、合っていますか？'),
        el('div', { className: 'choices' },
          choice('合っている', () => finish('y', order[0])),
          choice('少し違う', () => { tell('w'); drawPick(); }))));
  }, READING_MS);
}

function drawPick() {
  draw('pick',
    heading('素直なお気持ちをどうぞ'),
    el('p', {}, '波は揺らぐものです。いちばん気になっていることを、ひとつ選んでください。'),
    el('div', { className: 'choices' },
      THEMES.map((t, i) => choice(t.label, () => finish(String(i), t))),
      choice('今は特に悩んでいない', () => { tell('n'); (personality.axes.length ? drawInvite : drawWish)(); }, 'wide')));
}

// ---- 性格判断。特に悩みのない方に出す

function drawInvite() {
  setWave(WAVES.result.low);
  draw('invite',
    heading('穏やかな波ですね'),
    el('p', {}, `では、いまのあなたらしさを視てみませんか？ ${quizLength.total}の質問に、思いついたほうでお答えください。`),
    el('div', { className: 'choices' }, choice('はじめる', () => drawQuiz(pickQuestions(quizLength.perAxis), []), 'wide')));
}

/** 質問を1つずつ出す。answers は、この端末の外に送らない */
function drawQuiz(questions, answers) {
  tell(`p${answers.length}`);
  if (answers.length === questions.length) return drawProfile(countAnswers(questions, answers));
  const q = questions[answers.length];
  const pick = (value) => () => {
    react('mid');
    drawQuiz(questions, [...answers, value]);
  };
  draw('quiz',
    el('p', { className: 'count' }, `${questions.length}問中 ${answers.length + 1}問目`),
    heading(q.ask),
    el('div', { className: 'choices' }, choice(q.a, pick('a')), choice(q.b, pick('b'))),
    answers.length ? choice('ひとつ戻る', () => drawQuiz(questions, answers.slice(0, -1)), 'quiet') : '');
}

function drawProfile(counts) {
  const first = pickAxis(counts);
  tell(resultReply(counts, [first]));
  setWave(WAVES.analyzing);
  draw('reading', heading('回答を読み解いています'));
  ticker = setTimeout(() => {
    setWave(WAVES.title);
    draw('profile',
      heading('いまのあなたの姿'),
      el('div', { className: 'lines' }, readProfile(counts).map((axis) => el('p', {}, axis.text))),
      el('div', { className: 'choices' }, choice('アドバイスを見る', () => drawTip(counts, [first]), 'wide')));
  }, READING_MS);
}

/** アドバイスと注意。「少し違う」なら、別の軸で一度だけ出し直す */
function drawTip(counts, shown) {
  const { advice, caution } = readProfile(counts)[shown.at(-1)];
  const next = (fits) => () => {
    tell(resultReply(counts, shown, fits));
    drawWish('ほかに視てみたいことはありますか？', '気になるテーマがあれば、ひとつ選んでください。', true);
  };
  draw('profile',
    el('p', { className: 'count' }, personality.theme.label),
    heading(shown.length > 1 ? 'もうひとつのヒント' : 'これからのヒント'),
    el('div', { className: 'lines' }, el('p', {}, advice), el('p', { className: 'caution' }, caution)),
    el('div', { className: 'choices' },
      choice('しっくりくる', next(true)),
      choice('少し違う', shown.length > 1 ? next(false) : () => {
        const both = [...shown, pickAxis(counts, shown[0])];
        tell(resultReply(counts, both));
        drawTip(counts, both);
      })));
}

function drawWish(title = '穏やかな波ですね', text = 'では、もっと良くしたいことを、ひとつ選んでください。', canEnd = false) {
  draw('pick',
    heading(title),
    el('p', {}, text),
    el('div', { className: 'choices' },
      THEMES.map((t, i) => choice(t.label, () => finish(`n${i}`, t))),
      canEnd ? choice('今日はここまでにする', () => {
        tell('e');
        setWave(WAVES.title);
        draw('reading', heading('ありがとうございました'), el('p', {}, 'ぴんと来たところだけ、持ち帰ってくださいね。'));
      }, 'wide') : ''));
}

function finish(value, theme) {
  tell(value);
  react('high', theme.color);
  draw('reading', heading('ありがとうございます'), el('p', {}, `${theme.label}のことを、ゆっくり視ていきましょう。`));
}

/** 選ぶボタン。続けて押したときに、切り替わった先のボタンまで押してしまうのを防ぐ */
function choice(text, action, className = '') {
  const drawnAt = Date.now();
  return button(text, () => { if (Date.now() - drawnAt > 350) action(); }, className);
}

function tell(value) {
  reply = value;
  report();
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
  if (shownId) writer.write({ ack: joinAck(shownId, reply), at: NOW });
}

function receive(show) {
  if (!show) return;
  if (!paired) {
    paired = true;
    store.setItem('uranai.screenPaired', 'yes');
  }
  if (show.phase === 'result' && show.diagnosis === RANKING) {
    const changed = quizLength.id !== show.waveLevel;
    quizLength = findLength(show.waveLevel);
    // 「はじめる」を押す前なら、手元での変更をすぐ画面に反映する
    if (changed && show.id === shownId && document.body.dataset.screen === 'invite') drawInvite();
  }
  if (show.id !== shownId) {
    shownId = show.id;
    reply = null;
    const old = Date.now() - show.at > OLD_MS;
    if (show.phase === 'analyzing' && !old) drawAnalyzing(show);
    else if (show.phase === 'result' && !old && show.diagnosis === RANKING) drawRanking(show);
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
  loadPersonality();
  setInterval(report, BEAT_MS);
  if (code) connect();
  else renew();
} else {
  setWave(WAVES.title);
  draw('code', heading('準備中です'), el('p', {}, '2台をつなぐ設定がまだ済んでいません。'));
}
