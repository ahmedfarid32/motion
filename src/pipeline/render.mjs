import fs from 'node:fs';
import path from 'node:path';
import { IS_VERCEL, listCustomFonts, loadSettings } from '../config.mjs';
import { extractProjectIcons } from '../lib/icons.mjs';
import { mixVoiceWithSfx, probeDurationSec, runFfmpeg } from '../lib/media.mjs';
import { writeTickWav, writeWhooshWav } from '../lib/sfx.mjs';
import { appendStageLog, emitProjectEvent, getProjectDir, loadProject, saveProject } from '../store.mjs';

function findSystemChromeExecutable() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function launchBrowser() {
  const { chromium } = await import('playwright');
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    try {
      return await chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      const exe = findSystemChromeExecutable();
      if (exe) {
        return await chromium.launch({ headless: true, executablePath: exe });
      }
      throw err;
    }
  }
}

export function buildRenderPayload(project) {
  const settings = loadSettings();
  const customFonts = listCustomFonts(settings.fontFolder);
  const words = project.timing?.words || [];
  const rawScenes = project.storyboard?.scenes || [];

  const audioDur =
    project.voice?.durationSec ||
    project.timing?.totalDurationSec ||
    (words.length > 0 ? words[words.length - 1].end + 0.4 : project.durationSec) ||
    project.durationSec ||
    10;

  const totalDurationSec = Number(Math.max(2, audioDur + 0.35).toFixed(3));

  const scenes = rawScenes.map((s, idx) => {
    const startSec =
      idx === 0
        ? 0
        : words[s.at]
          ? words[s.at].start
          : Number(((idx / Math.max(1, rawScenes.length)) * totalDurationSec).toFixed(3));
    return { ...s, startSec };
  });

  for (let i = 0; i < scenes.length; i++) {
    scenes[i].endSec = i < scenes.length - 1 ? scenes[i + 1].startSec : totalDurationSec;
  }

  const icons =
    project.storyboard?.icons && Object.keys(project.storyboard.icons).length > 0
      ? project.storyboard.icons
      : extractProjectIcons(scenes);

  return {
    id: project.id,
    title: project.script?.title || project.topic,
    topic: project.topic,
    sources: project.script?.sources || [],
    durationSec: totalDurationSec,
    fps: 30,
    words,
    scenes,
    accents: project.storyboard?.accents || [],
    icons,
    hasCustomFont: customFonts.length > 0
  };
}

