import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from '../config.mjs';
import { convertAudioToMp3, probeDurationSec } from '../lib/media.mjs';
import { appendStageLog, getProjectDir, loadProject, saveProject } from '../store.mjs';

/**
 * Convert ElevenLabs character-level alignment object into word-level timings.
 */
export function charsToWords(alignment) {
  if (!alignment || !Array.isArray(alignment.characters)) return [];
  const chars = alignment.characters;
  const starts = alignment.character_start_times_seconds || [];
  const ends = alignment.character_end_times_seconds || [];

  const words = [];
  let buf = '';
  let wStart = null;
  let wEnd = null;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const s = Number(starts[i] ?? 0);
    const e = Number(ends[i] ?? s);
    if (/\s/.test(ch)) {
      if (buf.length > 0) {
        words.push({
          word: buf,
          start: Number(wStart.toFixed(3)),
          end: Number(wEnd.toFixed(3)),
          confidence: 1.0
        });
        buf = '';
        wStart = null;
        wEnd = null;
      }
    } else {
      if (wStart === null) wStart = s;
      wEnd = Math.max(wEnd ?? s, e);
      buf += ch;
    }
  }
  if (buf.length > 0) {
    words.push({
      word: buf,
      start: Number((wStart ?? 0).toFixed(3)),
      end: Number((wEnd ?? 0).toFixed(3)),
      confidence: 1.0
    });
  }
  return words;
}

