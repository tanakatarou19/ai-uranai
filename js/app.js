import { DATABASE_URL } from './config.js';
import { signIcon } from './icons.js';
import { findAdvice, findResult, getReading, lastWave, loadErrors, loadThemes, themeData } from './themes.js';
import { THEMES } from './ranking.js';
import { viewFollowUp, viewOpening } from './talk.js';
import { $, button, el, heading, onCornerTaps, wait } from './ui.js';
import { WAVES, react, setWave } from './wave.js';

// 2台用の役割を決めた端末では、アプリを開くとその画面へ直接進む
const role = localStorage.getItem('uranai.role');
if (DATABASE_URL && ['seer', 'screen'].includes(role)) location.replace(`./${role}.html`);

const ANALYZE_MS = 2600;
const ANALYZE_STEPS = ['回答を読み取っています', '思考の癖を照らし合わせています', '調整ルールを組み立てています'];
const WAVE_LEVELS = { low: '小さめ', mid: '中くらい', high: '大きめ' };

// ---------------------------------------------------------------- 状態

/**
 * 1台で使うときの sessionState の置き場所。
 * 2台で使う画面は seer.js（手元）と screen.js（お客さん用）にあり、この状態は共有しない。
 */
function createSessionStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((fn) => fn(state));
    },
    subscribe(fn) {
      listeners.add(fn);
    },
  };
}

const INITIAL = {
  screen: 'title', // title / question / analyzing / result
  themeId: null,
  step: 0, // 何問目か。全問に答えると questions.length になる
  answers: {}, // { [slot]: value }
  analyzingSince: null,
  reading: null, // { resultId, type, mismatched }
};
const session = createSessionStore(INITIAL);

// ---------------------------------------------------------------- 進行

let runId = 0; // リセット後に、前の回の待ち処理が画面を動かすのを防ぐ
let locked = false; // 連続タップで次の質問まで答えてしまうのを防ぐ
let skipWait = () => {};

function selectTheme(themeId) {
  session.set({ ...INITIAL, screen: 'question', themeId });
}

async function answer(slot, value, button) {
  if (locked) return;
  locked = true;
  const run = runId;
  button.classList.add('chosen');
  await wait(200);
  if (run === runId) {
    const { answers, step } = session.get();
    session.set({ answers: { ...answers, [slot]: value }, step: step + 1 });
    await wait(300);
  }
  locked = false;
}

function back() {
  if (locked) return;
  const { step, answers, themeId } = session.get();
  if (step === 0) return reset();
  const { [themeData[themeId].questions[step - 1].slot]: _removed, ...rest } = answers;
  session.set({ step: step - 1, answers: rest });
}

async function startAnalysis() {
  const { themeId, answers, screen } = session.get();
  if (screen !== 'question') return;
  const run = ++runId;
  session.set({ screen: 'analyzing', analyzingSince: Date.now() });
  const minimum = new Promise((resolve) => {
    skipWait = resolve;
    setTimeout(resolve, ANALYZE_MS);
  });
  const [reading] = await Promise.all([getReading(themeData[themeId], answers), minimum]);
  if (run === runId) session.set({ screen: 'result', reading });
}

function reset() {
  runId += 1;
  session.set(INITIAL);
}

// ---------------------------------------------------------------- 表示モード

let mode = new URLSearchParams(location.search).get('mode') === 'seer' ? 'seer' : 'guest';

function setMode(next) {
  mode = next;
  if (next === 'guest') {
    // ?mode=seer のまま渡すと、再読み込みでカンペが出てしまうため、URLからも消す
    const url = new URL(location.href);
    if (url.searchParams.has('mode')) {
      url.searchParams.delete('mode');
      try { history.replaceState(null, '', url); } catch { /* 埋め込み表示では変更できないことがある */ }
    }
  }
  render();
}

onCornerTaps(() => setMode('seer'));

// ---------------------------------------------------------------- 描画

let ticker = null;
let lastView = '';

function render() {
  const state = session.get();
  const theme = themeData[state.themeId];
  clearInterval(ticker);

  const views = { title: viewTitle, question: viewQuestion, analyzing: viewAnalyzing, result: viewResult, advice: viewAdvice };
  $('app').replaceChildren(...views[state.screen](state, theme));

  // カンペと手動操作は、占い師モードのときだけ作る。顧客モードでは要素そのものがない。
  const seer = mode === 'seer';
  const advice = state.screen === 'advice' ? findAdvice(theme, state.answers, state.reading) : null;
  if (seer && advice) {
    $('app').append(el('section', { className: 'script' },
      el('h2', {}, '添えるひと言'), el('p', {}, advice.tell)));
  }
  if (seer && state.screen === 'result') $('app').append(...[viewScript(state, theme), viewFollowUp(theme)].filter(Boolean));
  $('bar').replaceChildren(...(seer
    ? [el('b', {}, '占い師モード'), button('お客さん画面に戻す', () => setMode('guest'), 'small')]
    : []));
  $('controls').replaceChildren(...(seer ? viewControls(state, theme) : []));
  $('corner').hidden = seer;
  document.body.dataset.screen = state.screen;

  const level = state.screen === 'question' ? lastWave(theme.questions, state) : null;
  if (level) react(level, theme.meta.waveColor);
  else setWave(waveFor(state, theme), theme?.meta?.waveColor);

  const view = `${state.screen}/${state.themeId}/${state.step}`;
  if (lastView && view !== lastView) {
    scrollTo(0, 0);
    $('app').querySelector('h1')?.focus({ preventScroll: true });
  }
  lastView = view;
}

