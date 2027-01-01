// 手元の画面。質問の聞き方、回答の選択、カンペを出し、お客さん画面の表示を進める。
import { DATABASE_URL } from './config.js';
import { signIcon } from './icons.js';
import { NOW, createWriter, findRoom, readCode, readPin, watch } from './link.js';
import { questionCount, questionsFor } from './flow.js';
import { pickFresh } from './advice.js';
import { LENGTHS, countAnswers, findLength, loadPersonality, personality, pickAxis, pickQuestions, readProfile } from './personality.js';
import { HINTS, PROFILE, RANKING, THEMES, joinColor, makeOrder, readReply, splitAck } from './ranking.js';
import { askText, chooseAsks, findAdvice, findConcern, findResult, getFlowReading, getReading, lastWave, loadErrors, loadThemes, opening, themeData } from './themes.js';
import { viewFollowUp, viewOpening } from './talk.js';
import { $, button, el, heading } from './ui.js';
import { WAVES, setWave } from './wave.js';

const LATE_MS = 5000; // 送ってからこの時間がたっても表示の返事がなければ知らせる
const GONE_MS = 50000; // お客さん画面は20秒ごとに返事をする。それが途絶えたと判断する時間

const EMPTY = { version: 3, screen: 'title', number: null, first: null, order: null, rankId: null, reply: null, direct: false, themeId: null, concern: null, concernAsk: 0, step: 0, answers: {}, asks: {}, reading: null, quiz: null };
// スマホがアプリを一度閉じても続きから戻れるように、開いている間だけ進み具合を残す
const saved = JSON.parse(sessionStorage.getItem('uranai.seer') ?? '{}');
// 質問の形が変わる前に保存したものは、続きから使えないので捨てる
let state = saved.version === EMPTY.version ? { ...EMPTY, ...saved } : EMPTY;

/** 今回の流れで聞いた質問と、いま聞く質問 */
const currentQuestions = (theme) => questionsFor(theme, state.concern, state.answers);
let code = localStorage.getItem('uranai.seerCode');
let previousCode = localStorage.getItem('uranai.previousCode'); // お客さんのスマホにつなぐ前の画面（ふだんのタブレットなど）
let firstMode = localStorage.getItem('uranai.firstMode') === 'self' ? 'self' : 'random'; // 1位の決め方
// 性格判断の場面。テーマを決めずに進む
const QUIZ_SCREENS = ['quiz', 'quizReading', 'profile', 'tip'];
const QUIZ_COLOR = '#38bdf8';
let quizLength = findLength(localStorage.getItem('uranai.quizLength')); // 性格判断の長さ
const VOLUMES = ['切', '小', '中', '大'];
let volume = Number(localStorage.getItem('uranai.volume') ?? 2); // お客さん画面の音の大きさ
let volumeOpen = false;

// ---------------------------------------------------------------- お客さん画面との通信

let writer = null;
let stopWatching = () => {};
let sent = { id: null, at: 0 };
let seen = { ack: null, at: 0 }; // at は、返事を受け取ったこの端末の時刻

/** お客さん画面に出すものだけを送る。カンペと回答はここに加えない（回答は波の大きさだけに変える） */
function send({ again = false } = {}) {
  const phase = { ranking: 'result', analyzing: 'analyzing', quizReading: 'analyzing', result: 'result', advice: 'result', profile: 'result', tip: 'result' }[state.screen] ?? 'idle';
  // 順位は、送り直しても同じ番号にする。お客さんが選んでいる途中で画面が最初に戻らない。
  // うしろに返事が付くので、番号は短くしておく。音の大きさだけを変えたとき（again）も、同じ番号で送る
  const show = { id: state.screen === 'ranking' ? state.rankId : again ? sent.id : crypto.randomUUID(), at: NOW, phase };
  const theme = themeData[state.themeId];
  // 待機中だけは色を付けない。お客さん画面は、色がなければBGMを止める
  show.color = joinColor(theme?.meta.waveColor ?? (QUIZ_SCREENS.includes(state.screen) ? QUIZ_COLOR : undefined), volume);
  // 気がかりを見立てたときも、波だけで反応する。見立てた内容は送らない
  const wave = state.screen === 'quiz' ? { a: 'low', b: 'high' }[state.quiz.answers.at(-1)] : phase === 'idle'
    ? (theme && lastWave(currentQuestions(theme), state)) ?? (findConcern(theme, state.concern) ? 'mid' : null) : null;
  if (wave) show.waveLevel = wave;
  const advice = state.screen === 'advice' ? findAdvice(theme, state.answers, state.reading) : null;
  if (state.screen === 'ranking') {
    Object.assign(show, { diagnosis: RANKING, action: state.order.join(',') });
  } else if (state.screen === 'profile') {
    Object.assign(show, { diagnosis: PROFILE, action: readQuiz().map((axis) => axis.text).join('\n') });
  } else if (state.screen === 'tip') {
    const { advice: hint, caution } = currentHint();
    Object.assign(show, { diagnosis: HINTS[state.quiz.shown.length - 1], action: `${hint}\n${caution}` });
  } else if (advice) {
    // 診断と同じ形で送る。お客さん画面は、しるしの名前で見分けて絵を添える
    Object.assign(show, { diagnosis: advice.name, action: advice.text });
  } else if (phase === 'result') {
    const { diagnosis, action, waveLevel } = findResult(theme, state.reading).screen;
    Object.assign(show, { diagnosis, action, waveLevel });
  }
  sent = { id: show.id, at: Date.now() };
  writer.write(show);
  drawStatus();
}

