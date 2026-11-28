import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';

let resolvedFfmpeg = null;

export async function getFfmpegPath() {
  if (resolvedFfmpeg) return resolvedFfmpeg;

  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    resolvedFfmpeg = process.env.FFMPEG_PATH;
    return resolvedFfmpeg;
  }

  const probe = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
  if (probe.status === 0) {
    resolvedFfmpeg = 'ffmpeg';
    return resolvedFfmpeg;
  }

  try {
    const mod = await import('ffmpeg-static');
    if (mod.default && fs.existsSync(mod.default)) {
      resolvedFfmpeg = mod.default;
      return resolvedFfmpeg;
    }
  } catch {
    // ignore
  }

  throw new Error('ffmpeg is not installed and ffmpeg-static could not be loaded.');
}

export async function runFfmpeg(args, { signal, onStderr } = {}) {
  const bin = await getFfmpegPath();
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stderr = '';

    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('Cancelled'));
    };

    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (onStderr) onStderr(text);
    });

    proc.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    proc.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-800)}`));
    });
  });
}

export async function probeDurationSec(mediaPath) {
  const bin = await getFfmpegPath();
  return new Promise((resolve) => {
    const proc = spawn(bin, ['-i', mediaPath], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    proc.on('close', () => {
      const m = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
      if (!m) return resolve(0);
      const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      resolve(Number(sec.toFixed(3)));
    });
    proc.on('error', () => resolve(0));
  });
}

export async function convertAudioToMp3(inputPath, outputMp3Path, signal) {
  await runFfmpeg(
    ['-y', '-i', inputPath, '-vn', '-ar', '48000', '-ac', '2', '-b:a', '192k', outputMp3Path],
    { signal }
  );
}

export async function mixVoiceWithSfx({
  voicePath,
  whooshPath,
  tickPath,
  cutTimesSec,
  totalDurationSec,
  outputAudioPath,
  signal
}) {
  const cuts = (cutTimesSec || []).filter((t) => t > 0.15 && t < totalDurationSec - 0.15);

  if (cuts.length === 0) {
    await runFfmpeg(
      [
        '-y',
        '-i',
        voicePath,
        '-af',
        `apad=whole_dur=${totalDurationSec.toFixed(3)},loudnorm=I=-14:TP=-1.5:LRA=11`,
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        outputAudioPath
      ],
      { signal }
    );
    return;
  }

  const args = ['-y', '-i', voicePath, '-i', whooshPath, '-i', tickPath];
  const filterParts = [`[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${totalDurationSec.toFixed(3)}[v]`];
  const mixLabels = ['[v]'];

  cuts.forEach((t, idx) => {
    const delayMs = Math.max(0, Math.round(t * 1000));
    const wLabel = `w${idx}`;
    const tLabel = `t${idx}`;
    filterParts.push(
      `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.38,adelay=${delayMs}|${delayMs}[${wLabel}]`
    );
    mixLabels.push(`[${wLabel}]`);

    const tickDelayMs = Math.max(0, delayMs + 45);
    filterParts.push(
      `[2:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.25,adelay=${tickDelayMs}|${tickDelayMs}[${tLabel}]`
    );
    mixLabels.push(`[${tLabel}]`);
  });

  filterParts.push(
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`
  );

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[aout]',
    '-t',
    totalDurationSec.toFixed(3),
    '-ar',
    '48000',
    '-ac',
    '2',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    outputAudioPath
  );

  await runFfmpeg(args, { signal });
}

export async function buildContactSheetFromFrames(framesPattern, outputPngPath, { cols = 4, rows = 3, step = 20 } = {}) {
  const vf = `select='not(mod(n\\,${step}))',scale=360:640,tile=${cols}x${rows}`;
  await runFfmpeg([
    '-y',
    '-framerate',
    '30',
    '-i',
    framesPattern,
    '-vf',
    vf,
    '-frames:v',
    '1',
    outputPngPath
  ]);
}
