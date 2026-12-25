// 会話のカンペ。手元の画面と占い師モードだけで使い、お客さん画面では読み込まない。
import { opening } from './themes.js';
import { el } from './ui.js';

const say = (text) => el('p', { className: 'say' }, text);

/** 最初の声かけ。closing があれば、最後の声かけを差し替える。開いているか閉じているかは、次に使うときまで覚えておく */
export function viewOpening(closing = null) {
  if (!opening.steps.length) return null;
  const steps = closing ? [...opening.steps.slice(0, -1), closing] : opening.steps;
  return el('details', {
    className: 'script',
    open: localStorage.getItem('uranai.opening') !== 'closed',
  },
  el('summary', {
    onclick(event) {
      // 押した時点では、まだ切り替わる前の状態が入っている
      const { open } = event.currentTarget.parentElement;
      localStorage.setItem('uranai.opening', open ? 'closed' : 'open');
    },
  }, '最初の声かけ'),
  steps.map((step) => [el('h2', {}, step.title), say(step.say), step.note ? el('p', { className: 'hint' }, step.note) : null]).flat());
}

/** 診断への反応に合わせた返し方と、話を広げる質問 */
export function viewFollowUp(theme) {
  const { miss = [], deepen = [] } = theme.talk ?? {};
  if (!miss.length && !deepen.length) return null;
  return el('section', { className: 'script' },
    el('h2', {}, 'お客さんの反応に合わせて'),
    // name をそろえると、ひとつ開いたときにほかが閉じる
    miss.map((m) => el('details', { name: 'reaction' },
      el('summary', {}, m.when), say(m.say), say(m.ask))),
    deepen.length ? el('details', { name: 'reaction' },
      el('summary', {}, 'もう少し話を広げたい'),
      el('ul', {}, deepen.map((q) => el('li', {}, q)))) : null);
}