function connect() {
  stopWatching();
  writer?.stop();
  seen = { ack: null, at: 0 };
  writer = createWriter(code, 'show');
  let first = true;
  stopWatching = watch(code, 'seen', (value) => {
    // 最初に届くのは前回の残りかもしれないので、今回送った内容への返事だけを数える
    const { id, reply } = splitAck(value?.ack);
    if (value && (!first || id === sent.id)) seen = { ack: id, at: Date.now() };
    first = false;
    if (reply && reply !== state.reply && state.screen === 'ranking' && id === state.rankId) go({ reply });
    drawStatus();
  });
  send();
}

function drawStatus() {
  if (!code) return;
  const now = Date.now();
  const alive = seen.at > 0 && now - seen.at < GONE_MS;
  let text = 'お客さん画面に送っています';
  let level = 'wait';
  if (alive && seen.ack === sent.id) {
    text = { title: 'お客さん画面：待機中', ranking: 'お客さん画面：順位を表示中', question: 'お客さん画面：波を表示中', analyzing: 'お客さん画面：解析中', result: 'お客さん画面：答えを表示中', advice: 'お客さん画面：アドバイス中', quiz: 'お客さん画面：波を表示中', quizReading: 'お客さん画面：解析中', profile: 'お客さん画面：結果を表示中', tip: 'お客さん画面：ヒントを表示中' }[state.screen];
    level = 'good';
  } else if (now - sent.at > LATE_MS) {
    text = seen.at ? 'お客さん画面に届いていません' : 'お客さん画面が見つかりません';
    level = 'bad';
  }
  const node = $('status');
  if (node && node.textContent !== text) node.textContent = text;
  if (node) node.className = level;
}

// ---------------------------------------------------------------- 進行

let busy = false; // 連続タップで次の質問まで答えてしまうのを防ぐ

function go(patch) {
  state = { ...state, ...patch };
  sessionStorage.setItem('uranai.seer', JSON.stringify(state));
  render();
}

/** お客さん画面に、テーマの順位を出す */
function startRanking() {
  go({ ...EMPTY, screen: 'ranking', rankId: crypto.randomUUID().slice(0, 8), order: makeOrder(firstMode === 'self' ? state.first : null) });
  send();
}

function startTheme(id) {
  if (busy) return;
  busy = true;
  setTimeout(() => { busy = false; }, 350);
  go({ ...EMPTY, screen: 'question', themeId: id, asks: chooseAsks(themeData[id]),
    concernAsk: pickFresh(`ask/${id}/concern`, themeData[id].concern?.ask.length ?? 1) });
  send();
}

function answer(slot, value) {
  if (busy) return;
  busy = true;
  setTimeout(() => { busy = false; }, 350);
  go({ answers: { ...state.answers, [slot]: value }, step: state.step + 1 });
  send();
}

/** 気がかりを選ぶ。まだ見えないときは 'none' にして先へ進む */
function sense(id) {
  if (busy) return;
  busy = true;
  setTimeout(() => { busy = false; }, 350);
  go({ concern: id });
  send();
}

function back() {
  if (state.step === 0) {
    if (state.concern) go({ concern: null });
    else go({ ...EMPTY, direct: true });
    return send();
  }
  const { [currentQuestions(themeData[state.themeId])[state.step - 1].slot]: _removed, ...answers } = state.answers;
  go({ step: state.step - 1, answers });
  return send();
}

