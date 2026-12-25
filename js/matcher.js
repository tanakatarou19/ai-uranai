// 結果マッチング。画面にも通信にも依存しない純粋な関数だけを置く。

// 部分一致で採用するのに必要な一致数（3問中2問）
export const MIN_MATCH = 2;

/**
 * @param {object} theme    data/*.json の中身
 * @param {object} answers  { [slot]: value }
 * @returns {{ result: object, type: 'exact'|'partial'|'fallback', mismatched: string[] }}
 *   mismatched は、採用した結果と回答が食い違っているスロット名
 */
export function matchResult(theme, answers) {
  const fallback = { result: theme.fallbackResult, type: 'fallback', mismatched: [] };
  const slots = (theme.questions ?? []).map((q) => q.slot);
  if (slots.length === 0 || slots.some((slot) => answers?.[slot] == null)) return fallback;

  let best = null;
  let bestCount = 0;
  for (const result of theme.results ?? []) {
    if (!result?.match || !result.screen) continue;
    const count = slots.filter((slot) => result.match[slot] === answers[slot]).length;
    // 「より大きい」ときだけ入れ替えるので、同点なら先に定義した結果が残る
    if (count > bestCount) {
      best = result;
      bestCount = count;
    }
  }

  if (bestCount === slots.length) return { result: best, type: 'exact', mismatched: [] };
  if (bestCount >= MIN_MATCH) {
    const mismatched = slots.filter((slot) => best.match[slot] !== answers[slot]);
    return { result: best, type: 'partial', mismatched };
  }
  return fallback;
}
