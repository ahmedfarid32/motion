import { alignWordsToScript } from '../lib/lcs.mjs';
import { appendStageLog, loadProject, saveProject } from '../store.mjs';

export async function runTimingStage(projectId) {
  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');
  if (!project.script?.text) {
    throw new Error('لا يوجد سكريبت لمواءمة التوقيت معه.');
  }

  appendStageLog(projectId, 'timing', 'مواءمة توقيتات الكلمات مع نص السكريبت الأصلي عبر خوارزمية LCS على مستوى الحروف...');

  const fallbackDur = project.voice?.durationSec || project.durationSec || 10;
  const aligned = alignWordsToScript(
    project.script.text,
    project.voice?.rawWords || [],
    fallbackDur
  );

  const latest = loadProject(projectId);
  latest.timing = {
    words: aligned.words,
    weakCount: aligned.weakCount,
    totalDurationSec: aligned.totalDurationSec
  };
  saveProject(latest);

  appendStageLog(
    projectId,
    'timing',
    `تمت المواءمة: ${aligned.words.length} كلمة، كلمات ضعيفة تحتاج مراجعة: ${aligned.weakCount}.`
  );
  return latest;
}