export async function runRenderStage(projectId, { signal, serverUrl } = {}) {
  if (IS_VERCEL) {
    throw new Error('التصيير الكامل عبر Playwright و ffmpeg متاح محلياً على جهازك؛ استخدم المعاينة التفاعلية هنا.');
  }

  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');

  const payload = buildRenderPayload(project);
  const dir = getProjectDir(projectId);
  const framesDir = path.join(dir, 'frames');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const fps = 30;
  const totalFrames = Math.max(30, Math.ceil(payload.durationSec * fps));
  const baseUrl = serverUrl || `http://127.0.0.1:${process.env.PORT || 4301}`;

  appendStageLog(
    projectId,
    'render',
    `بدء التصيير: ${totalFrames} إطار (${payload.durationSec.toFixed(2)} ثانية @ 30fps، دقة 1080×1920)...`
  );

  let browser;
  try {
    browser = await launchBrowser();
    const context = await browser.newContext({
      viewport: { width: 720, height: 1280 },
      deviceScaleFactor: 1.5
    });
    const page = await context.newPage();

    const onAbort = async () => {
      try {
        await browser.close();
      } catch {
        // ignore
      }
    };
    if (signal) {
      if (signal.aborted) throw new Error('Cancelled');
      signal.addEventListener('abort', onAbort, { once: true });
    }

    await page.goto(`${baseUrl}/render.html`, { waitUntil: 'networkidle' });
    await page.evaluate(async (data) => {
      await document.fonts.ready;
      window.initProject(data);
    }, payload);

    const previewPath = path.join(dir, 'preview.png');
    const startedAt = Date.now();

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) throw new Error('Cancelled');
      const t = f / fps;
      await page.evaluate((timeSec) => {
        window.drawFrame(timeSec);
      }, t);

      const framePath = path.join(framesDir, `frame_${String(f).padStart(5, '0')}.png`);
      const pngBuf = await page.screenshot({ path: framePath, type: 'png' });

      if (f === 0 || f % 15 === 0 || f === totalFrames - 1) {
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = (f + 1) / Math.max(0.1, elapsed);
        const etaSec = Math.max(0, Math.round((totalFrames - f - 1) / Math.max(0.1, rate)));
        const pct = Math.round(((f + 1) / totalFrames) * 82);

        fs.writeFileSync(previewPath, pngBuf);
        emitProjectEvent(projectId, 'preview-frame', {
          frame: f + 1,
          totalFrames,
          timeSec: Number(t.toFixed(2)),
          dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`
        });
        emitProjectEvent(projectId, 'render-progress', {
          phase: 'frames',
          frame: f + 1,
          totalFrames,
          percent: pct,
          fps: Number(rate.toFixed(1)),
          etaSec
        });
      }
    }

    await browser.close();
    browser = null;

    if (signal?.aborted) throw new Error('Cancelled');

    emitProjectEvent(projectId, 'render-progress', {
      phase: 'audio',
      percent: 86,
      message: 'دمج الصوت مع المؤثرات وتطبيع المستوى إلى -14 LUFS...'
    });
    appendStageLog(projectId, 'render', 'توليد مؤثرات الانتقال الصوتية ودمجها مع التعليق وتطبيع الصوت (-14 LUFS)...');

    const whooshPath = path.join(dir, 'sfx_whoosh.wav');
    const tickPath = path.join(dir, 'sfx_tick.wav');
    writeWhooshWav(whooshPath);
    writeTickWav(tickPath);

    const voicePath = path.join(dir, project.voice?.audioFile || 'voice.mp3');
    const mixedAudioPath = path.join(dir, 'mixed_audio.m4a');

    if (fs.existsSync(voicePath)) {
      const cutTimes = payload.scenes.slice(1).map((s) => s.startSec);
      await mixVoiceWithSfx({
        voicePath,
        whooshPath,
        tickPath,
        cutTimesSec: cutTimes,
        totalDurationSec: payload.durationSec,
        outputAudioPath: mixedAudioPath,
        signal
      });
    } else {
      await runFfmpeg(
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `anullsrc=r=48000:cl=stereo`,
          '-t',
          payload.durationSec.toFixed(3),
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          mixedAudioPath
        ],
        { signal }
      );
    }

    emitProjectEvent(projectId, 'render-progress', {
      phase: 'encode',
      percent: 92,
      message: 'ترميز الفيديو النهائي (H.264 / yuv420p / 1080×1920)...'
    });
    appendStageLog(projectId, 'render', 'ترميز الفيديو النهائي عبر ffmpeg (H.264, yuv420p, 1080×1920)...');

    const outputMp4 = path.join(dir, 'output.mp4');
    await runFfmpeg(
      [
        '-y',
        '-framerate',
        String(fps),
        '-i',
        path.join(framesDir, 'frame_%05d.png'),
        '-i',
        mixedAudioPath,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(fps),
        '-crf',
        '18',
        '-preset',
        'medium',
        '-c:a',
        'copy',
        '-shortest',
        '-movflags',
        '+faststart',
        outputMp4
      ],
      { signal }
    );

    const finalDur = (await probeDurationSec(outputMp4)) || payload.durationSec;

    if (process.env.KEEP_FRAMES !== '1') {
      fs.rmSync(framesDir, { recursive: true, force: true });
    }

    const latest = loadProject(projectId);
    latest.render = {
      videoFile: 'output.mp4',
      durationSec: finalDur,
      fps,
      width: 1080,
      height: 1920,
      frames: totalFrames,
      previewImage: 'preview.png'
    };
    saveProject(latest);

    emitProjectEvent(projectId, 'render-progress', {
      phase: 'done',
      percent: 100,
      frame: totalFrames,
      totalFrames
    });
    appendStageLog(projectId, 'render', `اكتمل التصيير بنجاح: output.mp4 (${finalDur.toFixed(2)} ثانية، 1080×1920).`);
    return latest;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}
