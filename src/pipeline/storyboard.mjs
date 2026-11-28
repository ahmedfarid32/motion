import { extractProjectIcons, listAvailableIconNames } from '../lib/icons.mjs';
import { streamChatCompletion } from '../lib/llm.mjs';
import { appendStageLog, emitProjectEvent, loadProject, saveProject } from '../store.mjs';

export const SCENE_TYPES = ['intro', 'question', 'concept', 'process', 'compare', 'stat', 'recap'];
export const SCENE_TEMPLATES = ['body', 'zoom', 'flow', 'cycle', 'timeline', 'chart', 'layers', 'cards', 'meter'];
export const ACCENT_TONES = ['accent', 'accent2', 'success', 'warning'];

function defaultTemplateForType(type, idx) {
  switch (type) {
    case 'intro':
      return 'zoom';
    case 'question':
      return 'cards';
    case 'process':
      return idx % 2 === 0 ? 'flow' : 'timeline';
    case 'compare':
      return 'cards';
    case 'stat':
      return idx % 2 === 0 ? 'chart' : 'meter';
    case 'recap':
      return 'layers';
    default:
      return SCENE_TEMPLATES[idx % SCENE_TEMPLATES.length];
  }
}

export function extractJsonObject(raw) {
  const cleaned = String(raw || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('لم يخرج النموذج كائن JSON صالح للـ storyboard.');
  }
  const slice = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(slice);
}

export function validateAndRepairStoryboard(rawObj, wordCount) {
  const maxIdx = Math.max(0, wordCount - 1);
  const rawScenes = Array.isArray(rawObj?.scenes) ? rawObj.scenes : [];

  let scenes = rawScenes
    .map((s, idx) => {
      const type = SCENE_TYPES.includes(s?.type) ? s.type : idx === 0 ? 'intro' : 'concept';
      const template = SCENE_TEMPLATES.includes(s?.template)
        ? s.template
        : defaultTemplateForType(type, idx);
      let at = Number.isFinite(Number(s?.at)) ? Math.round(Number(s.at)) : 0;
      at = Math.max(0, Math.min(maxIdx, at));
      return {
        ...s,
        type,
        template,
        at,
        title: String(s?.title || '').trim() || 'فكرة علمية',
        subtitle: String(s?.subtitle || '').trim(),
        icon: String(s?.icon || 'spark').trim(),
        targetIcon: s?.targetIcon ? String(s.targetIcon).trim() : undefined,
        secondaryIcon: s?.secondaryIcon ? String(s.secondaryIcon).trim() : undefined,
        organ: s?.organ ? String(s.organ).trim() : undefined,
        tone: ACCENT_TONES.includes(s?.tone) ? s.tone : 'accent',
        items: Array.isArray(s?.items) ? s.items : undefined,
        steps: Array.isArray(s?.steps) ? s.steps : undefined,
        points: Array.isArray(s?.points) ? s.points : undefined,
        value: s?.value !== undefined ? Number(s.value) : undefined,
        unit: s?.unit ? String(s.unit) : undefined,
        labelA: s?.labelA ? String(s.labelA) : undefined,
        labelB: s?.labelB ? String(s.labelB) : undefined
      };
    })
    .sort((a, b) => a.at - b.at);

  if (scenes.length === 0) {
    scenes.push({
      type: 'intro',
      template: 'zoom',
      at: 0,
      title: 'عارف ليه؟',
      subtitle: 'بداية القصة العلمية',
      icon: 'brain',
      targetIcon: 'spark',
      tone: 'accent'
    });
  } else {
    if (scenes[0].at !== 0) {
      scenes.unshift({
        type: 'intro',
        template: 'zoom',
        at: 0,
        title: scenes[0].title || 'عارف ليه؟',
        subtitle: '',
        icon: scenes[0].icon || 'bulb',
        targetIcon: 'spark',
        tone: 'accent'
      });
    } else {
      scenes[0].type = 'intro';
    }
  }

  const deduped = [];
  for (const sc of scenes) {
    if (deduped.length === 0) {
      sc.at = 0;
      deduped.push(sc);
      continue;
    }
    const prevAt = deduped[deduped.length - 1].at;
    if (sc.at <= prevAt) {
      if (prevAt + 1 <= maxIdx) {
        sc.at = prevAt + 1;
        deduped.push(sc);
      }
    } else {
      deduped.push(sc);
    }
  }
  scenes = deduped;

  for (let i = 2; i < scenes.length; i++) {
    if (scenes[i].template === scenes[i - 1].template && scenes[i - 1].template === scenes[i - 2].template) {
      const forbidden = scenes[i].template;
      const alt =
        SCENE_TEMPLATES.find((t) => t !== forbidden && t !== scenes[i + 1]?.template) ||
        SCENE_TEMPLATES.find((t) => t !== forbidden) ||
        'cards';
      scenes[i].template = alt;
    }
  }

  const rawAccents = Array.isArray(rawObj?.accents) ? rawObj.accents : [];
  const seenAccents = new Set();
  const accents = [];
  for (const pair of rawAccents) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const idx = Math.round(Number(pair[0]));
    const tone = ACCENT_TONES.includes(pair[1]) ? pair[1] : 'accent';
    if (!Number.isFinite(idx) || idx < 0 || idx > maxIdx) continue;
    if (seenAccents.has(idx)) continue;
    seenAccents.add(idx);
    accents.push([idx, tone]);
  }
  accents.sort((a, b) => a[0] - b[0]);

  return { scenes, accents };
}

