// Render the original race loop with "node tools/score.cjs" (ffmpeg is only needed here).
const { spawnSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const sampleRate = 44100;
const beat = 60 / 96;
const bars = 24;
const frames = bars * 4 * beat * sampleRate;
const left = new Float32Array(frames);
const right = new Float32Array(frames);
const tau = 2 * Math.PI;
const hz = note => 440 * 2 ** ((note - 69) / 12);

// Each phrase has a little space at the end. The final suspended chord leads back to D minor.
const chords = [
  [38, 57, 60, 64, 65],
  [38, 57, 60, 64, 65],
  [34, 53, 57, 60, 62],
  [34, 53, 57, 60, 62],
  [41, 57, 60, 64, 67],
  [36, 55, 59, 62, 64],
  [31, 53, 57, 58, 62],
  [33, 55, 57, 62, 64],
];
const melody = [
  [
    [0.75, 69],
    [1.5, 65],
    [3, 64],
  ],
  [
    [0.5, 62],
    [2.5, 60],
  ],
  [
    [0.75, 65],
    [2, 69],
    [3.5, 67],
  ],
  [[1, 65]],
  [
    [0.75, 69],
    [1.5, 72],
    [3, 67],
  ],
  [
    [0.5, 64],
    [2.5, 62],
  ],
  [
    [0.75, 65],
    [2.5, 62],
  ],
  [
    [0.5, 64],
    [1.5, 61],
  ],
];

function voice(startBeat, seconds, pan, wave) {
  const start = Math.round(startBeat * beat * sampleRate);
  const gainL = Math.sqrt((1 - pan) / 2);
  const gainR = Math.sqrt((1 + pan) / 2);
  for (let i = 0; i < seconds * sampleRate; i++) {
    const t = i / sampleRate;
    const value = wave(t) * Math.min(1, t / 0.003, (seconds - t) / 0.012);
    const pos = (start + i) % frames; // Reverb and note releases cross the loop boundary.
    left[pos] += value * gainL;
    right[pos] += value * gainR;
  }
}

function keys(at, note, level, pan) {
  const omega = tau * hz(note);
  voice(at, 1.65, pan, t => {
    const attack = 1 - Math.exp(-t * 75);
    return (
      level *
      attack *
      Math.exp(-3.8 * t) *
      (Math.sin(omega * t) + 0.23 * Math.exp(-6 * t) * Math.sin(2 * omega * t))
    );
  });
}

let seed = 1342;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x80000000 - 1;
}

for (let bar = 0; bar < bars; bar++) {
  const at = bar * 4;
  const phrase = bar % 8;
  const [root, ...voicing] = chords[phrase];
  const middle = bar >= 8 && bar < 16;
  for (const [i, note] of voicing.entries()) {
    const omega = tau * hz(note);
    voice(
      at + 0.022 * i,
      4 * beat + 0.5,
      (i - 1.5) * 0.41,
      t =>
        0.033 *
        (1 - Math.exp(-4 * t)) *
        Math.min(1, (4 * beat + 0.5 - t) / 0.55) *
        (Math.sin(omega * t) + 0.42 * Math.sin(omega * 1.002 * t + 0.3))
    );
  }
  for (const [offset, note, length] of [
    [0, root, 0.8],
    [1.5, root + 12, 0.36],
    [2, root, 0.68],
    [3.25, root + 7, 0.4],
  ]) {
    const omega = tau * hz(note);
    voice(
      at + offset,
      beat * length,
      0,
      t => 0.19 * Math.exp(-3.4 * t) * (Math.sin(omega * t) + 0.3 * Math.sin(2 * omega * t))
    );
  }
  for (const offset of middle ? [0, 1.75, 2.5] : [0, 2.5]) {
    voice(
      at + offset,
      0.32,
      0,
      t => 0.31 * Math.exp(-15 * t) * Math.sin(tau * (48 * t + 1.5 * (1 - Math.exp(-38 * t))))
    );
  }
  for (const offset of [1, 3]) {
    let softNoise = 0;
    voice(at + offset + 0.018, 0.18, -0.12, t => {
      softNoise = 0.64 * softNoise + 0.36 * noise();
      return 0.11 * Math.exp(-23 * t) * (softNoise + 0.5 * Math.sin(tau * 178 * t));
    });
  }
  for (let i = 0; i < 8; i++) {
    let previous = 0;
    voice(at + i / 2 + (i % 2) * 0.035, 0.08, 0.34, t => {
      const sample = noise();
      const high = sample - previous;
      previous = sample;
      return (i % 2 ? 0.014 : 0.009) * Math.exp(-65 * t) * high;
    });
  }
  if (bar >= 4 && bar < 22) {
    for (const [offset, note] of melody[phrase]) {
      keys(at + offset, note, middle ? 0.091 : 0.069, -0.24);
      keys(at + offset + 0.75, note, 0.021, 0.55);
    }
  }
}

// ffmpeg reads interleaved stereo PCM, keeping the runtime free of synthesis work.
const pcm = Buffer.alloc(frames * 4);
for (let i = 0; i < frames; i++) {
  pcm.writeInt16LE(Math.round(32767 * Math.tanh(1.7 * left[i])), i * 4);
  pcm.writeInt16LE(Math.round(32767 * Math.tanh(1.7 * right[i])), i * 4 + 2);
}
const folder = path.join(__dirname, '../assets/audio');
mkdirSync(folder, { recursive: true });
const result = spawnSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-y',
    '-f',
    's16le',
    '-ar',
    String(sampleRate),
    '-ac',
    '2',
    '-i',
    'pipe:0',
    '-codec:a',
    'libmp3lame',
    '-q:a',
    '5',
    '-metadata',
    'title=Coasting',
    path.join(folder, 'coasting.mp3'),
  ],
  { input: pcm, stdio: ['pipe', 'inherit', 'inherit'] }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
