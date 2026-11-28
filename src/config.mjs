import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const IS_VERCEL = Boolean(process.env.VERCEL);
export const DATA_DIR = IS_VERCEL
  ? path.join('/tmp', 'reel-studio-data')
  : process.env.REEL_STUDIO_DATA_DIR
    ? path.resolve(process.env.REEL_STUDIO_DATA_DIR)
    : path.join(ROOT_DIR, 'data');
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
export const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

/**
 * Parse a .env file into key/value pairs without external dependencies.
 * Existing process.env values take precedence.
 */
export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export function getEnvDefaults() {
  return {
    llmBaseUrl: process.env.LLM_BASE_URL || process.env.FREELLMAPI_BASE_URL || 'http://127.0.0.1:31415/v1',
    llmModel: process.env.LLM_MODEL || 'auto',
    llmApiKey: process.env.LLM_API_KEY || '',
    elevenlabsBaseUrl: process.env.ELEVENLABS_BASE_URL || 'https://api.elevenlabs.io',
    elevenlabsApiKey: process.env.ELEVENLABS_API_KEY || '',
    elevenlabsVoiceId: process.env.ELEVENLABS_VOICE_ID || 'JBFqnCBsd6RMkjVDRZzb',
    elevenlabsModelId: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
    deepgramBaseUrl: process.env.DEEPGRAM_BASE_URL || 'https://api.deepgram.com',
    deepgramApiKey: process.env.DEEPGRAM_API_KEY || '',
    fontFolder: process.env.FONT_FOLDER || ''
  };
}

export function loadSettings() {
  const defaults = getEnvDefaults();
  let stored = {};
  if (fs.existsSync(SETTINGS_FILE)) {
    try {
      stored = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    } catch {
      stored = {};
    }
  }
  const merged = { ...defaults };
  for (const [k, v] of Object.entries(stored)) {
    if (v !== undefined && v !== null && v !== '') {
      merged[k] = v;
    } else if (k in defaults && v === '') {
      // Allow explicit empty string override only when stored explicitly
      if (Object.prototype.hasOwnProperty.call(stored, k)) {
        merged[k] = defaults[k] || '';
      }
    }
  }
  // Ensure env overrides always win if set dynamically (e.g. during E2E tests)
  if (process.env.FORCE_ENV_APIS === '1') {
    if (process.env.LLM_BASE_URL) merged.llmBaseUrl = process.env.LLM_BASE_URL;
    if (process.env.ELEVENLABS_BASE_URL) merged.elevenlabsBaseUrl = process.env.ELEVENLABS_BASE_URL;
    if (process.env.DEEPGRAM_BASE_URL) merged.deepgramBaseUrl = process.env.DEEPGRAM_BASE_URL;
  }
  return merged;
}

export function maskSecret(secret) {
  if (!secret || typeof secret !== 'string') return '';
  if (secret.length <= 4) return '••••';
  return '••••••••' + secret.slice(-4);
}

export function getPublicSettings() {
  const s = loadSettings();
  return {
    llmBaseUrl: s.llmBaseUrl,
    llmModel: s.llmModel,
    llmApiKeyMasked: maskSecret(s.llmApiKey),
    hasLlmApiKey: Boolean(s.llmApiKey),
    elevenlabsBaseUrl: s.elevenlabsBaseUrl,
    elevenlabsApiKeyMasked: maskSecret(s.elevenlabsApiKey),
    hasElevenlabsApiKey: Boolean(s.elevenlabsApiKey),
    elevenlabsVoiceId: s.elevenlabsVoiceId,
    elevenlabsModelId: s.elevenlabsModelId,
    deepgramBaseUrl: s.deepgramBaseUrl,
    deepgramApiKeyMasked: maskSecret(s.deepgramApiKey),
    hasDeepgramApiKey: Boolean(s.deepgramApiKey),
    fontFolder: s.fontFolder,
    customFonts: listCustomFonts(s.fontFolder)
  };
}

export function saveSettings(patch) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const current = loadSettings();
  const next = { ...current };

  const plainKeys = [
    'llmBaseUrl',
    'llmModel',
    'elevenlabsBaseUrl',
    'elevenlabsVoiceId',
    'elevenlabsModelId',
    'deepgramBaseUrl',
    'fontFolder'
  ];

  for (const key of plainKeys) {
    if (typeof patch[key] === 'string') {
      next[key] = patch[key].trim();
    }
  }

  // Secret fields: ignore masked placeholders like "••••••••1234"; allow "__CLEAR__" or empty explicit clear flag
  const secretKeys = ['llmApiKey', 'elevenlabsApiKey', 'deepgramApiKey'];
  for (const key of secretKeys) {
    if (patch[key] === '__CLEAR__') {
      next[key] = '';
    } else if (typeof patch[key] === 'string') {
      const val = patch[key].trim();
      if (val && !val.startsWith('••••')) {
        next[key] = val;
      }
    }
  }

  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return getPublicSettings();
}

const FONT_EXTS = new Set(['.ttf', '.otf', '.woff2', '.woff']);

export function listCustomFonts(fontFolder) {
  if (!fontFolder || typeof fontFolder !== 'string') return [];
  try {
    const resolved = path.resolve(fontFolder);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return [];
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && FONT_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => {
        const ext = path.extname(e.name).toLowerCase();
        const lower = e.name.toLowerCase();
        let weight = 400;
        if (lower.includes('bold') || lower.includes('700')) weight = 700;
        else if (lower.includes('semibold') || lower.includes('600')) weight = 600;
        else if (lower.includes('medium') || lower.includes('500')) weight = 500;
        else if (lower.includes('light') || lower.includes('300')) weight = 300;
        return {
          fileName: e.name,
          ext,
          weight,
          url: `/api/fonts/custom/${encodeURIComponent(e.name)}`
        };
      });
  } catch {
    return [];
  }
}

export function buildCustomFontCss() {
  const s = loadSettings();
  const fonts = listCustomFonts(s.fontFolder);
  if (!fonts.length) return '/* No custom font folder configured */\n';
  const formatMap = {
    '.woff2': 'woff2',
    '.woff': 'woff',
    '.ttf': 'truetype',
    '.otf': 'opentype'
  };
  return fonts
    .map(
      (f) => `@font-face {
  font-family: 'CustomArabicFont';
  src: url('${f.url}') format('${formatMap[f.ext] || 'truetype'}');
  font-weight: ${f.weight};
  font-style: normal;
  font-display: swap;
}`
    )
    .join('\n\n');
}
