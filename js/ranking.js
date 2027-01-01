// 最初に出すテーマの順位。お客さん画面でも読み込むので、カンペはここに書かない。

export const THEMES = [
  { id: 'relationships', label: '人間関係', hint: '人といるときの疲れ方と距離感', color: '#38bdf8' },
  { id: 'love', label: '恋愛', hint: '近づき方と、心が落ち着く条件', color: '#c084fc' },
  { id: 'work', label: '仕事', hint: '消耗の原因と、手放せること', color: '#22d3ee' },
  { id: 'money', label: 'お金のめぐり', hint: 'お金の使い方の癖と、合うルール', color: '#818cf8' },
];

/** 順位は診断と同じ形で送る。お客さん画面は、この見出しで順位だと見分ける */
export const RANKING = '今日の波長が示した順番';

/** 性格判断の見出し。お客さん画面は、この見出しなら、改行で区切った文を並べて出す */
export const PROFILE = 'いまのあなたの波長';
export const HINTS = ['これからのヒント', 'もうひとつのヒント'];

/** 音の大きさは、波の色のうしろに付けて送る（例: #38bdf8;2）。色がなければ「;2」になる */
export const joinColor = (color, volume) => `${color ?? ''};${volume}`;

export function splitColor(text) {
  const [color, volume] = (text ?? '').split(';');
  return { color: color || undefined, volume: Number(volume ?? 0) };
}

/** 順位を作る。first があれば1位にし、残りはランダムに並べる */
export function makeOrder(first = null) {
  const rest = THEMES.map((t) => t.id).filter((id) => id !== first);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first ? [first, ...rest] : rest;
}

// お客さんの返事は、表示中の番号のうしろに短い記号で付ける（データベースの決まりで全体は40文字まで）。
//   t: 画面に触れて、順位を見ている
//   y: 1位で合っている    w: 違うと答え、選んでいる途中   0〜3: 選んだテーマ
//   n: 特に悩んでいない
export const joinAck = (id, reply) => (reply ? `${id}:${reply}` : id);

export function splitAck(ack) {
  const [id, reply = null] = String(ack).split(':');
  return { id, reply };
}

/** 返事の記号を読む。画面にまだ触れていなければ mood は null */
export function readReply(reply, order) {
  if (reply === 't') return { mood: 'wait' };
  if (reply === 'y') return { mood: 'hit', themeId: order[0] };
  if (reply === 'w') return { mood: 'asking' };
  if (reply === 'n') return { mood: 'none' };
  if (/^[0-3]$/.test(reply ?? '')) return { mood: 'miss', themeId: THEMES[reply].id };
  return { mood: null };
}
