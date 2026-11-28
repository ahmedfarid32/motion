import {
  STAGE_NAMES,
  appendStageLog,
  loadProject,
  resetStagesFrom,
  saveProject,
  setStageStatus
} from '../store.mjs';
import { runRenderStage } from './render.mjs';
import { runScriptStage } from './script.mjs';
import { runStoryboardStage } from './storyboard.mjs';
import { runTimingStage } from './timing.mjs';
import { runVoiceStage } from './voice.mjs';

const activeControllers = new Map();

export function isProjectRunning(projectId) {
  return activeControllers.has(projectId);
}

export function cancelProjectPipeline(projectId) {
  const ctrl = activeControllers.get(projectId);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(projectId);
    const p = loadProject(projectId);
    if (p) {
      for (const s of STAGE_NAMES) {
        if (p.stages[s].status === 'running') {
          p.stages[s].status = 'idle';
          p.stages[s].error = 'تم الإلغاء بواسطة المستخدم';
        }
      }
      saveProject(p);
      appendStageLog(projectId, 'script', 'تم إيقاف التشغيل.');
    }
    return true;
  }
  return false;
}

async function executeSingleStage(projectId, stageName, { signal, serverUrl }) {
  switch (stageName) {
    case 'script':
      return runScriptStage(projectId, { signal });
    case 'voice':
      return runVoiceStage(projectId, { signal });
    case 'timing':
      return runTimingStage(projectId, { signal });
    case 'storyboard':
      return runStoryboardStage(projectId, { signal });
    case 'render':
      return runRenderStage(projectId, { signal, serverUrl });
    default:
      throw new Error(`Unknown stage: ${stageName}`);
  }
}

export function startPipelineFrom(projectId, startStage = 'script', { serverUrl, singleStage = false } = {}) {
  if (activeControllers.has(projectId)) {
    throw new Error('المشروع قيد التشغيل بالفعل.');
  }

  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');
  if (!STAGE_NAMES.includes(startStage)) throw new Error('Invalid stage');

  const ctrl = new AbortController();
  activeControllers.set(projectId, ctrl);

  if (singleStage) {
    project.stages[startStage].status = 'idle';
    project.stages[startStage].error = null;
    project.stages[startStage].log = [];
  } else {
    resetStagesFrom(project, startStage);
  }
  saveProject(project);

  (async () => {
    const startIdx = STAGE_NAMES.indexOf(startStage);
    try {
      for (let i = startIdx; i < STAGE_NAMES.length; i++) {
        if (ctrl.signal.aborted) break;
        const stage = STAGE_NAMES[i];

        setStageStatus(projectId, stage, 'running', null);
        await executeSingleStage(projectId, stage, { signal: ctrl.signal, serverUrl });
        if (ctrl.signal.aborted) break;

        const latest = loadProject(projectId);
        const mode = latest.approvals?.[stage] || 'auto';
        const isLast = i === STAGE_NAMES.length - 1;

        if (mode === 'wait' && !singleStage) {
          setStageStatus(projectId, stage, 'review', null);
          appendStageLog(projectId, stage, 'بانتظار موافقتك للمتابعة إلى المرحلة التالية.');
          break;
        } else {
          setStageStatus(projectId, stage, 'done', null);
          if (singleStage || isLast) break;
        }
      }
    } catch (err) {
      if (ctrl.signal.aborted || err.message === 'Cancelled') {
        const p = loadProject(projectId);
        if (p) {
          for (const s of STAGE_NAMES) {
            if (p.stages[s].status === 'running') {
              p.stages[s].status = 'idle';
              p.stages[s].error = 'تم الإلغاء';
            }
          }
          saveProject(p);
        }
      } else {
        const p = loadProject(projectId);
        if (p) {
          const runningStage = STAGE_NAMES.find((s) => p.stages[s].status === 'running') || startStage;
          setStageStatus(projectId, runningStage, 'error', err.message);
          appendStageLog(projectId, runningStage, `خطأ: ${err.message}`);
        }
      }
    } finally {
      activeControllers.delete(projectId);
    }
  })();

  return loadProject(projectId);
}

export function approveStageAndContinue(projectId, stageName, { serverUrl } = {}) {
  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');
  const idx = STAGE_NAMES.indexOf(stageName);
  if (idx < 0) throw new Error('Invalid stage');

  setStageStatus(projectId, stageName, 'done', null);
  appendStageLog(projectId, stageName, 'تمت الموافقة.');

  if (idx + 1 < STAGE_NAMES.length) {
    return startPipelineFrom(projectId, STAGE_NAMES[idx + 1], { serverUrl });
  }
  return loadProject(projectId);
}