// ---- 性格判断。特に悩みのない方に、声で聞いて手元で答えを選ぶ

const readQuiz = () => readProfile(countAnswers(state.quiz.questions, state.quiz.answers));
const currentHint = () => readQuiz()[state.quiz.shown.at(-1)];

/** 性格判断を次の状態に進めて、お客さん画面に伝える */
function goQuiz(screen, patch = {}) {
  if (busy) return;
  busy = true;
  setTimeout(() => { busy = false; }, 350);
  go({ screen, quiz: { ...state.quiz, ...patch } });
  send();
}

function startQuiz() {
  if (busy) return;
  state = EMPTY;
  goQuiz('quiz', { questions: pickQuestions(quizLength.perAxis), answers: [], shown: [] });
}

function showHint() {
  const { questions, answers, shown } = state.quiz;
  goQuiz('tip', { shown: [...shown, pickAxis(countAnswers(questions, answers), shown[0])] });
}

async function analyze() {
  if (busy) return;
  busy = true;
  const theme = themeData[state.themeId];
  const reading = await (theme.flow ? getFlowReading : getReading)(theme, state.answers, state.concern);
  busy = false;
  go({ screen: 'analyzing', reading });
  send();
}

function reveal() {
  go({ screen: 'result' });
  send();
}

function advise() {
  go({ screen: 'advice' });
  send();
}

function reset() {
  go(EMPTY);
  send();
}

/** 番号でつなぐ。うまくいかなければ、画面に出す説明を返す */
async function pair(text) {
  const pin = readPin(text);
  let next = pin ? null : readCode(text);
  if (!pin && !next) return '番号は4桁の数字です。もう一度確かめてください。';
  if (pin) {
    try {
      next = await findRoom(pin);
    } catch {
      return '通信できませんでした。電波を確かめて、もう一度押してください。';
    }
    if (!next) return 'この番号の画面が見つかりません。お客さん画面に出ている番号を確かめてください。';
  }
  useCode(next, pin);
  return null;
}

function useCode(next, number = null) {
  code = next;
  localStorage.setItem('uranai.seerCode', code);
  go({ ...EMPTY, number });
  connect();
}

/** つなぎ替える前の画面に戻る */
function restore() {
  const next = previousCode;
  rememberPrevious(null);
  useCode(next);
}

function rememberPrevious(value) {
  previousCode = value;
  if (value) localStorage.setItem('uranai.previousCode', value);
  else localStorage.removeItem('uranai.previousCode');
}

function unpair() {
  stopWatching();
  writer?.stop();
  // お客さんのスマホを続けて使っても、最初に使っていた画面を覚えておく
  if (!previousCode) rememberPrevious(code);
  code = null;
  localStorage.removeItem('uranai.seerCode');
  go(EMPTY);
}

// ---------------------------------------------------------------- 描画

let lastView = '';

const needsTheme = () => !['title', 'ranking', ...QUIZ_SCREENS].includes(state.screen);

function render() {
  const theme = themeData[state.themeId];
  // 進行中のテーマをまだ読み込めていない間は、テーマ選択を出して待つ
  const screen = !code ? 'pair' : needsTheme() && !theme ? 'title' : state.screen;
  const views = { pair: viewPair, title: viewTitle, ranking: viewRanking, question: viewQuestion, analyzing: viewReading, result: viewReading, advice: viewAdvice,
    quiz: viewQuiz, quizReading: viewProfile, profile: viewProfile, tip: viewHint };
  $('app').replaceChildren(...views[screen](theme).filter(Boolean));
  $('bar').replaceChildren(...(code ? [
    el('span', { id: 'status', role: 'status' }),
    el('div', { className: 'tools' }, viewVolumeButton(),
      screen === 'title' ? '' : button('リセット', reset, 'small')),
    volumeOpen ? viewVolumes() : '',
  ] : []));
  const { themeId: chosen, mood } = screen === 'ranking' ? readReply(state.reply, state.order) : {};
  $('controls').replaceChildren(...(
    screen === 'title' ? [button('診断を開始する', startRanking, 'primary',
      THEMES.some((t) => !themeData[t.id]) || (firstMode === 'self' && !state.first))]
      : chosen ? [button(`${labelOf(chosen)}の話に進む`, () => startTheme(chosen), 'primary', !themeData[chosen])]
      : mood === 'none' && personality.axes.length ? [button('性格判断を始める', startQuiz, 'primary')]
      : screen === 'quizReading' ? [button('お客さん画面に結果を出す', () => goQuiz('profile'), 'primary')]
      : screen === 'profile' ? [button('ヒントを出す', showHint, 'primary')]
      : screen === 'analyzing' ? [button('お客さん画面に答えを出す', reveal, 'primary')]
      : screen === 'result' && findAdvice(theme, state.answers, state.reading)
        ? [button('最後のアドバイスを出す', advise, 'primary')]
      : ['result', 'advice', 'tip'].includes(screen) ? [button('次のお客さんへ', reset, 'primary')] : []));
  drawStatus();

  const view = `${screen}/${state.themeId}/${state.concern}/${state.step}/${state.quiz?.answers.length}/${state.quiz?.shown.length}`;
  if (lastView && view !== lastView) {
    scrollTo(0, 0);
    $('app').querySelector('h1')?.focus({ preventScroll: true });
  }
  lastView = view;
  setWave(['analyzing', 'quizReading'].includes(screen) ? WAVES.analyzing : WAVES.title, theme?.meta?.waveColor);
}

