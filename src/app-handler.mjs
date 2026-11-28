import fs from 'node:fs';
import path from 'node:path';
import {
  IS_VERCEL,
  ROOT_DIR,
  buildCustomFontCss,
  getPublicSettings,
  listCustomFonts,
  loadSettings,
  saveSettings
} from './config.mjs';
import { extractProjectIcons } from './lib/icons.mjs';
import { buildRenderPayload } from './pipeline/render.mjs';
import {
  approveStageAndContinue,
  cancelProjectPipeline,
  isProjectRunning,
  startPipelineFrom
} from './pipeline/runner.mjs';
import { validateAndRepairStoryboard } from './pipeline/storyboard.mjs';
import { fetchElevenLabsVoices } from './pipeline/voice.mjs';
import {
  STAGE_NAMES,
  createProject,
  getProjectDir,
  listProjects,
  loadProject,
  saveProject,
  subscribeProjectEvents
} from './store.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

async function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(req, res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);

  const range = req.headers.range;
  if (range && (ext === '.mp4' || ext === '.mp3' || ext === '.wav' || ext === '.m4a')) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': mime
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return true;
      }
    }
  }

  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': ext === '.woff2' ? 'public, max-age=86400' : 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

export async function handleRequest(req, res, { serverUrl = 'http://127.0.0.1:4301' } = {}) {
  try {
    const urlObj = new URL(req.url || '/', serverUrl);
    const pathname = decodeURIComponent(urlObj.pathname);
    const method = req.method || 'GET';

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, isVercel: IS_VERCEL });
    }

    if (pathname === '/api/settings') {
      if (method === 'GET') {
        return sendJson(res, 200, { ...getPublicSettings(), isVercel: IS_VERCEL });
      }
      if (method === 'PUT' || method === 'POST') {
        const body = await readJsonBody(req);
        const updated = saveSettings(body);
        return sendJson(res, 200, { ...updated, isVercel: IS_VERCEL });
      }
    }

    if (method === 'GET' && pathname === '/api/fonts/custom.css') {
      return sendText(res, 200, buildCustomFontCss(), 'text/css; charset=utf-8');
    }

    if (method === 'GET' && pathname.startsWith('/api/fonts/custom/')) {
      const fileName = path.basename(pathname.slice('/api/fonts/custom/'.length));
      const settings = loadSettings();
      const allowed = listCustomFonts(settings.fontFolder).find((f) => f.fileName === fileName);
      if (!allowed) return sendJson(res, 404, { error: 'Font not found' });
      const fullPath = path.join(path.resolve(settings.fontFolder), fileName);
      if (serveStaticFile(req, res, fullPath)) return;
      return sendJson(res, 404, { error: 'Font file missing' });
    }

    if (method === 'GET' && pathname === '/api/voices') {
      const voices = await fetchElevenLabsVoices();
      return sendJson(res, 200, { voices });
    }

    if (pathname === '/api/projects') {
      if (method === 'GET') {
        return sendJson(res, 200, { projects: listProjects() });
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        if (!body.topic || !String(body.topic).trim()) {
          return sendJson(res, 400, { error: 'الموضوع (topic) مطلوب.' });
        }
        const project = createProject({
          topic: body.topic,
          durationSec: body.durationSec,
          voiceSource: body.voiceSource,
          approvals: body.approvals
        });
        return sendJson(res, 201, { project });
      }
    }

    const projMatch = pathname.match(/^\/api\/projects\/([^/]+)(?:\/(.*))?$/);
    if (projMatch) {
      const projectId = projMatch[1];
      const sub = projMatch[2] || '';
      const project = loadProject(projectId);
      if (!project) return sendJson(res, 404, { error: 'المشروع غير موجود' });

      if (method === 'GET' && sub === '') {
        return sendJson(res, 200, { project, running: isProjectRunning(projectId) });
      }

      if (method === 'DELETE' && sub === '') {
        cancelProjectPipeline(projectId);
        fs.rmSync(getProjectDir(projectId), { recursive: true, force: true });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'PATCH' && sub === '') {
        const body = await readJsonBody(req);
        if (typeof body.topic === 'string') project.topic = body.topic.trim();
        if (body.durationSec !== undefined) project.durationSec = Number(body.durationSec);
        if (body.voiceSource === 'tts' || body.voiceSource === 'upload') {
          project.voiceSource = body.voiceSource;
        }
        if (body.approvals && typeof body.approvals === 'object') {
          for (const s of STAGE_NAMES) {
            if (body.approvals[s] === 'auto' || body.approvals[s] === 'wait') {
              project.approvals[s] = body.approvals[s];
            }
          }
        }
        if (body.script && typeof body.script === 'object') {
          if (typeof body.script.title === 'string') project.script.title = body.script.title;
          if (typeof body.script.text === 'string') project.script.text = body.script.text;
          if (Array.isArray(body.script.sources)) project.script.sources = body.script.sources;
        }
        if (body.timing && Array.isArray(body.timing.words)) {
          project.timing.words = body.timing.words;
          project.timing.weakCount = body.timing.words.filter((w) => w.weak).length;
        }
        if (body.storyboard && typeof body.storyboard === 'object') {
          const repaired = validateAndRepairStoryboard(
            body.storyboard,
            project.timing?.words?.length || 1
          );
          project.storyboard.scenes = repaired.scenes;
          project.storyboard.accents = repaired.accents;
          project.storyboard.icons = extractProjectIcons(repaired.scenes);
        }
        saveProject(project);
        return sendJson(res, 200, { project });
      }

      if (method === 'GET' && sub === 'events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive'
        });
        res.write(`event: state\ndata: ${JSON.stringify({ project })}\n\n`);
        subscribeProjectEvents(projectId, res);
        const timer = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(timer);
          }
        }, 15000);
        res.on('close', () => clearInterval(timer));
        return;
      }

      if (method === 'POST' && sub === 'run') {
        const body = await readJsonBody(req);
        const startStage = STAGE_NAMES.includes(body.stage) ? body.stage : 'script';
        const updated = startPipelineFrom(projectId, startStage, {
          serverUrl,
          singleStage: Boolean(body.singleStage)
        });
        return sendJson(res, 200, { project: updated });
      }

      if (method === 'POST' && sub === 'approve') {
        const body = await readJsonBody(req);
        const stage = STAGE_NAMES.includes(body.stage) ? body.stage : 'script';
        const updated = approveStageAndContinue(projectId, stage, { serverUrl });
        return sendJson(res, 200, { project: updated });
      }

      if (method === 'POST' && sub === 'cancel') {
        const cancelled = cancelProjectPipeline(projectId);
        return sendJson(res, 200, { cancelled, project: loadProject(projectId) });
      }

      if (method === 'POST' && sub === 'voice/upload') {
        const body = await readJsonBody(req, 40 * 1024 * 1024);
        if (!body.base64) return sendJson(res, 400, { error: 'بيانات الصوت مطلوبة.' });
        const rawExt = path.extname(body.filename || 'upload.mp3').toLowerCase() || '.mp3';
        const allowedExts = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac']);
        const ext = allowedExts.has(rawExt) ? rawExt : '.mp3';
        const destName = `uploaded_voice${ext}`;
        const destPath = path.join(getProjectDir(projectId), destName);
        const base64Clean = String(body.base64).replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(destPath, Buffer.from(base64Clean, 'base64'));
        project.voiceSource = 'upload';
        project.uploadedAudioFile = destName;
        saveProject(project);
        return sendJson(res, 200, { project });
      }

      if (method === 'GET' && sub === 'render-payload') {
        return sendJson(res, 200, buildRenderPayload(project));
      }

      if (method === 'GET' && sub.startsWith('files/')) {
        const safeFile = path.basename(sub.slice('files/'.length));
        const fullPath = path.join(getProjectDir(projectId), safeFile);
        if (serveStaticFile(req, res, fullPath)) return;
        return sendJson(res, 404, { error: 'الملف غير موجود' });
      }
    }

    // Bundled assets/fonts (with fallback to @fontsource package)
    if (method === 'GET' && pathname.startsWith('/assets/fonts/')) {
      const rel = path.basename(pathname.slice('/assets/fonts/'.length));
      const fontPath = path.join(ROOT_DIR, 'assets', 'fonts', rel);
      if (serveStaticFile(req, res, fontPath)) return;
      const pkgFontPath = path.join(ROOT_DIR, 'node_modules', '@fontsource', 'ibm-plex-sans-arabic', 'files', rel);
      if (serveStaticFile(req, res, pkgFontPath)) return;
      return sendJson(res, 404, { error: 'Font not found' });
    }

    if (method === 'GET') {
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const publicFile = path.join(ROOT_DIR, 'public', normalized);
      if (serveStaticFile(req, res, publicFile)) return;
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
}
