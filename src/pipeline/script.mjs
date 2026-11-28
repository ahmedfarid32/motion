import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.mjs';
import { streamChatCompletion } from '../lib/llm.mjs';
import { appendStageLog, emitProjectEvent, loadProject, saveProject } from '../store.mjs';

export function parseScriptOutput(raw) {
  const text = String(raw || '').trim();
  const titleMatch = text.match(/(?:^|\n)\s*(?:#+\s*|\*{1,2})?TITLE\s*(?:\*{1,2})?\s*:\s*(?:\*{1,2})?\s*(.+)/i);
  const scriptMatch = text.match(/(?:^|\n)\s*(?:#+\s*|\*{1,2})?SCRIPT\s*(?:\*{1,2})?\s*:\s*(?:\*{1,2})?\s*([\s\S]*?)(?=\n\s*(?:#+\s*|\*{1,2})?SOURCES\s*(?:\*{1,2})?\s*:|$)/i);
  const sourcesMatch = text.match(/(?:^|\n)\s*(?:#+\s*|\*{1,2})?SOURCES\s*(?:\*{1,2})?\s*:\s*(?:\*{1,2})?\s*([\s\S]*)$/i);

  const title = titleMatch ? titleMatch[1].replace(/\*{1,2}$/, '').trim() : '';
  let scriptBody = scriptMatch ? scriptMatch[1].trim() : text;
  // Clean stray markdown fences if LLM wrapped output
  scriptBody = scriptBody.replace(/^```[\w]*\n?/g, '').replace(/\n?```$/g, '').trim();

  const sourcesRaw = sourcesMatch ? sourcesMatch[1].trim() : '';
  const sources = sourcesRaw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  return {
    title,
    text: scriptBody,
    sources,
    raw: text
  };
}

export async function runScriptStage(projectId, { signal } = {}) {
  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');

  const stylePath = path.join(ROOT_DIR, 'references', 'script-style.md');
  const styleGuide = fs.existsSync(stylePath) ? fs.readFileSync(stylePath, 'utf8') : '';
  const targetWords = Math.round(project.durationSec * 2.6);

  appendStageLog(projectId, 'script', `بدء كتابة السكريبت عن: "${project.topic}" (المدة: ${project.durationSec} ثانية ≈ ${targetWords} كلمة)`);

  const systemPrompt = `أنت كاتب محتوى علمي متخصص في سلسلة ريلز «عارف ليه؟» بالعامية المصرية.
اتبع دليل الأسلوب التالي بدقة تامة:

${styleGuide}`;

  const userPrompt = `الموضوع: ${project.topic}
المدة المطلوبة للفيديو: ${project.durationSec} ثانية
العدد المستهدف للكلمات في قسم SCRIPT: حوالي ${targetWords} كلمة (بمعدل 2.6 كلمة/ثانية، أي بين ${Math.max(18, targetWords - 4)} و ${targetWords + 5} كلمة).

تذكر:
- ابدأ بجملة خطافية قوية.
- اذكر سؤال السلسلة «عارف ليه؟».
- استخدم تشبيهاً واحداً بسيطاً، وأسطراً قصيرة، ثم خلاصة سريعة.
- أبقِ المصطلحات العلمية الإنجليزية بالإنجليزية (مثل Dopamine, DNA, Cortisol, Photon, ATP).
- أخرج TITLE و SCRIPT و SOURCES بالضبط بدون أي مقدمات إضافية.`;

  let streamed = '';
  const fullText = await streamChatCompletion({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.7,
    maxTokens: 4096,
    signal,
    onReset: () => {
      streamed = '';
    },
    onDelta: (chunk) => {
      streamed += chunk;
      emitProjectEvent(projectId, 'llm', {
        stage: 'script',
        chunk,
        accumulated: streamed
      });
    }
  });

  const parsed = parseScriptOutput(fullText);
  if (!parsed.text) {
    throw new Error('لم يُرجع النموذج نص سكريبت صالحاً.');
  }

  const latest = loadProject(projectId);
  latest.script = {
    title: parsed.title || latest.topic,
    text: parsed.text,
    sources: parsed.sources,
    raw: parsed.raw
  };
  saveProject(latest);

  const wordCount = parsed.text.split(/\s+/).filter(Boolean).length;
  appendStageLog(projectId, 'script', `تم توليد السكريبت بنجاح (${wordCount} كلمة، ${parsed.sources.length} مصادر).`);
  return latest;
}