function viewVolumeButton() {
  const node = button(`音 ${VOLUMES[volume]}`, () => {
    volumeOpen = !volumeOpen;
    render();
  }, 'small');
  node.setAttribute('aria-expanded', volumeOpen);
  return node;
}

/** お客さん画面の音の大きさ。選ぶとすぐに変わる */
const viewVolumes = () => el('div', { className: 'volumes' }, VOLUMES.map((label, i) =>
  pressable(label, volume === i, () => {
    volume = i;
    volumeOpen = false;
    localStorage.setItem('uranai.volume', i);
    render();
    send({ again: true });
  })));

function viewPair() {
  const input = el('input', {
    id: 'code', type: 'text', inputMode: 'numeric', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: '4桁の番号',
  });
  const error = el('p', { className: 'error', role: 'alert' });
  const submit = el('button', { type: 'submit', className: 'primary' }, 'つなぐ');
  const form = el('form', {
    className: 'pair',
    async onsubmit(event) {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.textContent = '';
      error.textContent = await pair(input.value) ?? '';
      submit.disabled = false;
    },
  },
  el('label', { htmlFor: 'code' }, 'お客さん画面に出ている番号'),
  input, error, submit);
  return [
    heading('お客さん画面とつなぐ'), form,
    el('details', { className: 'direct' },
      el('summary', {}, 'お客さんのスマホを使うとき'),
      el('ol', { className: 'steps' },
        el('li', {}, 'お客さんのスマホのカメラで、このQRコードを読み取ってもらいます。'),
        el('li', {}, '画面に出た4桁の番号を教えてもらい、上に入れます。')),
      el('img', { className: 'qr', src: './icons/screen-qr.svg', alt: 'お客さん画面を開くQRコード' })),
    previousCode ? button('前の画面に戻る', restore) : null,
    button('英字の番号が出ているとき', () => {
      input.inputMode = 'text';
      input.focus();
    }, 'quiet'),
    oneDevice(),
  ];
}

const oneDevice = () => button('1台だけで使う', () => {
  localStorage.removeItem('uranai.role');
  location.href = './index.html';
}, 'quiet');

const labelOf = (id) => THEMES.find((t) => t.id === id).label;

function viewTitle() {
  const failed = THEMES.filter((t) => loadErrors[t.id]);
  return [
    viewNumber(),
    viewOpening(opening.ranking?.invite),
    heading('いちばん上に出すテーマ'),
    el('div', { className: 'modes' }, [['random', 'ランダム'], ['self', '自分で選ぶ']].map(([mode, label]) =>
      pressable(label, firstMode === mode, () => {
        firstMode = mode;
        localStorage.setItem('uranai.firstMode', mode);
        render();
      }))),
    ...(firstMode === 'self' ? [
      el('p', { className: 'label' }, '話した印象から、気になっていそうなテーマを選びます。2位から下はランダムです。'),
      el('div', { className: 'modes' }, THEMES.map((t) => pressable(t.label, state.first === t.id, () => go({ first: t.id })))),
    ] : [el('p', { className: 'label' }, '4つのテーマの順位を、すべてランダムで決めます。')]),
    el('p', { className: 'label' }, '「今は特に悩んでいない」と言われたときの性格判断'),
    viewLengths(),
    failed.length ? el('div', { className: 'notice', role: 'alert' },
      el('p', {}, '一部のテーマを読み込めませんでした。通信状況を確かめてください。'),
      button('もう一度読み込む', load, 'small')) : null,
    el('details', { className: 'direct', open: state.direct },
      el('summary', {}, '順位を出さずに、テーマを選ぶ'),
      viewThemes()),
    previousCode ? button('前の画面（タブレットなど）に戻す', restore) : null,
    button('別のお客さん画面につなぐ', unpair, 'quiet'),
    oneDevice(),
  ];
}

