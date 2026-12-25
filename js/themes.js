import { chooseAdvice, pickFresh, readAdvice } from './advice.js';
import { questionsFor, readTypes } from './flow.js';
import { matchResult } from './matcher.js';

export const THEMES = [
  { id: 'relationships', label: '人間関係', hint: '人といるときの疲れ方と距離感', color: '#38bdf8' },
  { id: 'love', label: '恋愛', hint: '近づき方と、心が落ち着く条件', color: '#c084fc' },
  { id: 'work', label: '仕事', hint: '消耗の原因と、手放せること', color: '#22d3ee' },
  { id: 'money', label: 'お金のめぐり', hint: 'お金の使い方の癖と、合うルール', color: '#818cf8' },
];
export const themeData = {}; // { [themeId]: JSONの中身 }
export const opening = { steps: [] }; // 最初の声かけのカンペ
export const signs = []; // 最後のアドバイスに使う「しるし」
export const loadErrors = {}; // { [themeId]: 失敗の理由 }

function checkTheme(data) {
  if (!Array.isArray(data.questions) || data.questions.length === 0) return 'questions がありません';
  if (data.questions.some((q) => !q.slot || !q.prompt || !q.options?.length)) return 'questions に足りない項目があります';
  if (!Array.isArray(data.results)) return 'results がありません';
  if (!data.fallbackResult?.screen) return 'fallbackResult がありません';
  if (!data.meta?.title) return 'meta.title がありません';
  return null;
}

/** 4テーマを起動時にまとめて読む。読み終えれば、途中で電波が切れても進行できる */
export async function loadThemes() {
  await Promise.all([loadOpening(), loadSigns(), ...THEMES.filter((t) => !themeData[t.id]).map(async ({ id }) => {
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
  })]);
}

// 声かけのカンペは、読めなくても占いは進められるので、失敗しても止めない
async function loadOpening() {
  if (opening.steps.length) return;
  try {
    const { steps } = await (await fetch('./data/opening.json')).json();
    if (Array.isArray(steps)) opening.steps = steps;
  } catch { /* カンペを出さないだけにする */ }
}

// しるしを読めないときは、最後のアドバイスを省いて診断だけで終える
async function loadSigns() {
  if (signs.length) return;
  try {
    const data = await (await fetch('./data/signs.json')).json();
    if (Array.isArray(data.signs) && !signs.length) signs.push(...data.signs);
  } catch { /* 上の理由で、止めない */ }
}

/** 質問ごとに、今回使う聞き方の番号を選ぶ */
export function chooseAsks(theme) {
  const all = theme.flow
    ? Object.entries(theme.flow.questions).map(([slot, q]) => ({ slot, ...q })) : theme.questions;
  return Object.fromEntries(all.map((q) =>
    [q.slot, pickFresh(`ask/${theme.meta.theme}/${q.slot}`, 1 + (q.script?.askAlt?.length ?? 0))]));
}

/** 聞き方の文。0番は ask、1番以降は askAlt */
export const askText = (q, index = 0) =>
  (index ? q.script?.askAlt?.[index - 1] : null) ?? q.script?.ask ?? q.prompt;

/**
 * 回答から診断を決める。
 *
 * Phase 3（GAS + LLM）: この関数の中で中継サーバーを呼ぶ。非同期のまま置き換えられる。
 *  - APIキーはここに書かず、必ず中継サーバー側に置く。
 *  - 失敗や時間切れのときは、下の matchResult の結果を返せば進行が止まらない。
 *  - 生成した文章を返すなら、screen と script を分け、script は顧客側に送らない。
 */
export async function getReading(theme, answers, concern = null) {
  const { result, type, mismatched } = matchResult(theme, answers);
  return {
    resultId: result.id,
    type,
    mismatched,
    alt: result.screenAlt ? pickFresh(`result/${theme.meta.theme}/${result.id}`, 2) : 0,
    advice: chooseAdvice(theme, answers, signs, concern),
  };
}

/** 占い師が見立てた気がかり。見立てていなければ undefined */
export const findConcern = (theme, id) => theme?.concern?.list.find((c) => c.id === id);

/** 直前の回答に決めてある波の大きさ。まだ答えていなければ null */
export function lastWave(questions, { step, answers }) {
  const q = questions?.[step - 1];
  return q?.options.find((o) => o.value === answers[q.slot])?.wave ?? null;
}

/** 答えで次の質問が変わる流れで診断を決める。いちばん強い傾向と2番目の組み合わせで選ぶ */
export async function getFlowReading(theme, answers, concern) {
  const questions = questionsFor(theme, concern, answers);
  const types = readTypes(questions, answers);
  const result = theme.flow.results.find((r) => r.id === types.join('_')) ?? theme.fallbackResult;
  return {
    resultId: result.id,
    type: result === theme.fallbackResult ? 'fallback' : 'exact',
    mismatched: [],
    types,
    alt: result.screenAlt ? pickFresh(`result/${theme.meta.theme}/${result.id}`, 2) : 0,
    advice: chooseAdvice(theme, answers, signs, concern, { questions, types }),
  };
}

export function findResult(theme, reading) {
  const list = reading.types ? theme.flow.results : theme.results;
  const result = list.find((r) => r.id === reading.resultId) ?? theme.fallbackResult;
  // 診断名とアクションには2つの言い方がある。波の大きさとカンペは共通
  return reading.alt && result.screenAlt
    ? { ...result, screen: { ...result.screen, ...result.screenAlt } } : result;
}

export function findAdvice(theme, answers, reading) {
  const flow = reading?.types
    ? { types: reading.types, questions: questionsFor(theme, reading.advice?.concern, answers) } : null;
  return readAdvice(theme, answers, reading?.advice, signs, flow);
}