function viewTitle() {
  const failed = THEMES.filter((t) => loadErrors[t.id]);
  return [
    mode === 'seer' ? viewOpening() : null,
    heading('いま、何を視ますか？'),
    el('div', { className: 'themes' }, THEMES.map((t) => {
      const ready = Boolean(themeData[t.id]);
      const hint = ready ? t.hint : loadErrors[t.id] ? '読み込めませんでした' : '準備しています';
      const node = button('', () => selectTheme(t.id), 'theme', !ready);
      node.style.setProperty('--wave', themeData[t.id]?.meta?.waveColor ?? t.color);
      node.append(el('strong', {}, t.label), el('span', {}, hint));
      return node;
    })),
    failed.length ? el('div', { className: 'notice', role: 'alert' },
      el('p', {}, location.protocol === 'file:'
        ? 'ファイルを直接開くとデータを読み込めません。Webサーバー経由で開いてください。'
        : '一部のテーマを読み込めませんでした。通信状況を確かめてください。'),
      mode === 'seer' ? failed.map((t) => el('p', {}, `data/${t.id}.json：${loadErrors[t.id]}`)) : null,
      button('もう一度読み込む', load, 'small')) : null,
    // お客さんに見せる画面には、2台用の入口を出さない
    mode === 'seer' && DATABASE_URL ? el('div', { className: 'notice plain' },
      el('p', {}, '2台に分けて使う'),
      el('a', { href: './seer.html' }, 'この端末を手元用にする'),
      el('a', { href: './screen.html' }, 'この端末をお客さん用にする')) : null,
  ].filter(Boolean);
}

function viewQuestion(state, theme) {
  const { questions, meta } = theme;
  const total = questions.length;
  const label = el('p', { className: 'label' }, meta.title);
  if (state.step >= total) {
    return [
      label,
      heading('答えがそろいました'),
      answerList(state, theme),
      button('解析開始', startAnalysis, 'primary'),
      button('ひとつ戻る', back, 'quiet'),
    ];
  }
  const q = questions[state.step];
  return [
    label,
    heading(q.prompt),
    el('div', { className: 'options' }, q.options.map((o) =>
      button(o.label, (e) => answer(q.slot, o.value, e.currentTarget)))),
    el('div', { className: 'progress' },
      button(state.step === 0 ? 'テーマを選び直す' : 'ひとつ戻る', back, 'quiet'),
      el('span', {}, `${total}問中 ${state.step + 1}問目`)),
  ];
}

function answerList(state, theme, mismatched = []) {
  return el('ul', { className: 'answers' }, theme.questions
    .filter((q) => state.answers[q.slot] != null)
    .map((q) => el('li', {},
      q.options.find((o) => o.value === state.answers[q.slot]).label,
      mismatched.includes(q.slot) ? el('em', {}, 'この回答は診断文とずれています') : null)));
}

function viewAnalyzing(state, theme) {
  const status = heading(ANALYZE_STEPS[0]);
  const fill = el('i');
  const tick = () => {
    const ratio = Math.min(1, (Date.now() - state.analyzingSince) / ANALYZE_MS);
    const text = ANALYZE_STEPS[Math.min(ANALYZE_STEPS.length - 1, Math.floor(ratio * ANALYZE_STEPS.length))];
    if (status.textContent !== text) status.textContent = text;
    fill.style.width = `${ratio * 100}%`;
  };
  tick();
  ticker = setInterval(tick, 100);
  return [el('p', { className: 'label' }, theme.meta.title), status, el('div', { className: 'meter' }, fill)];
}

function viewResult(state, theme) {
  const { screen } = findResult(theme, state.reading);
  return [
    el('p', { className: 'label' },
      el('span', {}, theme.meta.title),
      el('span', {}, `波のゆらぎ：${WAVE_LEVELS[screen.waveLevel] ?? WAVE_LEVELS.mid}`)),
    heading(screen.diagnosis),
    el('p', { className: 'action' }, screen.action),
    findAdvice(theme, state.answers, state.reading)
      ? button('最後のアドバイスを見る', () => session.set({ screen: 'advice' }), 'primary') : '',
    button('もう一度スキャンする', reset, 'quiet'),
  ];
}

function viewAdvice(state, theme) {
  const { name, text } = findAdvice(theme, state.answers, state.reading);
  return [
    signIcon(name),
    heading(name),
    ...text.split('\n').map((line) => el('p', { className: 'advice' }, line)),
    button('もう一度スキャンする', reset, 'quiet'),
  ];
}

// ---- 占い師モードだけで作る部品

function viewScript(state, theme) {
  const { script } = findResult(theme, state.reading);
  const { type, mismatched } = state.reading;
  return el('section', { className: 'script' },
    el('h2', {}, '要約'), el('p', {}, script?.summary ?? '（カンペがありません）'),
    el('h2', {}, '確かめる質問'), el('p', {}, script?.check ?? '（カンペがありません）'),
    el('h2', {}, 'お客さんの回答'), answerList(state, theme, mismatched),
    type === 'fallback' ? el('p', { className: 'note' }, '合う結果がないため、共通の診断を出しています。') : null);
}

function viewControls(state, theme) {
  const ready = state.screen === 'question' && state.step >= theme.questions.length;
  return [
    button('解析開始', startAnalysis, '', !ready),
    button('結果表示', () => skipWait(), '', state.screen !== 'analyzing'),
    button('リセット', reset, '', state.screen === 'title'),
  ];
}

function waveFor(state, theme) {
  if (state.screen === 'question') return WAVES.title;
  if (state.screen === 'result') {
    return WAVES.result[findResult(theme, state.reading).screen.waveLevel] ?? WAVES.result.mid;
  }
  return WAVES[state.screen];
}

async function load() {
  await loadThemes();
  if (session.get().screen === 'title') render();
}

session.subscribe(render);
render();
load();
