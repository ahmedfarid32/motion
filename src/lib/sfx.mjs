import fs from 'node:fs';

function encodeWavMono16(samples, sampleRate = 48000) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function writeWhooshWav(filePath, sampleRate = 48000) {
  const dur = 0.24;
  const n = Math.floor(dur * sampleRate);
  const out = new Float32Array(n);
  const rand = mulberry32(1337);

  let lp = 0;
  let hpPrevIn = 0;
  let hpPrevOut = 0;

  for (let i = 0; i < n; i++) {
    const u = i / n;
    const env = Math.sin(Math.PI * Math.pow(u, 0.85));
    const noise = rand() * 2 - 1;
    const freq = 350 + 1450 * Math.sin(Math.PI * u);
    const alpha = Math.min(0.95, (2 * Math.PI * freq) / sampleRate);
    lp = lp + alpha * (noise - lp);
    const hp = 0.975 * (hpPrevOut + lp - hpPrevIn);
    hpPrevIn = lp;
    hpPrevOut = hp;

    const sub = Math.sin(2 * Math.PI * (140 - 60 * u) * (i / sampleRate)) * 0.12;
    out[i] = (hp * 0.42 + sub) * env * 0.35;
  }

  fs.writeFileSync(filePath, encodeWavMono16(out, sampleRate));
}

export function writeTickWav(filePath, sampleRate = 48000) {
  const dur = 0.055;
  const n = Math.floor(dur * sampleRate);
  const out = new Float32Array(n);

  let phase = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const env = Math.exp(-u * 8.5) * Math.min(1, i / 40);
    const freq = 1150 - 620 * u;
    phase += (2 * Math.PI * freq) / sampleRate;
    out[i] = Math.sin(phase) * env * 0.28;
  }

  fs.writeFileSync(filePath, encodeWavMono16(out, sampleRate));
}
