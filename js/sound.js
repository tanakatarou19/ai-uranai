// お客さん画面の音。音源ファイルは使わず、すべてブラウザの中で作る。
// ブラウザは、画面に触れる前に音を出すことを止めている。触れたときに unlock を呼ぶと鳴り始める。

import { wait } from './ui.js';

const BAR = 8; // BGMを組み立てる区切り（秒）
const VOLUMES = [0, 0.3, 0.65, 1.1]; // 切、小、中、大

const pitch = (note) => 440 * 2 ** ((note - 69) / 12);

let ctx = null;
let out = null; // 全体の音量
let reverb = null;
let effects = null;
let music = null; // { bus, timer } 流れているBGM
let wanted = false; // BGMを流す場面かどうか
let volume = 0;

function build() {
  ctx = new AudioContext();
  out = ctx.createGain();
  out.gain.value = VOLUMES[volume];
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.ratio.value = 6;
  out.connect(limiter).connect(ctx.destination);
  // 響き。だんだん小さくなる雑音から作る
  const hall = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
  for (const channel of [0, 1]) {
    const data = hall.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3.2;
  }
  reverb = ctx.createConvolver();
  reverb.buffer = hall;
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  reverb.connect(wet).connect(out);
  effects = createBus(1);
}

function createBus(level) {
  const bus = ctx.createGain();
  bus.gain.value = level;
  bus.connect(out);
  bus.connect(reverb);
  return bus;
}

// ---------------------------------------------------------------- 楽器

function oscillator(type, frequency, at, length, target) {
  const node = ctx.createOscillator();
  node.type = type;
  node.frequency.value = frequency;
  node.connect(target);
  node.start(at);
  node.stop(at + length + 0.05);
  return node;
}

/** 信号のような短い音 */
function blip(bus, at, note, length, loud, type = 'sine') {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(loud, at + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  gain.connect(bus);
  oscillator(type, pitch(note), at, length, gain);
}

/** 長く伸びる、低い動作音 */
function hum(bus, at, note, length, loud) {
  const rise = Math.min(2.2, length * 0.3);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(loud, at + rise);
  gain.gain.setValueAtTime(loud, Math.max(at + rise, at + length - 2.4));
  gain.gain.linearRampToValueAtTime(0, at + length);
  const filter = ctx.createBiquadFilter();
  filter.frequency.value = 1400;
  filter.connect(gain).connect(bus);
  for (const detune of [-6, 6]) oscillator('triangle', pitch(note), at, length, filter).detune.value = detune;
  oscillator('sine', pitch(note + 12), at, length, filter);
}

/** 低い音から高い音へ、せり上がる音 */
function sweep(bus, at, length) {
  const filter = ctx.createBiquadFilter();
  filter.Q.value = 4;
  filter.frequency.setValueAtTime(360, at);
  filter.frequency.exponentialRampToValueAtTime(1800, at + length);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.13, at + length * 0.8);
  gain.gain.linearRampToValueAtTime(0, at + length);
  filter.connect(gain).connect(bus);
  const node = oscillator('sawtooth', 180, at, length, filter);
  node.frequency.setValueAtTime(180, at);
  node.frequency.exponentialRampToValueAtTime(450, at + length);
}

// ---------------------------------------------------------------- BGM

function writeBar(bus, at, bar) {
  for (let i = 0; i < 16; i += 1) {
    blip(bus, at + i * 0.5, [69, 76, 72, 76][(i + bar) % 4], 0.13, i % 4 === 0 ? 0.16 : 0.09, 'triangle');
  }
  hum(bus, at, 45, BAR + 2, 0.06);
  hum(bus, at, 52, BAR + 2, 0.045);
  for (const [beat, note] of [[2.25, 81], [2.375, 84], [6.75, 88]]) blip(bus, at + beat, note, 0.08, 0.07);
}

function updateMusic() {
  const on = wanted && volume > 0 && ctx?.state === 'running';
  if (on && !music) {
    const bus = createBus(0);
    bus.gain.setTargetAtTime(0.8, ctx.currentTime, 0.5);
    let next = ctx.currentTime + 0.1;
    let bar = 0;
    const fill = () => {
      next = Math.max(next, ctx.currentTime + 0.05);
      while (next < ctx.currentTime + 3) {
        writeBar(bus, next, bar);
        next += BAR;
        bar += 1;
      }
    };
    fill();
    music = { bus, timer: setInterval(fill, 500) };
  } else if (!on && music) {
    const { bus, timer } = music;
    music = null;
    clearInterval(timer);
    bus.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    setTimeout(() => bus.disconnect(), 3000);
  }
}

// ---------------------------------------------------------------- 画面から使うもの

/** 画面に触れたときに呼ぶ。ここで初めて音を出せるようになる */
export async function unlock() {
  try {
    if (!ctx) build();
    // 音の準備が終わらない端末で画面が止まらないように、待つ時間に上限を付ける
    if (ctx.state !== 'running') await Promise.race([ctx.resume().then(updateMusic), wait(500)]);
    updateMusic();
  } catch { /* 音を出せない端末でも、画面はそのまま進める */ }
}

/** 音の大きさ。0: 切、1: 小、2: 中、3: 大 */
export function setVolume(next) {
  if (!(next in VOLUMES) || next === volume) return;
  volume = next;
  out?.gain.setTargetAtTime(VOLUMES[volume], ctx.currentTime, 0.1);
  updateMusic();
}

/** BGMを流す場面に入ったか、出たか */
export function setMusic(on) {
  wanted = on;
  updateMusic();
}

const EFFECTS = {
  /** 波を読み取っている間の音。length は秒 */
  reading(at, length = 3.6) {
    sweep(effects, at, length);
    const count = Math.floor(length / 0.11);
    for (let i = 0; i < count; i += 1) {
      blip(effects, at + i * 0.11, [69, 76, 72, 81, 74, 79, 84][(i * 5) % 7], 0.07, 0.17 + 0.12 * (i / count));
    }
  },
  /** 順位が出る音。index は出る順（0が4位） */
  rank(at, index) {
    const note = [64, 67, 69, 76][index];
    blip(effects, at, note, 0.14, 0.5, 'triangle');
    blip(effects, at + 0.1, note + 12, 0.3, 0.4);
  },
  /** 答えを受け取った音。level は波の大きさ */
  answer(at, level) {
    const note = { low: 69, mid: 74, high: 81 }[level] ?? 74;
    blip(effects, at, note, 0.12, 0.22, 'triangle');
    blip(effects, at + 0.09, note + 7, 0.2, 0.16);
  },
  result(at) {
    [69, 76, 81, 88].forEach((note, i) => blip(effects, at + i * 0.09, note, 0.2, 0.26, 'triangle'));
    for (const note of [69, 76, 81, 85]) hum(effects, at + 0.3, note, 2.8, 0.045);
    blip(effects, at + 0.36, 93, 2.4, 0.1);
  },
  /** 最後のアドバイス。答えより静かに出す */
  advice(at) {
    for (const note of [57, 64, 69, 73]) hum(effects, at, note + 12, 4.5, 0.05);
    [81, 85, 88].forEach((note, i) => blip(effects, at + 0.5 + i * 0.35, note, 1.8, 0.09));
  },
};

/** 効果音を鳴らす。delay は秒 */
export function play(name, option, delay = 0) {
  if (volume > 0 && ctx?.state === 'running') EFFECTS[name](ctx.currentTime + 0.02 + delay, option);
}

// 画面を閉じたり別のアプリに移ったりしている間は、音を止める
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.visibilityState === 'hidden') ctx.suspend();
  else ctx.resume().then(updateMusic, () => {});
});