export async function fetchElevenLabsVoices() {
  const settings = loadSettings();
  if (!settings.elevenlabsApiKey) {
    throw new Error('مفتاح ElevenLabs غير مضبوط في الإعدادات.');
  }
  const baseUrl = (settings.elevenlabsBaseUrl || 'https://api.elevenlabs.io').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/v1/voices`, {
    headers: {
      'xi-api-key': settings.elevenlabsApiKey
    }
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`فشل جلب الأصوات من ElevenLabs (${res.status}): ${t.slice(0, 300)}`);
  }
  const json = await res.json();
  const voices = (json.voices || []).map((v) => ({
    voice_id: v.voice_id,
    name: v.name,
    category: v.category || 'premade',
    labels: v.labels || {},
    preview_url: v.preview_url || null
  }));
  // Sort premade voices first so free plans have compatible voices at the top
  voices.sort((a, b) => {
    const aPre = a.category === 'premade' || a.category === 'default';
    const bPre = b.category === 'premade' || b.category === 'default';
    if (aPre && !bPre) return -1;
    if (!aPre && bPre) return 1;
    return a.name.localeCompare(b.name);
  });
  return voices;
}

async function generateWithElevenLabs(project, settings, signal) {
  if (!settings.elevenlabsApiKey) {
    throw new Error('مفتاح ElevenLabs غير مضبوط في الإعدادات (أو اختر رفع ملف صوتي خاص).');
  }
  let voiceId = settings.elevenlabsVoiceId;
  if (!voiceId) {
    // Try loading first available premade voice automatically
    const voices = await fetchElevenLabsVoices();
    if (!voices.length) throw new Error('لم يتم اختيار صوت ElevenLabs ولا توجد أصوات متاحة.');
    const premade = voices.find((v) => v.category === 'premade' || v.category === 'default');
    voiceId = premade ? premade.voice_id : voices[0].voice_id;
  }

  const baseUrl = (settings.elevenlabsBaseUrl || 'https://api.elevenlabs.io').replace(/\/+$/, '');
  const url = `${baseUrl}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`;

  appendStageLog(project.id, 'voice', `إرسال النص إلى ElevenLabs (الصوت: ${voiceId})...`);

  let res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': settings.elevenlabsApiKey
    },
    body: JSON.stringify({
      text: project.script.text,
      model_id: settings.elevenlabsModelId || 'eleven_multilingual_v2',
      voice_settings: {
        stability: 0.45,
        similarity_boost: 0.78,
        style: 0.25,
        use_speaker_boost: true
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const isLibraryVoicePlanError =
      res.status === 402 &&
      (errText.includes('library voices') ||
        errText.includes('paid_plan_required') ||
        errText.includes('Free users cannot use library voices'));

    if (isLibraryVoicePlanError) {
      const fallbackVoiceId = 'JBFqnCBsd6RMkjVDRZzb'; // George (premade voice supported on free accounts)
      if (voiceId !== fallbackVoiceId) {
        appendStageLog(
          project.id,
          'voice',
          `تنبيه: الصوت المحدد (${voiceId}) صوت مكتبة يتطلب باقة مدفوعة في ElevenLabs. جاري التبديل تلقائياً للصوت الجاهز المجاني (George)...`
        );
        const fallbackUrl = `${baseUrl}/v1/text-to-speech/${encodeURIComponent(fallbackVoiceId)}/with-timestamps`;
        const fbRes = await fetch(fallbackUrl, {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': settings.elevenlabsApiKey
          },
          body: JSON.stringify({
            text: project.script.text,
            model_id: settings.elevenlabsModelId || 'eleven_multilingual_v2',
            voice_settings: {
              stability: 0.45,
              similarity_boost: 0.78,
              style: 0.25,
              use_speaker_boost: true
            }
          })
        });
        if (fbRes.ok) {
          res = fbRes;
          voiceId = fallbackVoiceId;
        } else {
          const fbErr = await fbRes.text().catch(() => '');
          throw new Error(
            `فشل ElevenLabs TTS (${res.status}): حسابك المجاني لا يدعم أصوات المكتبة، وفشلت محاولة البديل المجاني: ${fbErr.slice(0, 300)}`
          );
        }
      } else {
        throw new Error(
          `فشل ElevenLabs TTS (402): حسابك المجاني في ElevenLabs لا يدعم هذا الصوت. يرجى اختيار صوت جاهز (Premade) أو رفع ملف صوتي.`
        );
      }
    } else {
      throw new Error(`فشل ElevenLabs TTS (${res.status}): ${errText.slice(0, 400)}`);
    }
  }

  const data = await res.json();
  if (!data.audio_base64) {
    throw new Error('استجابة ElevenLabs لا تحتوي على audio_base64.');
  }

  const dir = getProjectDir(project.id);
  const voicePath = path.join(dir, 'voice.mp3');
  fs.writeFileSync(voicePath, Buffer.from(data.audio_base64, 'base64'));

  const alignment = data.alignment || data.normalized_alignment;
  const rawWords = charsToWords(alignment);
  let durationSec = await probeDurationSec(voicePath);
  if (!durationSec && rawWords.length > 0) {
    durationSec = rawWords[rawWords.length - 1].end;
  }

  return {
    audioFile: 'voice.mp3',
    durationSec: durationSec || project.durationSec,
    rawWords,
    source: 'elevenlabs'
  };
}

async function processUploadedWithDeepgram(project, settings, signal) {
  if (!project.uploadedAudioFile) {
    throw new Error('لم يتم رفع ملف صوتي بعد. ارفع ملفاً صوتياً أو اختر توليد الصوت عبر ElevenLabs.');
  }
  if (!settings.deepgramApiKey) {
    throw new Error('مفتاح Deepgram غير مضبوط في الإعدادات.');
  }

  const dir = getProjectDir(project.id);
  const uploadedPath = path.join(dir, project.uploadedAudioFile);
  if (!fs.existsSync(uploadedPath)) {
    throw new Error(`الملف الصوتي المرفوع غير موجود: ${project.uploadedAudioFile}`);
  }

  const voicePath = path.join(dir, 'voice.mp3');
  if (path.extname(uploadedPath).toLowerCase() !== '.mp3') {
    appendStageLog(project.id, 'voice', 'تحويل الملف الصوتي المرفوع إلى MP3 عبر ffmpeg...');
    await convertAudioToMp3(uploadedPath, voicePath, signal);
  } else if (uploadedPath !== voicePath) {
    fs.copyFileSync(uploadedPath, voicePath);
  }

  const baseUrl = (settings.deepgramBaseUrl || 'https://api.deepgram.com').replace(/\/+$/, '');
  const dgUrl = `${baseUrl}/v1/listen?model=nova-3&language=ar&punctuate=true`;

  appendStageLog(project.id, 'voice', 'تحليل التوقيتات الصوتية عبر Deepgram (nova-3, ar)...');
  const audioBuffer = fs.readFileSync(voicePath);

  const res = await fetch(dgUrl, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Token ${settings.deepgramApiKey}`,
      'Content-Type': 'audio/mpeg'
    },
    body: audioBuffer
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`فشل Deepgram (${res.status}): ${errText.slice(0, 400)}`);
  }

  const json = await res.json();
  const alt = json?.results?.channels?.[0]?.alternatives?.[0];
  const rawWords = (alt?.words || []).map((w) => ({
    word: w.punctuated_word || w.word || '',
    start: Number(w.start || 0),
    end: Number(w.end || w.start || 0),
    confidence: Number(w.confidence ?? 0.9)
  }));

  let durationSec = await probeDurationSec(voicePath);
  if (!durationSec) {
    durationSec = Number(json?.metadata?.duration || 0) || (rawWords.at(-1)?.end ?? project.durationSec);
  }

  return {
    audioFile: 'voice.mp3',
    durationSec,
    rawWords,
    source: 'deepgram'
  };
}

export async function runVoiceStage(projectId, { signal } = {}) {
  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');
  if (!project.script?.text) {
    throw new Error('لا يوجد سكريبت بعد. شغّل مرحلة السكريبت أولاً.');
  }

  const settings = loadSettings();
  const voiceResult =
    project.voiceSource === 'upload'
      ? await processUploadedWithDeepgram(project, settings, signal)
      : await generateWithElevenLabs(project, settings, signal);

  const latest = loadProject(projectId);
  latest.voice = voiceResult;
  saveProject(latest);

  appendStageLog(
    projectId,
    'voice',
    `تم تجهيز الصوت (${voiceResult.source}) بمدة ${voiceResult.durationSec.toFixed(2)} ثانية و ${voiceResult.rawWords.length} كلمة مرصودة.`
  );
  return latest;
}