export async function runStoryboardStage(projectId, { signal } = {}) {
  const project = loadProject(projectId);
  if (!project) throw new Error('Project not found');

  const words = project.timing?.words || [];
  if (words.length === 0) {
    throw new Error('لا توجد كلمات متزامنة. شغّل مرحلة التوقيت (timing) أولاً.');
  }

  const indexedScript = words.map((w) => `[${w.index}] ${w.word}`).join(' ');
  const availableIcons = listAvailableIconNames().join(', ');
  const idealScenes = Math.max(3, Math.min(7, Math.round(project.durationSec / 4)));

  const schemaDoc = `{
  "scenes": [
    {
      "type": "intro|question|concept|process|compare|stat|recap",
      "template": "body|zoom|flow|cycle|timeline|chart|layers|cards|meter",
      "at": 0,
      "title": "عنوان بصري قصير جداً بالعربية (2-4 كلمات)",
      "subtitle": "وصف مختصر أو كلمة إنجليزية علمية",
      "icon": "simple_english_noun",
      "targetIcon": "optional_second_icon_for_zoom",
      "organ": "optional_organ_icon_for_body",
      "tone": "accent|accent2|success|warning",
      "steps": [{"label": "خطوة", "icon": "noun"}],
      "items": [{"label": "عنصر", "value": "قيمة", "icon": "noun"}],
      "points": [25, 55, 85],
      "value": 78,
      "unit": "%"
    }
  ],
  "accents": [[3, "accent"], [8, "accent2"], [15, "success"]]
}`;

  appendStageLog(projectId, 'storyboard', `المرحلة 1/2: توليد المسودة الأولية للـ Storyboard (${idealScenes} مشاهد مقترحة)...`);

  const pass1Prompt = `أنت مخرج Motion Graphics علمي. حوّل النص المرقّم التالي إلى Storyboard بصري بصيغة JSON فقط بدون أي نص خارجي.

النص المرقّم بالكلمات (wordIndex من 0 إلى ${words.length - 1}):
${indexedScript}

أنواع المشاهد المتاحة (type): ${SCENE_TYPES.join(', ')}
القوالب البصرية المتاحة (template): ${SCENE_TEMPLATES.join(', ')}
  - body: عضو داخل جسم الإنسان (استخدم organ مثل brain, heart, lungs, stomach, eye)
  - zoom: تكبير من ماكرو إلى مايكرو (استخدم icon و targetIcon مثل head -> neuron أو coffee -> dopamine)
  - flow: تدفق من خطوة إلى خطوة A → B → C (استخدم steps من 2-3 عناصر)
  - cycle: دورة مستمرة مغلقة (استخدم steps من 3-4 عناصر)
  - timeline: خط زمني أو مراحل (استخدم steps من 3 عناصر)
  - chart: رسم بياني تصاعدي/مقارن (استخدم points أرقام 0..100 و items)
  - layers: طبقات متراكبة ثلاثية الأبعاد (استخدم items من 3 عناصر)
  - cards: بطاقات مقارنة أو مفاهيم (استخدم items من 2 عنصر أو labelA/labelB)
  - meter: عداد قياس نصف دائري (استخدم value من 0..100 و unit)

أمثلة أسماء الأيقونات المتاحة (استخدم أسماء إنجليزية بسيطة فقط):
${availableIcons}

القواعد:
- أخرج JSON فقط يطابق هذا الشكل:
${schemaDoc}
- المشهد الأول لازم يكون type="intro" و at=0.
- أنشئ حوالي ${idealScenes} مشاهد تغطي النص بسلاسة.
- لا تكرر نفس الـ template ثلاث مرات متتالية أبداً.
- اختر 4 إلى 8 كلمات مهمة في accents: [[wordIndex, "accent"|"accent2"|"success"|"warning"]].`;

  let pass1Stream = '';
  const pass1Raw = await streamChatCompletion({
    messages: [
      { role: 'system', content: 'أنت مصمم موشن جرافيكس تقني. أخرج JSON صحيحاً فقط.' },
      { role: 'user', content: pass1Prompt }
    ],
    temperature: 0.45,
    maxTokens: 1800,
    signal,
    onDelta: (chunk) => {
      pass1Stream += chunk;
      emitProjectEvent(projectId, 'llm', { stage: 'storyboard', pass: 1, chunk, accumulated: pass1Stream });
    }
  });

  const draftParsed = extractJsonObject(pass1Raw);
  const draftRepaired = validateAndRepairStoryboard(draftParsed, words.length);
  appendStageLog(projectId, 'storyboard', `تمت المسودة الأولية (${draftRepaired.scenes.length} مشاهد). بدء المراجعة الذاتية (Self-Review)...`);

  const pass2Prompt = `راجع المسودة التالية للـ Storyboard وحسّن أي اختيارات ضعيفة في القوالب أو الأيقونات أو توزيع المشاهد أو الكلمات المميزة (accents).

النص المرقّم:
${indexedScript}

المسودة الحالية:
${JSON.stringify(draftRepaired, null, 2)}

المطلوب في المراجعة:
1. هل المشهد الأول intro عند 0؟ وهل توجد مشاهد متباعدة بتوازن دون تكدس؟
2. هل تنوع القوالب (body, zoom, flow, cycle, timeline, chart, layers, cards, meter) يناسب المعنى العلمي لكل جملة ولا يتكرر نفس القالب 3 مرات؟
3. هل لكل مشهد بياناته الغنية (steps للـ flow/cycle/timeline، و points للـ chart، و value للـ meter، و organ للـ body، و targetIcon للـ zoom)؟
4. هل الأيقونات أسماء إنجليزية بسيطة واضحة من القائمة: ${availableIcons}؟
5. أرجع نسخة JSON المحسّنة النهائية فقط بدون شرح.`;

  let finalStoryboard = draftRepaired;
  try {
    let pass2Stream = '';
    const pass2Raw = await streamChatCompletion({
      messages: [
        { role: 'system', content: 'أنت مخرج إبداعي تراجع Storyboard لتحسين الجودة البصرية. أخرج JSON صحيحاً فقط.' },
        { role: 'user', content: pass2Prompt }
      ],
      temperature: 0.35,
      maxTokens: 1800,
      signal,
      onDelta: (chunk) => {
        pass2Stream += chunk;
        emitProjectEvent(projectId, 'llm', { stage: 'storyboard', pass: 2, chunk, accumulated: pass2Stream });
      }
    });
    const reviewedParsed = extractJsonObject(pass2Raw);
    finalStoryboard = validateAndRepairStoryboard(reviewedParsed, words.length);
    appendStageLog(projectId, 'storyboard', `اكتملت المراجعة الذاتية بنجاح (${finalStoryboard.scenes.length} مشاهد، ${finalStoryboard.accents.length} كلمات مميزة).`);
  } catch (err) {
    appendStageLog(projectId, 'storyboard', `تعذرت المراجعة الذاتية (${err.message}) — تم اعتماد المسودة المُصلَحة.`);
  }

  const projectIcons = extractProjectIcons(finalStoryboard.scenes);

  const latest = loadProject(projectId);
  latest.storyboard = {
    scenes: finalStoryboard.scenes,
    accents: finalStoryboard.accents,
    draft: draftRepaired,
    icons: projectIcons
  };
  saveProject(latest);

  appendStageLog(
    projectId,
    'storyboard',
    `تم ربط ${Object.keys(projectIcons).length} أيقونة فقط خاصة بهذا المشروع وإرسالها للمُصيّر.`
  );
  return latest;
}
