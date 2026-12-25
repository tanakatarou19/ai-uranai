import { matchResult } from './matcher.js';

const THEMES = [
  { id: 'relationships', label: '人間関係', hint: '人といるときの疲れ方と距離感', color: '#38bdf8' },
  { id: 'love', label: '恋愛', hint: '近づき方と、心が落ち着く条件', color: '#c084fc' },
  { id: 'work', label: '仕事', hint: '消耗の原因と、手放せること', color: '#22d3ee' },
  { id: 'money', label: '金運', hint: 'お金の使い方の癖と、合うルール', color: '#818cf8' },
];
const ANALYZE_MS = 2600;
const ANALYZE_STEPS = ['回答を読み取っています', '思考の癖を照らし合わせています', '調整ルールを組み立てています'];
const WAVE_LEVELS = { low: '小さめ', mid: '中くらい', high: '大きめ' };

const $ = (id) => document.getElementById(id);
const themeData = {}; // { [themeId]: JSONの中身 }
const loadErrors = {}; // { [themeId]: 失敗の理由 }

// ---------------------------------------------------------------- 状態

/**
 * sessionState の置き場所。画面は get / set / subscribe だけを使う。
 *
 * Phase 2（Firebase同期）: 同じ3つの関数を持つ、リアルタイムDB版に差し替える。
 *  - sessionState にはJSONにできる値だけを入れる（関数やDOMは入れない）。
 *  - 表示モード（guest / seer）は端末ごとの設定なので、sessionState に入れて同期しない。
 *  - カンペ本文も入れない。reading には結果のIDだけを入れ、本文は表示側で引く。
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

/**
 * 回答から診断を決める。
 *
 * Phase 3（GAS + LLM）: この関数の中で中継サーバーを呼ぶ。非同期のまま置き換えられる。
 *  - APIキーはここに書かず、必ず中継サーバー側に置く。
 *  - 失敗や時間切れのときは、下の matchResult の結果を返せば進行が止まらない。
 *  - 生成した文章を返すなら、screen と script を分け、script は顧客側に送らない。
 */
async function getReading(theme, answers) {
  const { result, type, mismatched } = matchResult(theme, answers);
  return { resultId: result.id, type, mismatched };
}

function findResult(theme, reading) {
  return theme.results.find((r) => r.id === reading.resultId) ?? theme.fallbackResult;
}

// ---------------------------------------------------------------- 進行

let runId = 0; // リセット後に、前の回の待ち処理が画面を動かすのを防ぐ
let locked = false; // 連続タップで次の質問まで答えてしまうのを防ぐ
let skipWait = () => {};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  if ($('switch').returnValue === 'yes') setMode('seer');
});

// ---------------------------------------------------------------- 描画

/** 要素を作る。文字は必ずテキストとして入れる（JSONの内容をHTMLとして解釈しない） */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null));
  return node;
}
const button = (text, onclick, className = '', disabled = false) =>
  el('button', { type: 'button', onclick, className, disabled }, text);

let ticker = null;
let lastView = '';

function render() {
  const state = session.get();
  const theme = themeData[state.themeId];
  clearInterval(ticker);

  const views = { title: viewTitle, question: viewQuestion, analyzing: viewAnalyzing, result: viewResult };
  $('app').replaceChildren(...views[state.screen](state, theme));

  // カンペと手動操作は、占い師モードのときだけ作る。顧客モードでは要素そのものがない。
  const seer = mode === 'seer';
  if (seer && state.screen === 'result') $('app').append(viewScript(state, theme));
  $('bar').replaceChildren(...(seer
    ? [el('b', {}, '占い師モード'), button('お客さん画面に戻す', () => setMode('guest'), 'small')]
    : []));
  $('controls').replaceChildren(...(seer ? viewControls(state, theme) : []));
  $('corner').hidden = seer;
  document.body.dataset.screen = state.screen;

  setWave(state, theme);

  const view = `${state.screen}/${state.themeId}/${state.step}`;
  if (lastView && view !== lastView) {
    scrollTo(0, 0);
    $('app').querySelector('h1')?.focus({ preventScroll: true });
  }
  lastView = view;
}

const heading = (text) => el('h1', { tabIndex: -1 }, text);

