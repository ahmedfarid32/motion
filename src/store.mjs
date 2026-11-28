import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECTS_DIR } from './config.mjs';

export const STAGE_NAMES = ['script', 'voice', 'timing', 'storyboard', 'render'];
export const ALLOWED_DURATIONS = [10, 20, 30, 45, 60];

const sseClients = new Map();

export function subscribeProjectEvents(projectId, res) {
  if (!sseClients.has(projectId)) {
    sseClients.set(projectId, new Set());
  }
  sseClients.get(projectId).add(res);
  res.on('close', () => {
    const set = sseClients.get(projectId);
    if (set) {
      set.delete(res);
      if (set.size === 0) sseClients.delete(projectId);
    }
  });
}

export function emitProjectEvent(projectId, eventName, payload) {
  const set = sseClients.get(projectId);
  if (!set || set.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try {
      res.write(serialized);
    } catch {
      set.delete(res);
    }
  }
}

export function getProjectDir(projectId) {
  const safe = String(projectId).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(PROJECTS_DIR, safe);
}

export function getProjectFile(projectId) {
  return path.join(getProjectDir(projectId), 'project.json');
}

function defaultStageState() {
  return {
    status: 'idle',
    log: [],
    updatedAt: null,
    error: null
  };
}

export function createProject({
  topic,
  durationSec = 10,
  voiceSource = 'tts',
  approvals = {}
}) {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const dur = ALLOWED_DURATIONS.includes(Number(durationSec)) ? Number(durationSec) : 10;
  const id = `reel_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  const project = {
    id,
    topic: String(topic || '').trim(),
    durationSec: dur,
    voiceSource: voiceSource === 'upload' ? 'upload' : 'tts',
    uploadedAudioFile: null,
    approvals: {
      script: approvals.script === 'auto' ? 'auto' : 'wait',
      voice: approvals.voice === 'wait' ? 'wait' : 'auto',
      timing: approvals.timing === 'wait' ? 'wait' : 'auto',
      storyboard: approvals.storyboard === 'wait' ? 'wait' : 'auto',
      render: approvals.render === 'wait' ? 'wait' : 'auto'
    },
    stages: {
      script: defaultStageState(),
      voice: defaultStageState(),
      timing: defaultStageState(),
      storyboard: defaultStageState(),
      render: defaultStageState()
    },
    script: {
      title: '',
      text: '',
      sources: [],
      raw: ''
    },
    voice: {
      audioFile: null,
      durationSec: 0,
      rawWords: [],
      source: null
    },
    timing: {
      words: [],
      weakCount: 0
    },
    storyboard: {
      scenes: [],
      accents: [],
      draft: null,
      icons: {}
    },
    render: {
      videoFile: null,
      durationSec: 0,
      fps: 30,
      width: 1080,
      height: 1920,
      frames: 0,
      previewImage: null
    },
    createdAt: now,
    updatedAt: now
  };

  const dir = getProjectDir(id);
  fs.mkdirSync(dir, { recursive: true });
  saveProject(project);
  return project;
}

export function listProjects() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const list = [];
  for (const d of dirs) {
    const file = path.join(PROJECTS_DIR, d.name, 'project.json');
    if (fs.existsSync(file)) {
      try {
        const p = JSON.parse(fs.readFileSync(file, 'utf8'));
        list.push(p);
      } catch {
        // skip corrupted
      }
    }
  }
  return list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function loadProject(projectId) {
  const file = getProjectFile(projectId);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function saveProject(project) {
  const dir = getProjectDir(project.id);
  fs.mkdirSync(dir, { recursive: true });
  project.updatedAt = new Date().toISOString();
  fs.writeFileSync(getProjectFile(project.id), JSON.stringify(project, null, 2), 'utf8');
  emitProjectEvent(project.id, 'state', { project });
  return project;
}

export function appendStageLog(projectId, stageName, message) {
  const project = loadProject(projectId);
  if (!project || !project.stages[stageName]) return null;
  const line = `[${new Date().toLocaleTimeString('en-GB', { hour12: false })}] ${message}`;
  project.stages[stageName].log.push(line);
  if (project.stages[stageName].log.length > 200) {
    project.stages[stageName].log = project.stages[stageName].log.slice(-200);
  }
  project.stages[stageName].updatedAt = new Date().toISOString();
  return saveProject(project);
}

export function setStageStatus(projectId, stageName, status, error = null) {
  const project = loadProject(projectId);
  if (!project || !project.stages[stageName]) return null;
  project.stages[stageName].status = status;
  project.stages[stageName].error = error;
  project.stages[stageName].updatedAt = new Date().toISOString();
  return saveProject(project);
}

export function resetStagesFrom(project, fromStage) {
  const idx = STAGE_NAMES.indexOf(fromStage);
  if (idx < 0) return;
  for (let i = idx; i < STAGE_NAMES.length; i++) {
    const s = STAGE_NAMES[i];
    project.stages[s] = defaultStageState();
  }
}