/** つないだ直後に出す、番号の意味のカンペ。1桁の数になるまで、数字を足していく */
function viewNumber() {
  if (!state.number || !opening.numbers) return null;
  const sums = [];
  let value = state.number;
  while (value.length > 1) {
    const total = String([...value].reduce((sum, digit) => sum + Number(digit), 0));
    sums.push(`${[...value].join('＋')}＝${total}`);
    value = total;
  }
  const { word, say } = opening.numbers.list[value];
  return el('section', { className: 'script' },
    el('h2', {}, `お客さんの番号 ${state.number}`),
    el('p', { className: 'say' }, opening.numbers.say),
    el('p', { className: 'say' }, `この数字を足していくと、${value}になります。${value}は、${word}の数です。${say}`),
    el('p', { className: 'hint' }, `足し方：${sums.join('、')}`),
    el('p', { className: 'hint' }, opening.numbers.note));
}

/** 性格判断の長さを選ぶ */
const viewLengths = () => el('div', { className: 'modes' }, LENGTHS.map((length) =>
  pressable(`${length.label}（${length.total}問）`, quizLength === length, () => {
    quizLength = length;
    localStorage.setItem('uranai.quizLength', length.id);
    render();
  })));

function pressable(text, pressed, onclick) {
  const node = button(text, onclick, pressed ? 'chosen' : '');
  node.setAttribute('aria-pressed', pressed);
  return node;
}

const viewThemes = () => el('div', { className: 'themes' }, THEMES.map((t) => {
  const ready = Boolean(themeData[t.id]);
  const node = button('', () => startTheme(t.id), 'theme', !ready);
  node.style.setProperty('--wave', themeData[t.id]?.meta?.waveColor ?? t.color);
  node.append(el('strong', {}, t.label), el('span', {}, ready ? t.hint : loadErrors[t.id] ? '読み込めませんでした' : '準備しています'));
  return node;
}));

/** 順位を出したあと。お客さんが画面で選んだ返事に合わせて、声のかけ方を出す */
function viewRanking() {
  const { mood, themeId } = readReply(state.reply, state.order);
  const name = themeId && labelOf(themeId);
  const title = {
    hit: `1位の「${name}」で合っていました`,
    wait: 'お客さんの返事を待っています',
    asking: '違ったので、選んでもらっています',
    miss: `気になっているのは「${name}」でした`,
    none: '今は特に悩んでいないそうです',
  }[mood] ?? '画面に触れてもらうのを待っています';
  return [
    el('p', { className: 'label' }, state.order.map((id, i) => el('span', {}, `${i + 1}位 ${labelOf(id)}`))),
    heading(title),
    viewTalk(mood ?? 'touch'),
    mood === 'none' && personality.axes.length ? viewLengths() : null,
    mood === 'none' && !personality.axes.length ? el('div', { className: 'notice', role: 'alert' },
      el('p', {}, '性格判断を読み込めませんでした。もう一度読み込むか、下でテーマを選んで進めます。'),
      button('もう一度読み込む', load, 'small')) : null,
    el('details', { className: 'direct' },
      el('summary', {}, 'お客さんが言葉で答えたとき'),
      viewThemes(),
      mood !== 'none' && personality.axes.length ? button('今は特に悩んでいない（性格判断へ）', startQuiz) : null),
  ];
}

/** 場面ごとの声のかけ方 */
function viewTalk(name, title = '声のかけ方') {
  const talk = opening.ranking?.[name];
  return talk ? el('section', { className: 'script' },
    el('h2', {}, title), el('p', { className: 'say' }, talk.say),
    talk.note ? el('p', { className: 'hint' }, talk.note) : null) : null;
}

