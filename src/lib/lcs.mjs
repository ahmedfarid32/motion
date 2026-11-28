const DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const PUNCT_RE = /[،؟!.,:;"'()[\]{}«»\-–—…/\\|]/g;

export function normalizeForLcs(str) {
  if (!str) return '';
  return str
    .replace(DIACRITICS_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(PUNCT_RE, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function tokenizeScript(scriptText) {
  if (!scriptText) return [];
  const rawTokens = scriptText
    .replace(/\r?\n+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return rawTokens.map((text, index) => ({
    index,
    text,
    norm: normalizeForLcs(text),
    isEnglish: /^[A-Za-z0-9][A-Za-z0-9\-+.]*[.,!?:;]?$/.test(text)
  }));
}

function charLcsPairs(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];

  const cols = m + 1;
  const dp = new Int32Array((n + 1) * cols);

  for (let i = 1; i <= n; i++) {
    const chA = a.charCodeAt(i - 1);
    const row = i * cols;
    const prevRow = (i - 1) * cols;
    for (let j = 1; j <= m; j++) {
      if (chA === b.charCodeAt(j - 1)) {
        dp[row + j] = dp[prevRow + (j - 1)] + 1;
      } else {
        const up = dp[prevRow + j];
        const left = dp[row + (j - 1)];
        dp[row + j] = up >= left ? up : left;
      }
    }
  }

  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (dp[(i - 1) * cols + j] >= dp[i * cols + (j - 1)]) {
      i--;
    } else {
      j--;
    }
  }
  pairs.reverse();
  return pairs;
}

export function alignWordsToScript(scriptText, rawTimedWords, fallbackDurationSec = 10) {
  const tokens = tokenizeScript(scriptText);
  if (tokens.length === 0) {
    return { words: [], weakCount: 0, totalDurationSec: fallbackDurationSec };
  }

  const timed = (rawTimedWords || [])
    .map((w) => ({
      word: String(w.word || ''),
      norm: normalizeForLcs(String(w.word || '')),
      start: Number(w.start) || 0,
      end: Math.max(Number(w.end) || 0, Number(w.start) || 0),
      confidence: w.confidence !== undefined ? Number(w.confidence) : 1.0
    }))
    .filter((w) => w.norm.length > 0);

  const totalDur = timed.length > 0
    ? Math.max(timed[timed.length - 1].end, fallbackDurationSec)
    : fallbackDurationSec;

  if (timed.length === 0) {
    const step = totalDur / tokens.length;
    const words = tokens.map((tok, idx) => ({
      index: idx,
      word: tok.text,
      isEnglish: tok.isEnglish,
      start: Number((idx * step).toFixed(3)),
      end: Number(((idx + 1) * step).toFixed(3)),
      matchRatio: 0,
      confidence: 0,
      weak: true,
      weakReasons: ['no_audio_timings']
    }));
    return { words, weakCount: words.length, totalDurationSec: totalDur };
  }

  let streamA = '';
  const tokenCharRanges = [];
  for (const tok of tokens) {
    const startChar = streamA.length;
    const piece = tok.norm || tok.text.toLowerCase();
    streamA += piece;
    tokenCharRanges.push([startChar, streamA.length]);
  }

  let streamB = '';
  const charStartsB = [];
  const charEndsB = [];
  const charConfB = [];
  for (const w of timed) {
    const len = w.norm.length;
    const dur = Math.max(0.02, w.end - w.start);
    for (let k = 0; k < len; k++) {
      streamB += w.norm[k];
      charStartsB.push(w.start + (dur * k) / len);
      charEndsB.push(w.start + (dur * (k + 1)) / len);
      charConfB.push(w.confidence);
    }
  }

  const pairs = charLcsPairs(streamA, streamB);
  const matchedBForA = new Int32Array(streamA.length).fill(-1);
  for (const [idxA, idxB] of pairs) {
    matchedBForA[idxA] = idxB;
  }

  const rawAligned = tokens.map((tok, i) => {
    const [cStart, cEnd] = tokenCharRanges[i];
    const normLen = Math.max(1, cEnd - cStart);
    let matchedCount = 0;
    let firstStart = null;
    let lastEnd = null;
    let confSum = 0;

    for (let c = cStart; c < cEnd; c++) {
      const bIdx = matchedBForA[c];
      if (bIdx >= 0) {
        matchedCount++;
        const s = charStartsB[bIdx];
        const e = charEndsB[bIdx];
        if (firstStart === null || s < firstStart) firstStart = s;
        if (lastEnd === null || e > lastEnd) lastEnd = e;
        confSum += charConfB[bIdx];
      }
    }

    const matchRatio = matchedCount / normLen;
    const confidence = matchedCount > 0 ? confSum / matchedCount : 0;
    return {
      index: i,
      word: tok.text,
      isEnglish: tok.isEnglish,
      start: firstStart,
      end: lastEnd,
      matchRatio: Number(matchRatio.toFixed(3)),
      confidence: Number(confidence.toFixed(3)),
      interpolated: matchedCount === 0
    };
  });

  let lastKnownIdx = -1;
  for (let i = 0; i < rawAligned.length; i++) {
    if (rawAligned[i].start !== null) {
      if (lastKnownIdx < i - 1) {
        const prevEnd = lastKnownIdx >= 0 ? rawAligned[lastKnownIdx].end : 0;
        const nextStart = rawAligned[i].start;
        const gapCount = i - lastKnownIdx - 1;
        const span = Math.max(0.05 * gapCount, nextStart - prevEnd);
        const step = span / gapCount;
        for (let g = 1; g <= gapCount; g++) {
          const idx = lastKnownIdx + g;
          rawAligned[idx].start = prevEnd + (g - 1) * step;
          rawAligned[idx].end = prevEnd + g * step;
        }
      }
      lastKnownIdx = i;
    }
  }
  if (lastKnownIdx < rawAligned.length - 1) {
    const prevEnd = lastKnownIdx >= 0 ? rawAligned[lastKnownIdx].end : 0;
    const gapCount = rawAligned.length - 1 - lastKnownIdx;
    const span = Math.max(0.12 * gapCount, totalDur - prevEnd);
    const step = span / gapCount;
    for (let g = 1; g <= gapCount; g++) {
      const idx = lastKnownIdx + g;
      rawAligned[idx].start = prevEnd + (g - 1) * step;
      rawAligned[idx].end = prevEnd + g * step;
    }
  }

  let prevEndTime = 0;
  let weakCount = 0;
  const words = rawAligned.map((w) => {
    const start = Math.max(prevEndTime, w.start ?? prevEndTime);
    const end = Math.max(start + 0.04, w.end ?? start + 0.15);
    prevEndTime = end;

    const weakReasons = [];
    if (w.interpolated) weakReasons.push('interpolated');
    else if (w.matchRatio < 0.5) weakReasons.push('low_lcs_match');
    if (w.confidence > 0 && w.confidence < 0.65) weakReasons.push('low_confidence');
    const dur = end - start;
    if (dur < 0.06) weakReasons.push('too_short');
    if (dur > 1.8) weakReasons.push('too_long');

    const weak = weakReasons.length > 0;
    if (weak) weakCount++;

    return {
      index: w.index,
      word: w.word,
      isEnglish: w.isEnglish,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      matchRatio: w.matchRatio,
      confidence: w.confidence,
      weak,
      weakReasons
    };
  });

  const finalDur = words.length > 0 ? Math.max(totalDur, words[words.length - 1].end) : totalDur;
  return {
    words,
    weakCount,
    totalDurationSec: Number(finalDur.toFixed(3))
  };
}
