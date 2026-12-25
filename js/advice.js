// 最後のアドバイス。「しるし」「1問目と2問目の組み合わせ」「3問目」の3つの文をつなげて作る。
// 占い師が気がかりを見立てていれば、しるしの次に、その気がかりへの一文を足す。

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

const parts = (theme, answers) => {
  const [a, b, c] = theme.questions.map((q) => answers[q.slot]);
  return { pair: `${a}_${b}`, last: c };
};

/** 使う文を選ぶ。結果は番号と名前だけなので、そのまま保存できる */
export function chooseAdvice(theme, answers, signs, concernId = null) {
  const { pair, last } = parts(theme, answers);
  const { open, step, need } = theme.advice ?? {};
  const fitting = signs.filter((s) => s.need === need?.[last]);
  if (!open?.[pair]?.length || !step?.[last]?.length || !fitting.length) return null;
  const id = theme.meta.theme;
  const concern = theme.concern?.list.find((c) => c.id === concernId);
  return {
    sign: fitting[pickFresh(`sign/${need[last]}`, fitting.length)].name,
    open: pickFresh(`${id}/${pair}`, open[pair].length),
    step: pickFresh(`${id}/${last}`, step[last].length),
    ...(concern && { concern: concern.id, care: pickFresh(`${id}/care/${concern.id}`, concern.advice.length) }),
  };
}

/** 選んだ番号から文を組み立てる。データが変わって見つからなければ null */
export function readAdvice(theme, answers, chosen, signs) {
  const sign = signs.find((s) => s.name === chosen?.sign);
  if (!sign) return null;
  const { pair, last } = parts(theme, answers);
  const care = chosen.concern
    ? [theme.concern?.list.find((c) => c.id === chosen.concern)?.advice[chosen.care]] : [];
  const lines = [sign.message, ...care, theme.advice?.open?.[pair]?.[chosen.open], theme.advice?.step?.[last]?.[chosen.step]];
  return lines.every(Boolean) ? { name: sign.name, tell: sign.tell, text: lines.join('\n') } : null;
}