function viewTitle() {
  const failed = THEMES.filter((t) => loadErrors[t.id]);
  return [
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
      button('もう一度読み込む', loadThemes, 'small')) : null,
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

// ---------------------------------------------------------------- 波形

const canvas = $('wave');
const ctx = canvas.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const wave = { amp: 0.2, rough: 0, speed: 1, color: '#38bdf8', phase: 0 };
let target = { amp: 0.2, rough: 0, speed: 1 };

function setWave(state, theme) {
  const level = state.screen === 'result' ? findResult(theme, state.reading).screen.waveLevel : null;
  target = {
    title: { amp: 0.22, rough: 0, speed: 0.6 },
    // 答えるたびに波が育つ
    question: { amp: 0.25 + state.step * 0.13, rough: state.step * 0.16, speed: 0.9 },
    analyzing: { amp: 0.85, rough: 1, speed: 3.2 },
    result: { low: { amp: 0.2, rough: 0, speed: 0.5 }, high: { amp: 0.9, rough: 0.55, speed: 1.1 } }[level]
      ?? { amp: 0.52, rough: 0.25, speed: 0.8 },
  }[state.screen];
  wave.color = theme?.meta?.waveColor ?? '#38bdf8';
  if (still.matches) {
    Object.assign(wave, target);
    drawWave();
  }
}

function drawWave() {
  const { width: w, height: h } = canvas;
  const mid = h / 2;
  const line = (color, scale, shift, thickness) => {
    ctx.beginPath();
    for (let i = 0; i <= 160; i += 1) {
      const x = i / 160;
      const envelope = Math.sin(Math.PI * x) ** 1.5;
      const y = Math.sin(x * 11 + wave.phase + shift)
        + wave.rough * 0.6 * Math.sin(x * 29 - wave.phase * 1.7 + shift * 2)
        + wave.rough * 0.35 * Math.sin(x * 61 + wave.phase * 2.3);
      ctx.lineTo(x * w, mid + (y / (1 + wave.rough * 0.7)) * envelope * wave.amp * scale * mid * 0.9);
    }
    ctx.strokeStyle = color;
    // 太く薄い線を重ねて発光に見せる（ぼかし処理より軽い）
    for (const [size, alpha] of [[9, 0.08], [4, 0.2], [1.4, 1]]) {
      ctx.globalAlpha = alpha;
      ctx.lineWidth = size * thickness * (devicePixelRatio || 1);
      ctx.stroke();
    }
  };
  ctx.clearRect(0, 0, w, h);
  line('#8b5cf6', 0.6, 2.1, 0.7);
  line('#6366f1', 0.8, 1, 0.7);
  line(wave.color, 1, 0, 1.2);
}

let lastFrame = 0;
function animate(now) {
  if (!still.matches) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    const ease = 1 - Math.exp(-dt * 4);
    for (const key of ['amp', 'rough', 'speed']) wave[key] += (target[key] - wave[key]) * ease;
    wave.phase += dt * wave.speed * 2;
    drawWave();
  }
  lastFrame = now;
  requestAnimationFrame(animate);
}

new ResizeObserver(() => {
  const ratio = devicePixelRatio || 1;
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  drawWave();
}).observe(canvas);

// ---------------------------------------------------------------- 読み込み

function checkTheme(data) {
  if (!Array.isArray(data.questions) || data.questions.length === 0) return 'questions がありません';
  if (data.questions.some((q) => !q.slot || !q.prompt || !q.options?.length)) return 'questions に足りない項目があります';
  if (!Array.isArray(data.results)) return 'results がありません';
  if (!data.fallbackResult?.screen) return 'fallbackResult がありません';
  if (!data.meta?.title) return 'meta.title がありません';
  return null;
}

/** 4テーマを起動時にまとめて読む。読み終えれば、途中で電波が切れても進行できる */
async function loadThemes() {
  await Promise.all(THEMES.filter((t) => !themeData[t.id]).map(async ({ id }) => {
    try {
      const response = await fetch(`./data/${id}.json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const problem = checkTheme(data);
      if (problem) throw new Error(problem);
      themeData[id] = data;
      delete loadErrors[id];
    } catch (error) {
      loadErrors[id] = error.message;
    }
  }));
  if (session.get().screen === 'title') render();
}

session.subscribe(render);
render();
requestAnimationFrame(animate);
loadThemes();
