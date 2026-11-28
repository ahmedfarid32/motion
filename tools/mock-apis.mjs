import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getFfmpegPath } from '../src/lib/media.mjs';

const PORT = Number(process.env.MOCK_PORT || 4399);

async function synthesizeSpeechLikeMp3(durationSec) {
  const ffmpeg = await getFfmpegPath();
  const tmpOut = path.join(os.tmpdir(), `mock_voice_${Date.now()}_${Math.random().toString(36).slice(2)}.mp3`);
  const dur = Math.max(2, Math.min(65, durationSec));
  const expr = `0.25*sin(2*PI*165*t)*abs(sin(2*PI*2.6*t)) + 0.12*sin(2*PI*330*t)*abs(cos(2*PI*1.9*t))`;
  const res = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=${dur.toFixed(2)}`, '-b:a', '128k', tmpOut],
    { windowsHide: true }
  );
  if (res.status !== 0 || !fs.existsSync(tmpOut)) {
    throw new Error('Failed to synthesize mock MP3 via ffmpeg');
  }
  const buf = fs.readFileSync(tmpOut);
  fs.rmSync(tmpOut, { force: true });
  return buf;
}

function buildMockScript(topic, durSec) {
  if (durSec <= 12) {
    return `TITLE: سر القهوة والـ Adenosine في دماغك
SCRIPT:
أول ما تشرب قهوة بتفوق فجأة.
عارف ليه؟
الـ Caffeine عامل زي مفتاح مزيف.
بيقفل مستقبلات الـ Adenosine للنعاس، فينشط الـ Dopamine.
الخلاصة: القهوة بتوقف إحساسك بالتعب.
SOURCES:
- NIH National Institute on Drug Abuse
- Harvard Health Publishing`;
  }
  return `TITLE: ${topic}
SCRIPT:
كل يوم جسمك بيعمل عملية مذهلة من غير ما تحس.
عارف ليه؟
الـ Neurons في دماغك شغالة زي شبكة كهرباء ذكية.
لما بيوصل إشارة Dopamine بتنشط الخلايا فوراً.
الخلاصة: جسمك مصمم بتوازن دقيق جداً.
SOURCES:
- Nature Neuroscience
- PubMed Central`;
}

function buildMockStoryboardPass1(wordCount) {
  const max = Math.max(1, wordCount - 1);
  const idx = (frac) => Math.min(max, Math.max(0, Math.round(max * frac)));
  return {
    scenes: [
      {
        type: 'intro',
        template: 'zoom',
        at: 0,
        title: 'سر فنجان القهوة',
        subtitle: 'Caffeine & Brain',
        icon: 'coffee',
        targetIcon: 'brain',
        tone: 'accent'
      },
      {
        type: 'question',
        template: 'body',
        at: idx(0.22),
        title: 'عارف ليه؟',
        subtitle: 'Brain Receptors',
        organ: 'brain',
        icon: 'brain',
        tone: 'accent2'
      },
      {
        type: 'concept',
        template: 'flow',
        at: idx(0.48),
        title: 'قفل مستقبلات النعاس',
        subtitle: 'Adenosine Block',
        icon: 'key',
        tone: 'accent',
        steps: [
          { label: 'Caffeine', icon: 'coffee' },
          { label: 'يغلق المستقبل', icon: 'lock' },
          { label: 'تنشيط Dopamine', icon: 'lightning' }
        ]
      },
      {
        type: 'recap',
        template: 'meter',
        at: idx(0.78),
        title: 'نشاط التركيز',
        subtitle: 'Alertness Boost',
        icon: 'meter',
        value: 86,
        unit: '%',
        tone: 'success'
      }
    ],
    accents: [
      [idx(0.18), 'accent'],
      [idx(0.35), 'accent2'],
      [idx(0.62), 'warning'],
      [idx(0.88), 'success']
    ]
  };
}

function buildMockStoryboardPass2(draft) {
  const scenes = (draft.scenes || []).map((s, i) => {
    if (i === 2 && s.template === 'flow') {
      return { ...s, subtitle: 'Adenosine → Dopamine Boost' };
    }
    return s;
  });
  return {
    scenes,
    accents: draft.accents || [[0, 'accent']]
  };
}

function buildCharTimings(text, targetDurSec) {
  const chars = Array.from(text);
  const totalChars = Math.max(1, chars.length);
  const step = targetDurSec / totalChars;
  const character_start_times_seconds = [];
  const character_end_times_seconds = [];
  for (let i = 0; i < chars.length; i++) {
    const s = Number((i * step).toFixed(3));
    const e = Number(((i + 1) * step).toFixed(3));
    character_start_times_seconds.push(s);
    character_end_times_seconds.push(e);
  }
  return {
    characters: chars,
    character_start_times_seconds,
    character_end_times_seconds
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

export function startMockServer(port = PORT) {
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = urlObj.pathname;

    if (req.method === 'POST' && pathname.endsWith('/chat/completions')) {
      const raw = (await readBody(req)).toString('utf8');
      const body = JSON.parse(raw || '{}');
      const userMsg = (body.messages || []).map((m) => m.content).join('\n');

      let replyText = '';
      if (userMsg.includes('المسودة الحالية') || userMsg.includes('Self-Review')) {
        const draftMatch = userMsg.match(/المسودة الحالية:\s*([\s\S]*?)\n\nالمطلوب/);
        let draftObj = buildMockStoryboardPass1(26);
        try {
          if (draftMatch) draftObj = JSON.parse(draftMatch[1]);
        } catch {
          // fallback
        }
        replyText = JSON.stringify(buildMockStoryboardPass2(draftObj), null, 2);
      } else if (userMsg.includes('Storyboard') || userMsg.includes('wordIndex')) {
        const idxMatches = [...userMsg.matchAll(/\[(\d+)\]/g)];
        const wordCount = idxMatches.length > 0 ? Number(idxMatches.at(-1)[1]) + 1 : 26;
        replyText = JSON.stringify(buildMockStoryboardPass1(wordCount), null, 2);
      } else {
        const durMatch = userMsg.match(/المدة المطلوبة للفيديو:\s*(\d+)/);
        const dur = durMatch ? Number(durMatch[1]) : 10;
        const topicMatch = userMsg.match(/الموضوع:\s*(.+)/);
        const topic = topicMatch ? topicMatch[1].trim() : 'ليه القهوة بتصحينا الصبح؟';
        replyText = buildMockScript(topic, dur);
      }

      const withThink = `<think>التفكير الداخلي للنموذج...\nحساب عدد الكلمات واختيار المصطلحات.</think>${replyText}`;

      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        const chunkSize = 11;
        for (let i = 0; i < withThink.length; i += chunkSize) {
          const piece = withThink.slice(i, i + chunkSize);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: withThink } }] }));
      return;
    }

    if (req.method === 'GET' && pathname === '/v1/voices') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          voices: [
            { voice_id: 'mock_adam_ar', name: 'Adam (Egyptian Science Mock)', category: 'premade' },
            { voice_id: 'mock_layla_ar', name: 'Layla (Clear Narrator Mock)', category: 'premade' }
          ]
        })
      );
      return;
    }

    if (req.method === 'POST' && /^\/v1\/text-to-speech\/[^/]+\/with-timestamps$/.test(pathname)) {
      const raw = (await readBody(req)).toString('utf8');
      const body = JSON.parse(raw || '{}');
      const text = String(body.text || 'أهلاً بكم في عارف ليه؟');
      const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
      const targetDur = Math.max(3, Math.min(60, Number((wordCount / 2.6).toFixed(2))));

      const mp3Buf = await synthesizeSpeechLikeMp3(targetDur);
      const alignment = buildCharTimings(text, targetDur);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          audio_base64: mp3Buf.toString('base64'),
          alignment
        })
      );
      return;
    }

    if (req.method === 'POST' && pathname === '/v1/listen') {
      await readBody(req);
      const sampleWords = [
        'أول', 'ما', 'تشرب', 'قهوة', 'الصبح', 'بتفوق', 'فجأة',
        'عارف', 'ليه', 'الكافيين', 'عامل', 'زي', 'مفتاح', 'مزيف',
        'بيقفل', 'مستقبلات', 'الادينوزين', 'المسؤولة', 'عن', 'النعاس',
        'وبكده', 'الدوبامين', 'بيفضل', 'شغال', 'بنشاط'
      ];
      const step = 9.5 / sampleWords.length;
      const words = sampleWords.map((w, i) => ({
        word: w,
        punctuated_word: w,
        start: Number((i * step).toFixed(3)),
        end: Number(((i + 0.9) * step).toFixed(3)),
        confidence: i === 9 ? 0.58 : 0.95
      }));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          metadata: { duration: 9.6 },
          results: { channels: [{ alternatives: [{ words }] }] }
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Mock route not found: ' + pathname }));
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      console.log(`[mock-apis] Offline mock server listening on http://127.0.0.1:${port}`);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  startMockServer();
}
