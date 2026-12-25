// 最後のアドバイス。「しるし」「1問目と2問目の組み合わせ」「3問目」の3つの文をつなげて作る。
// 占い師が気がかりを見立てていれば、しるしの次に、その気がかりへの一文を足す。

import { lastSteps } from './flow.js';

const MEMORY = 'uranai.recent';

/** 最近使ったものを避けて、番号をひとつ選ぶ。同じ人に続けて使っても、文が重なりにくい */
export function pickFresh(key, count) {
  let memory = {};
  try { memory = JSON.parse(localStorage.getItem(MEMORY)) ?? {}; } catch { /* 壊れていたら最初から */ }
  const used = Array.isArray(memory[key]) ? memory[key] : [];
  // 選択肢の半分までを「最近使った」とみなす。残りからは毎回ばらばらに選ぶ
  const recent = used.slice(0, Math.floor(count / 2));
  const free = Array.from({ length: count }, (_, i) => i).filter((i) => !recent.includes(i));
  const index = free[Math.floor(Math.random() * free.length)];
  memory[key] = [index, ...used.filter((i) => i !== index)].slice(0, count);
  localStorage.setItem(MEMORY, JSON.stringify(memory));
  return index;
}

/** 人柄の文、次の一歩の文、しるしの種類を取り出す。flow では、いちばん強い傾向と最後の答えから決める */
function parts(theme, answers, flow) {
  if (flow) {
    const type = theme.flow?.types[flow.types[0]];
    const last = flow.questions.at(-1).slot;
    return {
      opens: type?.open, openKey: `type/${flow.types[0]}`, need: type?.need,
      steps: lastSteps(flow.questions, answers), stepKey: `${last}/${answers[last]}`,
    };
  }
  const [a, b, c] = theme.questions.map((q) => answers[q.slot]);
  const { open, step, need } = theme.advice ?? {};
  return { opens: open?.[`${a}_${b}`], openKey: `${a}_${b}`, need: need?.[c], steps: step?.[c], stepKey: c };
}

/** 使う文を選ぶ。結果は番号と名前だけなので、そのまま保存できる */
export function chooseAdvice(theme, answers, signs, concernId = null, flow = null) {
  const { opens, openKey, need, steps, stepKey } = parts(theme, answers, flow);
  const fitting = signs.filter((s) => s.need === need);
  if (!opens?.length || !steps?.length || !fitting.length) return null;
  const id = theme.meta.theme;
  const concern = theme.concern?.list.find((c) => c.id === concernId);
  return {
    sign: fitting[pickFresh(`sign/${need}`, fitting.length)].name,
    open: pickFresh(`${id}/${openKey}`, opens.length),
    step: pickFresh(`${id}/${stepKey}`, steps.length),
    ...(concern && { concern: concern.id, care: pickFresh(`${id}/care/${concern.id}`, concern.advice.length) }),
  };
}

/** 選んだ番号から文を組み立てる。データが変わって見つからなければ null */
export function readAdvice(theme, answers, chosen, signs, flow = null) {
  const sign = signs.find((s) => s.name === chosen?.sign);
  if (!sign) return null;
  const { opens, steps } = parts(theme, answers, flow);
  const care = chosen.concern
    ? [theme.concern?.list.find((c) => c.id === chosen.concern)?.advice[chosen.care]] : [];
  const lines = [sign.message, ...care, opens?.[chosen.open], steps?.[chosen.step]];
  return lines.every(Boolean) ? { name: sign.name, tell: sign.tell, text: lines.join('\n') } : null;
}