/** 性格判断の質問。お客さん画面には質問も答えも出さず、波だけが動く */
function viewQuiz() {
  const { questions, answers } = state.quiz;
  const step = answers.length;
  const replies = opening.ranking?.quiz.replies ?? [];
  const back_ = button('ひとつ戻る', () => goQuiz('quiz', { answers: answers.slice(0, -1) }), 'quiet');
  if (step >= questions.length) {
    return [heading('答えがそろいました'),
      el('ul', { className: 'answers' }, questions.map((q, i) => el('li', {}, `${q.ask} ${q[answers[i]]}`))),
      button('解析開始', () => goQuiz('quizReading'), 'primary'), back_];
  }
  const q = questions[step];
  return [
    el('p', { className: 'label' }, `性格判断　${questions.length}問中 ${step + 1}問目`),
    step ? null : viewTalk('quiz'),
    step && replies.length ? el('section', { className: 'script' },
      el('h2', {}, '受け止めるひと言'), el('p', { className: 'say' }, replies[(step - 1) % replies.length])) : null,
    el('section', { className: 'script' },
      el('h2', {}, '聞き方'), heading(q.ask),
      el('p', {}, `「${q.a}」と「${q.b}」なら、どちらが近いですか？`)),
    el('div', { className: 'options' }, ['a', 'b'].map((side) => button(q[side], () => goQuiz('quiz', { answers: [...answers, side] })))),
    step ? back_ : button('やめて最初に戻る', reset, 'quiet'),
  ];
}

function viewProfile() {
  const shown = state.screen === 'profile';
  return [
    el('p', { className: 'label' }, shown ? 'お客さん画面に出した結果' : 'これから出す結果'),
    heading(PROFILE),
    shown ? viewTalk('profile') : null,
    el('section', { className: 'script' },
      el('h2', {}, '性格の文'), readQuiz().map((axis) => el('p', { className: 'say' }, axis.text))),
    viewTendencies(),
  ];
}

const viewTendencies = () => el('section', { className: 'script' },
  el('h2', {}, '見えてきた傾向'),
  el('ul', {}, readQuiz().map((axis) => el('li', {}, `${axis.label}：${axis.type}${axis.clear ? '（はっきり）' : '（やや）'}`))));

/** ヒントを出したあと。違うと言われたら一度だけ別のヒントを出し、ほかのテーマに進むか終わりにする */
function viewHint() {
  const { advice, caution } = currentHint();
  const again = state.quiz.shown.length > 1;
  return [
    el('p', { className: 'label' }, 'お客さん画面に出したヒント'),
    heading(HINTS[state.quiz.shown.length - 1]),
    el('section', { className: 'script' },
      el('h2', {}, '読み上げる文'), el('p', { className: 'say' }, advice), el('p', { className: 'say' }, caution)),
    viewTalk(again ? 'again' : 'tip'),
    again ? null : button('別のヒントを出す', showHint),
    viewTalk('wish', '話が落ち着いたら'),
    viewThemes(),
    viewTalk('end', '締めのあいさつ'),
    viewTendencies(),
  ];
}

function viewQuestion(theme) {
  if (theme.concern && !state.concern) return viewConcern(theme);
  const questions = currentQuestions(theme);
  const total = questionCount(theme);
  const concern = findConcern(theme, state.concern);
  const back_ = button('ひとつ戻る', back, 'quiet');
  // 直前の答えを受け止めてから次へ進むと、会話がつながる
  const previous = questions[state.step - 1];
  const reply = previous?.options.find((o) => o.value === state.answers[previous.slot])?.reply;
  const viewReply = reply ? el('section', { className: 'script' },
    el('h2', {}, '受け止めるひと言'), el('p', { className: 'say' }, reply)) : null;
  if (state.step >= total) {
    return [viewReply, heading('答えがそろいました'), viewAnswers(theme), button('解析開始', analyze, 'primary'), back_];
  }
  const q = questions[state.step];
  return [
    el('p', { className: 'label' }, `${total}問中 ${state.step + 1}問目`),
    viewReply,
    state.step === 0 && concern ? el('section', { className: 'script' },
      el('h2', {}, '寄り添うひと言'), el('p', { className: 'say' }, concern.say),
      el('p', { className: 'hint' }, '違うと言われたら、「教えてくださってありがとうございます」と受けて、そのまま質問に進みます。')) : null,
    el('section', { className: 'script' },
      el('h2', {}, '聞き方'),
      heading(askText(q, state.asks[q.slot])),
      q.script?.hint ? el('p', {}, q.script.hint) : null),
    el('div', { className: 'options' }, q.options.map((o) => {
      const node = button(o.label, () => answer(q.slot, o.value));
      if (o.cue) node.append(el('small', {}, o.cue));
      return node;
    })),
    back_,
  ];
}

