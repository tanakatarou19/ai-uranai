// 答えによって次の質問が変わる流れ。テーマのJSONに flow があるときだけ使う。
// flow がないテーマは、決まった3問を順に聞く。

export const questionCount = (theme) => theme.flow?.length ?? theme.questions.length;

/** 次に聞く質問の番号。候補を順に見て、まだ聞いていない最初のものを選ぶ */
const nextOf = (option, asked) => option?.next.find((id) => !asked.includes(id));

/** これまでに聞いた質問と、いま聞く質問を順に並べる */
export function questionsFor(theme, concernId, answers) {
  if (!theme.flow) return theme.questions;
  const { start, questions, length } = theme.flow;
  const asked = [];
  let id = start[concernId] ?? start.none;
  while (id && asked.length < length) {
    asked.push(id);
    id = nextOf(questions[id].options.find((o) => o.value === answers[id]), asked);
  }
  return asked.map((slot) => ({ slot, ...questions[slot] }));
}

const chosen = (questions, answers) =>
  questions.map((q) => q.options.find((o) => o.value === answers[q.slot])).filter(Boolean);

/**
 * 答えに付いた傾向の点を足し、いちばん強い傾向と2番目を決める。
 * 同点なら、あとの答えに出た傾向を優先する（話が進むほど本音に近いとみなす）。
 */
export function readTypes(questions, answers) {
  const score = {};
  const latest = {};
  chosen(questions, answers).forEach((option, order) => {
    for (const [type, point] of Object.entries(option.points)) {
      score[type] = (score[type] ?? 0) + point;
      latest[type] = order + point / 10;
    }
  });
  return Object.keys(score).sort((a, b) => score[b] - score[a] || latest[b] - latest[a]).slice(0, 2);
}

/** 最後のアドバイスに使う、最後の答えのひと押し */
export const lastSteps = (questions, answers) => chosen(questions, answers).at(-1)?.step ?? [];
