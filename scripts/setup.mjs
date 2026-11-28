import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function findSystemChrome() {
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

console.log('[setup] Checking Playwright Chromium...');
const res =
  process.platform === 'win32'
    ? spawnSync('npx.cmd playwright install chromium', {
        cwd: rootDir,
        stdio: 'inherit',
        shell: true
      })
    : spawnSync('npx', ['playwright', 'install', 'chromium'], {
        cwd: rootDir,
        stdio: 'inherit'
      });

if (res.status !== 0) {
  console.warn('[setup] Playwright chromium install failed (exit ' + res.status + '). Checking system Chrome fallback...');
  const chromePath = findSystemChrome();
  if (chromePath) {
    console.log('[setup] System Chrome found at:', chromePath);
    console.log('[setup] Renderer will automatically fall back to system Chrome channel.');
  } else {
    console.error('[setup] Neither Playwright Chromium nor system Chrome could be found.');
    process.exitCode = 1;
  }
} else {
  console.log('[setup] Playwright Chromium is ready.');
}

// Verify ffmpeg
try {
  const mod = await import('ffmpeg-static');
  const ffmpegStatic = mod.default;
  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
    console.log('[setup] ffmpeg-static ready at:', ffmpegStatic);
  } else {
    console.log('[setup] ffmpeg-static not found, checking system ffmpeg...');
  }
} catch {
  console.log('[setup] Checking system ffmpeg...');
}

// Ensure data directories exist
fs.mkdirSync(path.join(rootDir, 'data', 'projects'), { recursive: true });
console.log('[setup] Done.');