/** テーマを選んだあと、きっかけの質問への反応から、気がかりを見立てる */
function viewConcern(theme) {
  const { ask, hint, list } = theme.concern;
  return [
    theme.talk?.lead ? el('section', { className: 'script' },
      el('h2', {}, '質問の前に'), el('p', { className: 'say' }, theme.talk.lead)) : null,
    el('section', { className: 'script' },
      el('h2', {}, 'きっかけの質問'),
      heading(ask[state.concernAsk] ?? ask[0]),
      el('p', {}, hint),
      el('p', { className: 'hint' }, 'つらい出来事や身の危険の話が出たら、占いを止めて、専門の相談窓口をすすめます。')),
    el('p', { className: 'label' }, 'いちばん気になっていそうなこと'),
    el('div', { className: 'options' }, list.map((c) => {
      const node = button(c.label, () => sense(c.id));
      node.append(el('small', {}, c.cue));
      return node;
    })),
    button('まだ見えないので、質問に進む', () => sense('none')),
    button('テーマを選び直す', back, 'quiet'),
  ];
}

function viewAnswers(theme, mismatched = []) {
  return el('ul', { className: 'answers' }, currentQuestions(theme).map((q) => el('li', {},
    q.options.find((o) => o.value === state.answers[q.slot])?.label ?? '未回答',
    mismatched.includes(q.slot) ? el('em', {}, 'この回答は診断文とずれています') : null)));
}

function viewAdvice(theme) {
  const advice = findAdvice(theme, state.answers, state.reading);
  if (!advice) return viewReading(theme);
  return [
    el('p', { className: 'label' }, '最後のアドバイス'),
    signIcon(advice.name),
    heading(`${advice.name}のしるし`),
    el('section', { className: 'script' },
      el('h2', {}, '読み上げる文'),
      advice.text.split('\n').map((line) => el('p', { className: 'say' }, line)),
      el('h2', {}, '添えるひと言'), el('p', {}, advice.tell),
      el('h2', {}, '締めのあいさつ'),
      el('p', { className: 'say' }, 'これは今日のあなたへのヒントです。ぴんと来たところだけ、持ち帰ってくださいね。')),
  ];
}

function viewReading(theme) {
  const { screen, script } = findResult(theme, state.reading);
  const concern = findConcern(theme, state.concern);
  const types = state.reading.types?.map((id) => theme.flow.types[id].label);
  return [
    el('p', { className: 'label' }, state.screen === 'result' ? 'お客さん画面に出した答え' : 'これから出す答え'),
    heading(screen.diagnosis),
    el('p', { className: 'action' }, screen.action),
    el('section', { className: 'script' },
      el('h2', {}, '要約'), el('p', {}, script?.summary ?? '（カンペがありません）'),
      ...(types ? [el('h2', {}, '見えてきた傾向'), el('p', {}, `いちばん強いのは「${types[0]}」、次に「${types[1]}」`)] : []),
      el('h2', {}, '確かめる質問'), el('p', {}, script?.check ?? '（カンペがありません）'),
      ...(concern ? [el('h2', {}, `気がかりとのつなげ方（${concern.label}）`), el('p', {}, concern.link)] : []),
      el('h2', {}, 'お客さんの回答'), viewAnswers(theme, state.reading.mismatched)),
    viewFollowUp(theme),
  ];
}

// ---------------------------------------------------------------- 開始

async function load() {
  await Promise.all([loadThemes(), loadPersonality()]);
  render();
}

if (DATABASE_URL) {
  localStorage.setItem('uranai.role', 'seer');
  render();
  setInterval(drawStatus, 1000);
  // 途中の内容を送り直すにはテーマの中身が要るので、読み込みを待ってからつなぐ
  load().then(() => {
    if (needsTheme() && !themeData[state.themeId]) go(EMPTY);
    if (code) connect();
  });
} else {
  setWave(WAVES.title);
  $('app').replaceChildren(heading('準備中です'), el('p', {}, '2台をつなぐ設定がまだ済んでいません。'),
    el('a', { href: './index.html' }, '1台用のアプリを開く'));
}
