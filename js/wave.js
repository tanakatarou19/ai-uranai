import { $ } from './ui.js';

// 状態ごとの波の形。amp: 高さ、rough: 細かい揺れ、speed: 流れる速さ
export const WAVES = {
  title: { amp: 0.22, rough: 0, speed: 0.6 },
  advice: { amp: 0.16, rough: 0, speed: 0.35 },
  analyzing: { amp: 0.85, rough: 1, speed: 3.2 },
  result: {
    low: { amp: 0.2, rough: 0, speed: 0.5 },
    mid: { amp: 0.52, rough: 0.25, speed: 0.8 },
    high: { amp: 0.9, rough: 0.55, speed: 1.1 },
  },
};

const canvas = $('wave');
const ctx = canvas.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const wave = { amp: 0.2, rough: 0, speed: 1, color: '#38bdf8', phase: 0 };
let target = { amp: 0.2, rough: 0, speed: 1 };

// 回答への反応。first の形に一気に動いてから、rest の形に落ち着く
const REACTIONS = {
  low: { first: { amp: 0.04, rough: 0, speed: 0.4 }, rest: { amp: 0.14, rough: 0, speed: 0.5 } },
  mid: { first: { amp: 0.65, rough: 0.5, speed: 2.4 }, rest: { amp: 0.38, rough: 0.2, speed: 0.9 } },
  high: { first: { amp: 1, rough: 1, speed: 3.6 }, rest: { amp: 0.7, rough: 0.5, speed: 1.3 } },
};
const REACTION_MS = 900;
let settling;

/** 回答に合わせて波を動かす。level は選択肢の wave（low / mid / high） */
export function react(level, color) {
  const { first, rest } = REACTIONS[level] ?? REACTIONS.mid;
  if (!still.matches) setWave(first, color);
  else setWave(rest, color);
  settling = setTimeout(() => setWave(rest, color), REACTION_MS);
}

export function setWave(shape, color = '#38bdf8') {
  clearTimeout(settling);
  target = shape;
  wave.color = color;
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

requestAnimationFrame(animate);
