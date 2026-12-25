// 性格判断。お客さん画面と手元の両方で使う。お客さんに見せる文だけを扱い、カンペは入れない。
// 回答はお客さんの端末の中だけで数え、保存もしない。手元に伝えるのは、軸ごとの数と選んだ軸だけ。

export const personality = { axes: [], perAxis: 0, theme: null };

/** 読めなくても占いは進められるので、失敗しても止めない */
export async function loadPersonality() {
  if (personality.axes.length) return;
  try {
    const response = await fetch('./data/personality.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    Object.assign(personality, await response.json());
  } catch { /* 性格判断を出さず、テーマ選びに進む */ }
}

function shuffle(list) {
  const items = [...list];
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** 質問の数。じっくりは軸ごとに3問、簡易は1問 */
export const LENGTHS = [
  { id: 'quick', label: '簡易', perAxis: 1, total: 5 },
  { id: 'full', label: 'じっくり', perAxis: 3, total: 15 },
];
export const findLength = (id) => LENGTHS.find((l) => l.id === id) ?? LENGTHS[1];

/** 軸ごとに決まった数の質問を選ぶ。同じ軸が続きにくいように、軸を一巡ずつ並べる */
export function pickQuestions(perAxis) {
  const byAxis = personality.axes.map((axis, i) =>
    shuffle(axis.questions).slice(0, perAxis).map((q) => ({ ...q, axis: i })));
  return Array.from({ length: perAxis }, (_, round) => shuffle(byAxis.map((list) => list[round]))).flat();
}

/**
 * 軸ごとに、回答Aを選んだ数を数える。
 * 簡易は1問だけで言い切れないので、Aなら2、Bなら1として、どちらも「やや」の文にする。
 */
export function countAnswers(questions, answers) {
  if (questions.length === personality.axes.length) {
    return personality.axes.map((_, i) => (answers[questions.findIndex((q) => q.axis === i)] === 'a' ? 2 : 1));
  }
  const counts = personality.axes.map(() => 0);
  questions.forEach((q, i) => { if (answers[i] === 'a') counts[q.axis] += 1; });
  return counts;
}

/** アドバイスに使う軸を選ぶ。すべて同じ側を選んだ軸を優先する。except は、もう出した軸 */
export function pickAxis(counts, except = null) {
  const all = counts.map((_, i) => i).filter((i) => i !== except);
  const clear = all.filter((i) => isClear(counts[i]));
  return shuffle(clear.length ? clear : all)[0];
}

const isClear = (count) => count === 0 || count === personality.perAxis;

/** 数から、傾向と文を組み立てる */
export function readProfile(counts) {
  return personality.axes.map((axis, i) => {
    const side = counts[i] * 2 > personality.perAxis ? 'a' : 'b';
    return { label: axis.label, type: axis[side], clear: isClear(counts[i]), text: axis.profile[counts[i]], ...axis.advice[side][personality.theme.id] };
  });
}
